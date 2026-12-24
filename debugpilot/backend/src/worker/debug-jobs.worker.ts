import { setTimeout as sleep } from 'node:timers/promises';
import {
  BeforeApplicationShutdown,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { isNotConnectionError, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import type {
  DebugJob,
  DebugJobStatus,
} from '../debug-jobs/debug-job-status.js';
import {
  DEBUG_JOBS_QUEUE,
  type DebugJobPayload,
} from '../debug-jobs/debug-jobs.queue.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { createRedisConnection } from '../redis/redis.connection.js';

const SIMULATED_WORK_MS = 2_000;

@Injectable()
export class DebugJobsWorker
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger(DebugJobsWorker.name);
  private connection?: Redis;
  private worker?: Worker<DebugJobPayload>;

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap(): void {
    // BullMQ requires `maxRetriesPerRequest: null` for its blocking reads.
    this.connection = createRedisConnection('worker', {
      maxRetriesPerRequest: null,
    });
    this.worker = new Worker<DebugJobPayload>(
      DEBUG_JOBS_QUEUE,
      (job) => this.process(job),
      { connection: this.connection },
    );
    this.worker.on('failed', (job, error) => void this.onFailed(job, error));
    this.worker.on('error', (error) => {
      // Outages are already logged by the connection itself.
      if (isNotConnectionError(error)) this.logger.error(error);
    });
    this.logger.log(`Waiting for jobs on "${DEBUG_JOBS_QUEUE}"`);
  }

  /** Lets the running job finish before the database connection closes. */
  async beforeApplicationShutdown(): Promise<void> {
    // With Redis down there is nothing to hand back, and a normal close hangs.
    await this.worker?.close(this.connection?.status !== 'ready');
    this.connection?.disconnect();
  }

  async process(job: Job<DebugJobPayload>): Promise<void> {
    const { debugJobId } = job.data;
    const attempt = `attempt ${job.attemptsMade + 1}/${job.opts.attempts ?? 1}`;
    const startedAt = Date.now();

    // ANALYZING is included so that a job whose worker crashed can be resumed.
    const debugJob = await this.moveStatus(
      debugJobId,
      ['PENDING', 'QUEUED', 'ANALYZING'],
      'ANALYZING',
    );
    if (!debugJob) {
      this.logger.warn(`Job ${debugJobId} skipped: deleted or already handled`);
      return;
    }
    this.logger.log(`Job ${debugJobId} started (${attempt})`);

    await this.simulateProcessing(debugJob);

    const completed = await this.moveStatus(
      debugJobId,
      ['ANALYZING'],
      'COMPLETED',
    );
    const duration = `${Date.now() - startedAt}ms`;
    if (completed) {
      this.logger.log(`Job ${debugJobId} completed in ${duration}`);
    } else {
      this.logger.warn(
        `Job ${debugJobId} finished in ${duration}, but its status was changed meanwhile; left as is`,
      );
    }
  }

  /**
   * Called after every failed attempt, including jobs BullMQ gives up on
   * because their worker kept crashing.
   */
  async onFailed(
    job: Job<DebugJobPayload> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) return;
    const { debugJobId } = job.data;
    // BullMQ sets `finishedOn` only once no attempts are left.
    const status = job.finishedOn ? 'FAILED' : 'QUEUED';
    this.logger.error(
      `Job ${debugJobId} attempt ${job.attemptsMade}/${job.opts.attempts ?? 1} failed, now ${status}: ${error.message}`,
      error.stack,
    );
    try {
      await this.moveStatus(debugJobId, ['ANALYZING'], status);
    } catch (updateError) {
      this.logger.error(
        `Job ${debugJobId} could not be marked ${status}`,
        updateError,
      );
    }
  }

  /** Temporary stand-in for the real debugging work of later phases. */
  async simulateProcessing(debugJob: DebugJob): Promise<void> {
    this.logger.log(`Job ${debugJob.id} simulating analysis`);
    await sleep(SIMULATED_WORK_MS);
  }

  /** Returns null, changing nothing, unless the job is in a `from` status. */
  private moveStatus(
    id: string,
    from: DebugJobStatus[],
    to: DebugJobStatus,
  ): Promise<DebugJob | null> {
    return this.prisma.db.orm.public.DebugJob.where({ id })
      .where((j) => j.status.in(from))
      .updateFirst({ status: to });
  }
}
