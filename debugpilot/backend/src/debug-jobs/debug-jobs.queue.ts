import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { isNotConnectionError, Queue } from 'bullmq';
import { createRedisConnection } from '../redis/redis.connection.js';

export const DEBUG_JOBS_QUEUE = 'debug-jobs';

export interface DebugJobPayload {
  debugJobId: string;
}

@Injectable()
export class DebugJobsQueue implements OnApplicationShutdown {
  private readonly logger = new Logger(DebugJobsQueue.name);

  // HTTP requests must fail fast rather than wait for Redis to come back.
  private readonly connection = createRedisConnection('queue', {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    commandTimeout: 5_000,
  });

  private readonly queue = new Queue<DebugJobPayload>(DEBUG_JOBS_QUEUE, {
    connection: this.connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1_000 },
      removeOnComplete: true,
      removeOnFail: { age: 7 * 24 * 60 * 60 },
    },
  });

  constructor() {
    this.queue.on('error', (error) => {
      // Outages are already logged by the connection itself.
      if (isNotConnectionError(error)) this.logger.error(error);
    });
  }

  /** Runs the callback now if Redis is connected, and after each reconnect. */
  onReady(callback: () => void): void {
    this.connection.on('ready', callback);
    if (this.connection.status === 'ready') callback();
  }

  /**
   * Throws when Redis is unavailable. Adding the same job twice is harmless:
   * the database ID is also the BullMQ job ID, so BullMQ ignores the second.
   */
  async add(debugJobId: string): Promise<void> {
    if (this.connection.status !== 'ready') {
      throw new Error('Redis is not connected');
    }
    await this.queue.add('debug', { debugJobId }, { jobId: debugJobId });
  }

  onApplicationShutdown(): void {
    this.connection.disconnect();
  }
}
