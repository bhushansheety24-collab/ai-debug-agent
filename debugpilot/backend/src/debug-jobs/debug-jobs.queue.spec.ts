import { DebugJobsQueue } from './debug-jobs.queue.js';

const mocks = vi.hoisted(() => ({
  connection: { status: 'ready', on: vi.fn(), disconnect: vi.fn() },
  queue: { add: vi.fn(), on: vi.fn() },
  Queue: vi.fn(),
}));
vi.mock('../redis/redis.connection.js', () => ({
  createRedisConnection: () => mocks.connection,
}));
vi.mock('bullmq', () => ({
  Queue: mocks.Queue,
  isNotConnectionError: vi.fn(),
}));

describe('DebugJobsQueue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connection.status = 'ready';
    mocks.Queue.mockImplementation(function () {
      return mocks.queue;
    });
  });

  it('adds the database ID to debug-jobs, also as the BullMQ job ID', async () => {
    await new DebugJobsQueue().add('job-1');
    expect(mocks.Queue).toHaveBeenCalledWith(
      'debug-jobs',
      expect.objectContaining({
        defaultJobOptions: expect.objectContaining({
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
        }),
      }),
    );
    expect(mocks.queue.add).toHaveBeenCalledWith(
      'debug',
      { debugJobId: 'job-1' },
      { jobId: 'job-1' },
    );
  });

  it('fails at once while Redis is disconnected', async () => {
    mocks.connection.status = 'reconnecting';
    await expect(new DebugJobsQueue().add('job-1')).rejects.toThrow(
      'Redis is not connected',
    );
    expect(mocks.queue.add).not.toHaveBeenCalled();
  });

  it('runs ready callbacks at once if already connected, and on reconnect', () => {
    const callback = vi.fn();
    new DebugJobsQueue().onReady(callback);
    expect(callback).toHaveBeenCalledOnce();
    expect(mocks.connection.on).toHaveBeenCalledWith('ready', callback);
  });
});
