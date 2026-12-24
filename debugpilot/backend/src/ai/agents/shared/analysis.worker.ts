import {
  BeforeApplicationShutdown,
  Inject,
  Logger,
  OnApplicationBootstrap,
  Optional,
} from '@nestjs/common';
import {
  isNotConnectionError,
  UnrecoverableError,
  Worker,
  type Job,
} from 'bullmq';
import type { Redis } from 'ioredis';
import { createRedisConnection } from '../../../redis/redis.connection.js';
import { AiError } from '../../types/ai-error.js';
import { AnalysisError, type AnalysisAgent } from './analysis-agent.js';
import type { AnalysisPayload } from './analysis.queue.js';
import { StepObserver } from './step-observer.js';

/**
 * Runs an agent's requested analyses in the worker process, one at a time. Each
 * agent has a subclass of its own.
 */
export abstract class AnalysisWorker
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger(this.constructor.name);
  private connection?: Redis;
  private worker?: Worker<AnalysisPayload>;

  @Optional()
  @Inject(StepObserver)
  private readonly observer?: StepObserver;

  protected constructor(
    private readonly queueName: string,
    private readonly agent: AnalysisAgent,
  ) {}

  onApplicationBootstrap(): void {
    // BullMQ requires `maxRetriesPerRequest: null` for its blocking reads.
    this.connection = createRedisConnection(`${this.queueName} worker`, {
      maxRetriesPerRequest: null,
    });
    this.worker = new Worker<AnalysisPayload>(
      this.queueName,
      (job) => this.process(job),
      { connection: this.connection },
    );
    this.worker.on('failed', (job, error) => void this.onFailed(job, error));
    this.worker.on('error', (error) => {
      // Outages are already logged by the connection itself.
      if (isNotConnectionError(error)) this.logger.error(error);
    });
  }

  /** Lets the running analysis finish before the database connection closes. */
  async beforeApplicationShutdown(): Promise<void> {
    // With Redis down there is nothing to hand back, and a normal close hangs.
    await this.worker?.close(this.connection?.status !== 'ready');
    this.connection?.disconnect();
  }

  async process(job: Job<AnalysisPayload>): Promise<void> {
    try {
      await this.agent.run(job.data.debugJobId);
    } catch (error) {
      if (!(error instanceof AiError) || error.reason !== 'NOT_CONFIGURED') {
        throw error;
      }
      // Trying again cannot help. The detail names the missing setting.
      this.logger.error(error.detail);
      throw new AnalysisError(error.message);
    }
    await this.observer?.completed(job.data.debugJobId);
  }

  /** Called after every failed attempt, also when a worker kept crashing. */
  async onFailed(
    job: Job<AnalysisPayload> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) return;
    const { debugJobId } = job.data;
    // BullMQ sets `finishedOn` only once no attempts are left.
    const willRetry = !job.finishedOn;
    const known =
      error instanceof AiError || error instanceof UnrecoverableError;
    const detail = error instanceof AiError ? error.detail : undefined;
    this.logger.error(
      `Job ${debugJobId}: analysis failed${willRetry ? ', will retry' : ''}: ${detail ?? error.message}`,
      known ? undefined : error.stack,
    );
    try {
      await this.agent.recordFailure(
        debugJobId,
        known ? error.message : 'Unexpected error; see the worker log',
        willRetry,
      );
    } catch (updateError) {
      this.logger.error(
        `Job ${debugJobId}: could not record the failure`,
        updateError,
      );
    }
  }
}
