import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  ServiceUnavailableException,
} from '@nestjs/common';
import { isNotConnectionError, Queue } from 'bullmq';
import { createRedisConnection } from '../../../redis/redis.connection.js';

export const CODE_ANALYSIS_QUEUE = 'code-analysis';

export interface CodeAnalysisPayload {
  debugJobId: string;
}

@Injectable()
export class CodeAnalysisQueue implements OnApplicationShutdown {
  private readonly logger = new Logger(CodeAnalysisQueue.name);

  // HTTP requests must fail fast rather than wait for Redis to come back.
  private readonly connection = createRedisConnection('code analysis queue', {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    commandTimeout: 5_000,
  });

  private readonly queue = new Queue<CodeAnalysisPayload>(CODE_ANALYSIS_QUEUE, {
    connection: this.connection,
    defaultJobOptions: {
      // Each attempt already tries every configured model.
      attempts: 2,
      backoff: { type: 'fixed', delay: 10_000 },
      // Kept entries would block a later analysis of the same job.
      removeOnComplete: true,
      removeOnFail: true,
    },
  });

  constructor() {
    this.queue.on('error', (error) => {
      // Outages are already logged by the connection itself.
      if (isNotConnectionError(error)) this.logger.error(error);
    });
  }

  /** Adding a job that is already waiting or running changes nothing. */
  async add(debugJobId: string): Promise<void> {
    try {
      // BullMQ would wait for the connection instead of failing.
      if (this.connection.status !== 'ready') {
        throw new Error('Redis is not connected');
      }
      await this.queue.add('analyze', { debugJobId }, { jobId: debugJobId });
    } catch (error) {
      this.logger.warn(`Job ${debugJobId} not enqueued: ${String(error)}`);
      throw new ServiceUnavailableException(
        'The job queue is unavailable; try again later',
      );
    }
  }

  onApplicationShutdown(): void {
    this.connection.disconnect();
  }
}
