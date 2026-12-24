import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  FINISHED_STATUSES,
  type DebugJob,
  type DebugJobStatus,
} from './debug-job-status.js';
import { DebugJobsQueue } from './debug-jobs.queue.js';
import type { CreateDebugJobDto } from './dto/create-debug-job.dto.js';
import type { ListDebugJobsDto } from './dto/list-debug-jobs.dto.js';

function isUniqueViolation(error: unknown): boolean {
  return (error as { sqlState?: string } | null)?.sqlState === '23505';
}

@Injectable()
export class DebugJobsService implements OnModuleInit {
  private readonly logger = new Logger(DebugJobsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: DebugJobsQueue,
  ) {}

  onModuleInit(): void {
    this.queue.onReady(() => {
      this.enqueueWaitingJobs().catch((error: unknown) =>
        this.logger.error('Could not enqueue waiting jobs', error),
      );
    });
  }

  /**
   * Creates and enqueues a job. If an identical job is still unfinished, that
   * job is returned instead, with `created` set to false.
   */
  async create(
    dto: CreateDebugJobDto,
  ): Promise<{ job: DebugJob; created: boolean }> {
    const { Repository, DebugJob } = this.prisma.db.orm.public;
    const repository = await Repository.where({ id: dto.repositoryId }).first();
    if (!repository) {
      throw new NotFoundException(`Repository ${dto.repositoryId} not found`);
    }

    const input = {
      repositoryId: dto.repositoryId,
      errorMessage: dto.errorMessage,
      commitSha: dto.commitSha.toLowerCase(),
    };
    let job: DebugJob | null;
    let created = true;
    try {
      job = await DebugJob.create(input);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      created = false;
      job = await DebugJob.where(input)
        .where((j) => j.status.notIn([...FINISHED_STATUSES]))
        .first();
      if (!job) {
        throw new ConflictException(
          'An identical job finished while this request was processed; retry',
        );
      }
    }

    if (job.status === 'PENDING' && (await this.enqueue(job.id))) {
      job = await this.findOne(job.id);
    }
    return { job, created };
  }

  async findAll({ limit, offset }: ListDebugJobsDto): Promise<DebugJob[]> {
    // IDs are UUIDv7, so ordering by ID is ordering by creation time.
    return this.prisma.db.orm.public.DebugJob.orderBy((j) => j.id.desc())
      .offset(offset)
      .limit(limit)
      .all();
  }

  async findOne(id: string): Promise<DebugJob> {
    const job = await this.prisma.db.orm.public.DebugJob.where({ id }).first();
    if (!job) throw new NotFoundException(`Debug job ${id} not found`);
    return job;
  }

  async updateStatus(id: string, status: DebugJobStatus): Promise<DebugJob> {
    let job: DebugJob | null;
    try {
      job = await this.prisma.db.orm.public.DebugJob.where({ id }).updateFirst({
        status,
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw new ConflictException('An identical job is already unfinished');
    }
    if (!job) throw new NotFoundException(`Debug job ${id} not found`);
    return job;
  }

  /**
   * Enqueues every job that should be in the queue. Covers jobs created while
   * Redis was down and jobs lost with Redis data; the rest are ignored as
   * duplicates.
   */
  async enqueueWaitingJobs(): Promise<void> {
    const jobs = await this.prisma.db.orm.public.DebugJob.where((j) =>
      j.status.in(['PENDING', 'QUEUED']),
    )
      .orderBy((j) => j.id.asc())
      .select('id')
      .all();
    for (const { id } of jobs) {
      // Redis went away again; the next reconnect starts over.
      if (!(await this.enqueue(id))) return;
    }
    if (jobs.length > 0) {
      this.logger.log(`Checked ${jobs.length} waiting job(s) into the queue`);
    }
  }

  /** Returns false, leaving the job PENDING, when Redis is unavailable. */
  private async enqueue(id: string): Promise<boolean> {
    try {
      await this.queue.add(id);
    } catch (error) {
      this.logger.warn(
        `Job ${id} not enqueued, will retry when Redis reconnects: ${String(error)}`,
      );
      return false;
    }
    // Only from PENDING: the worker may already have moved the job on.
    await this.prisma.db.orm.public.DebugJob.where({
      id,
      status: 'PENDING',
    }).updateFirst({ status: 'QUEUED' });
    return true;
  }
}
