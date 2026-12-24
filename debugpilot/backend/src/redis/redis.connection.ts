import { Logger } from '@nestjs/common';
import { Redis, type RedisOptions } from 'ioredis';

/**
 * Opens a Redis connection that keeps reconnecting in the background. An outage
 * is logged once, not on every reconnection attempt.
 *
 * Do not pass `lazyConnect`: BullMQ gives up on a lazy connection for good if
 * Redis is down when the process starts.
 */
export function createRedisConnection(
  name: string,
  options: RedisOptions,
): Redis {
  const logger = new Logger(`Redis:${name}`);
  const url = process.env['REDIS_URL'] || 'redis://localhost:6379';
  const redis = new Redis(url, options);
  let outageLogged = false;

  redis.on('ready', () => {
    outageLogged = false;
    logger.log('Connected');
  });
  redis.on('error', (error: NodeJS.ErrnoException) => {
    if (outageLogged) return;
    outageLogged = true;
    // Node reports an empty message when every address of a host is refused.
    logger.error(`Unavailable, retrying: ${error.message || error.code}`);
  });
  return redis;
}
