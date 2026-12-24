import { fakeModel } from '../../../../test/fake-model.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { CodeAnalysisQueue } from './code-analysis.queue.js';
import { CodeAnalysisService } from './code-analysis.service.js';

function setup(fields: object = {}) {
  const job = {
    id: 'job-1',
    checkoutStatus: 'CHECKED_OUT',
    workspacePath: '/srv/workspaces/job-1',
    codeAnalysisStatus: 'NOT_STARTED',
    codeAnalysisError: null,
    codeAnalysis: null,
    ...fields,
  };
  const DebugJob = fakeModel();
  DebugJob.first.mockResolvedValue(job);
  DebugJob.updateFirst.mockImplementation((data) =>
    Promise.resolve({ ...job, ...data }),
  );
  const add = vi.fn().mockResolvedValue(undefined);
  const service = new CodeAnalysisService(
    { db: { orm: { public: { DebugJob } } } } as never as PrismaService,
    { add } as never as CodeAnalysisQueue,
  );
  return { service, DebugJob, add };
}

describe('CodeAnalysisService', () => {
  it.each(['NOT_STARTED', 'COMPLETED', 'FAILED'])(
    'queues an analysis when it is %s',
    async (codeAnalysisStatus) => {
      const { service, add } = setup({ codeAnalysisStatus });
      expect(await service.request('job-1')).toEqual({
        debugJobId: 'job-1',
        analysisStatus: 'QUEUED',
        error: null,
        summary: null,
        relevantFiles: [],
        findings: [],
      });
      expect(add).toHaveBeenCalledExactlyOnceWith('job-1');
    },
  );

  it('does not restart a running analysis', async () => {
    const { service, DebugJob } = setup({ codeAnalysisStatus: 'IN_PROGRESS' });
    const { analysisStatus } = await service.request('job-1');
    expect(analysisStatus).toBe('IN_PROGRESS');
    expect(DebugJob.updateFirst).not.toHaveBeenCalled();
  });

  it('restores the previous result if the queue is unavailable', async () => {
    const previous = {
      codeAnalysisStatus: 'COMPLETED',
      codeAnalysisError: null,
      codeAnalysis: { summary: 's' },
    };
    const { service, DebugJob, add } = setup(previous);
    add.mockRejectedValue(new Error('down'));
    await expect(service.request('job-1')).rejects.toThrow('down');
    expect(DebugJob.updateFirst).toHaveBeenLastCalledWith(previous);
  });

  it.each([
    { checkoutStatus: 'IN_PROGRESS' },
    { checkoutStatus: 'FAILED', workspacePath: null },
    { workspacePath: null },
  ])('refuses a job without a workspace: %j', async (fields) => {
    const { service, add } = setup(fields);
    await expect(service.request('job-1')).rejects.toMatchObject({
      status: 409,
    });
    expect(add).not.toHaveBeenCalled();
  });

  it('reports an unknown job', async () => {
    const { service, DebugJob } = setup();
    DebugJob.first.mockResolvedValue(null);
    await expect(service.request('x')).rejects.toMatchObject({ status: 404 });
    await expect(service.find('x')).rejects.toMatchObject({ status: 404 });
  });
});
