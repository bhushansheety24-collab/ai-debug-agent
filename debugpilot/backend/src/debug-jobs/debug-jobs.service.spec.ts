import { ConflictException, NotFoundException } from '@nestjs/common';
import { fakeModel } from '../../test/fake-model.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { DebugJobsQueue } from './debug-jobs.queue.js';
import { DebugJobsService } from './debug-jobs.service.js';

const dto = { repositoryId: 'repo-1', errorMessage: 'boom', commitSha: 'ABC1' };
const pending = { id: 'job-1', status: 'PENDING' };
const queued = { id: 'job-1', status: 'QUEUED' };

function setup() {
  const Repository = fakeModel();
  const DebugJob = fakeModel();
  Repository.first.mockResolvedValue({ id: 'repo-1' });
  DebugJob.create.mockResolvedValue(pending);
  DebugJob.first.mockResolvedValue(queued);
  const queue = { add: vi.fn(), onReady: vi.fn() };
  const service = new DebugJobsService(
    {
      db: { orm: { public: { Repository, DebugJob } } },
    } as never as PrismaService,
    queue as never as DebugJobsQueue,
  );
  return { Repository, DebugJob, queue, service };
}

describe('DebugJobsService', () => {
  it('stores a job and enqueues its database ID', async () => {
    const { service, DebugJob, queue } = setup();

    await expect(service.create(dto)).resolves.toEqual({
      job: queued,
      created: true,
    });
    expect(DebugJob.create).toHaveBeenCalledWith({
      ...dto,
      commitSha: 'abc1',
      autoRun: false,
    });
    expect(queue.add).toHaveBeenCalledWith('job-1');
    expect(DebugJob.updateFirst).toHaveBeenCalledWith({ status: 'QUEUED' });
  });

  it('rejects an unknown repository without storing anything', async () => {
    const { service, Repository, DebugJob, queue } = setup();
    Repository.first.mockResolvedValue(null);

    await expect(service.create(dto)).rejects.toThrow(NotFoundException);
    expect(DebugJob.create).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('keeps the job as PENDING when Redis is unavailable', async () => {
    const { service, DebugJob, queue } = setup();
    queue.add.mockRejectedValue(new Error('Redis is not connected'));

    await expect(service.create(dto)).resolves.toEqual({
      job: pending,
      created: true,
    });
    expect(DebugJob.updateFirst).not.toHaveBeenCalled();
  });

  it('returns the existing job instead of a duplicate', async () => {
    const { service, DebugJob, queue } = setup();
    DebugJob.create.mockRejectedValue({ sqlState: '23505' });

    await expect(service.create(dto)).resolves.toEqual({
      job: queued,
      created: false,
    });
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('does not hide other database errors', async () => {
    const { service, DebugJob } = setup();
    DebugJob.create.mockRejectedValue(new Error('disk full'));
    await expect(service.create(dto)).rejects.toThrow('disk full');
  });

  it('enqueues waiting jobs, stopping if Redis goes away again', async () => {
    const { service, DebugJob, queue } = setup();
    DebugJob.all.mockResolvedValue([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
    queue.add.mockResolvedValueOnce(undefined).mockRejectedValue(new Error());

    await service.enqueueWaitingJobs();
    expect(queue.add.mock.calls).toEqual([['a'], ['b']]);
  });

  it('enqueues waiting jobs whenever Redis becomes ready', () => {
    const { service, queue } = setup();
    const spy = vi.spyOn(service, 'enqueueWaitingJobs').mockResolvedValue();
    service.onModuleInit();
    expect(spy).not.toHaveBeenCalled();
    queue.onReady.mock.calls[0]?.[0]();
    expect(spy).toHaveBeenCalledOnce();
  });

  it('reports missing jobs and conflicting status updates', async () => {
    const { service, DebugJob } = setup();
    DebugJob.first.mockResolvedValue(null);
    DebugJob.updateFirst.mockResolvedValue(null);
    await expect(service.findOne('x')).rejects.toThrow(NotFoundException);
    await expect(service.updateStatus('x', 'FAILED')).rejects.toThrow(
      NotFoundException,
    );
    DebugJob.updateFirst.mockRejectedValue({ sqlState: '23505' });
    await expect(service.updateStatus('x', 'PENDING')).rejects.toThrow(
      ConflictException,
    );
  });
});
