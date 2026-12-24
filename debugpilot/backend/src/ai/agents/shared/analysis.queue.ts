import {
  Logger,
  OnApplicationShutdown,
  ServiceUnavailableException,
} from '@nestjs/common';
import { isNotConnectionError, Queue } from 'bullmq';
import { createRedisConnection } from '../../../redis/redis.connection.js';

export interface AnalysisPayload {
  debugJobId: string;
}

/** The API's end of an agent's queue. Each agent has a subclass of its own. */
export abstract class AnalysisQueue implements OnApplicationShutdown {
  private readonly logger: Logger;
  private readonly connection;
  private readonly queue: Queue<AnalysisPayload>;

  protected constructor(name: string) {
    this.logger = new Logger(`Queue:${name}`);
    // HTTP requests must fail fast rather than wait for Redis to come back.
    this.connection = createRedisConnection(`${name} queue`, {
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      commandTimeout: 5_000,
    });
    this.queue = new Queue<AnalysisPayload>(name, {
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
