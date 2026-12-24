import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { fakeModel } from '../../test/fake-model.js';
import type { RepositoryCheckoutService } from '../checkout/repository-checkout.service.js';
import type { DebugJobPayload } from '../debug-jobs/debug-jobs.queue.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DebugJobsWorker } from './debug-jobs.worker.js';

function setup() {
  const DebugJob = fakeModel();
  DebugJob.updateFirst.mockResolvedValue({ id: 'job-1' });
  const prepare = vi.fn().mockResolvedValue(undefined);
  const completed = vi.fn();
  const worker = new DebugJobsWorker(
    { db: { orm: { public: { DebugJob } } } } as never as PrismaService,
    { prepare } as never as RepositoryCheckoutService,
    { completed },
  );
  return { DebugJob, worker, prepare, completed };
}

function queueJob(fields: Partial<Job> = {}): Job<DebugJobPayload> {
  return {
    data: { debugJobId: 'job-1' },
    attemptsMade: 0,
    opts: { attempts: 3 },
    ...fields,
  } as Job<DebugJobPayload>;
}

describe('DebugJobsWorker', () => {
  beforeAll(() => Logger.overrideLogger(false));

  it('moves a job to ANALYZING, checks it out, then to COMPLETED', async () => {
    const { worker, DebugJob, prepare, completed } = setup();
    await worker.process(queueJob());
    expect(completed).toHaveBeenCalledExactlyOnceWith('job-1');
    expect(DebugJob.where).toHaveBeenCalledWith({ id: 'job-1' });
    expect(DebugJob.updateFirst.mock.calls).toEqual([
      [{ status: 'ANALYZING' }],
      [{ status: 'COMPLETED' }],
    ]);
    expect(prepare).toHaveBeenCalledExactlyOnceWith({ id: 'job-1' });
  });

  it('skips jobs that were deleted, cancelled or already handled', async () => {
    const { worker, DebugJob, prepare } = setup();
    DebugJob.updateFirst.mockResolvedValue(null);
    await worker.process(queueJob());
    expect(prepare).not.toHaveBeenCalled();
    expect(DebugJob.updateFirst).toHaveBeenCalledOnce();
  });

  it('rethrows checkout errors so that BullMQ retries', async () => {
    const { worker, DebugJob, prepare } = setup();
    prepare.mockRejectedValue(new Error('boom'));
    await expect(worker.process(queueJob())).rejects.toThrow('boom');
    expect(DebugJob.updateFirst).toHaveBeenCalledOnce();
  });

  it('returns a job to QUEUED while attempts are left, then to FAILED', async () => {
    const { worker, DebugJob } = setup();
    const error = new Error('boom');
    await worker.onFailed(queueJob({ attemptsMade: 1 }), error);
    await worker.onFailed(queueJob({ attemptsMade: 3, finishedOn: 1 }), error);
    expect(DebugJob.updateFirst.mock.calls).toEqual([
      [{ status: 'QUEUED' }],
      [{ status: 'FAILED' }],
    ]);
  });

  it('survives a database error while recording a failure', async () => {
    const { worker, DebugJob } = setup();
    DebugJob.updateFirst.mockRejectedValue(new Error('database down'));
    await expect(
      worker.onFailed(queueJob(), new Error('boom')),
    ).resolves.toBeUndefined();
  });
});
