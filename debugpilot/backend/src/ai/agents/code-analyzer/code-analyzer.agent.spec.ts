import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { fakeModel } from '../../../../test/fake-model.js';
import { tempWorkspace } from '../../../../test/temp-workspace.js';
import type { WorkspaceManager } from '../../../checkout/workspace.manager.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { OpenRouterService } from '../../services/openrouter.service.js';
import { AiError } from '../../types/ai-error.js';
import { AnalysisError } from '../shared/analysis-agent.js';
import type { AnalysisPayload } from '../shared/analysis.queue.js';
import { CodeAnalysisWorker } from './code-analysis.queue.js';
import { CodeAnalyzerAgent } from './code-analyzer.agent.js';
import { RelevantFilesService } from './relevant-files.service.js';
import { WorkspaceReader } from './workspace-reader.js';

const finding = {
  filePath: 'src/user.ts',
  lineNumber: 1,
  issue: 'Missing null check',
  description: 'user may be undefined.',
  severity: 'HIGH',
  confidence: 0.9,
};
const answer = { summary: 'One issue.', findings: [finding] };

function setup(files: Record<string, string> = { 'src/user.ts': 'user.name' }) {
  const job = {
    id: 'job-1',
    errorMessage:
      "TypeError: reading 'name' with password='hunter2hunter2'\n at src/user.ts:1:1",
    checkoutStatus: 'CHECKED_OUT',
    // Never used to find the workspace.
    workspacePath: '/etc',
    repositoryScan: {
      languages: [{ name: 'TypeScript', files: 1, bytes: 9 }],
      frameworks: ['Express'],
    } as unknown,
  };
  const DebugJob = fakeModel();
  DebugJob.updateFirst.mockResolvedValue(job);
  const locate = vi.fn().mockResolvedValue(tempWorkspace(files));
  const complete = vi.fn().mockResolvedValue(JSON.stringify(answer));
  const agent = new CodeAnalyzerAgent(
    { db: { orm: { public: { DebugJob } } } } as never as PrismaService,
    { locate } as never as WorkspaceManager,
    new RelevantFilesService(new WorkspaceReader()),
    { complete } as never as OpenRouterService,
  );
  const updates = () => DebugJob.updateFirst.mock.calls.map(([data]) => data);
  return { agent, job, DebugJob, locate, complete, updates };
}

beforeAll(() => Logger.overrideLogger(false));

describe('CodeAnalyzerAgent', () => {
  it('stores the validated findings on the job', async () => {
    const { agent, updates, locate } = setup();
    await agent.run('job-1');
    expect(locate).toHaveBeenCalledExactlyOnceWith('job-1');
    expect(updates()).toEqual([
      { codeAnalysisStatus: 'IN_PROGRESS', codeAnalysisError: null },
      {
        codeAnalysisStatus: 'COMPLETED',
        codeAnalysis: { ...answer, relevantFiles: ['src/user.ts'] },
      },
    ]);
  });

  it('sends the error, metadata and code as data, without secrets', async () => {
    const { agent, complete } = setup({
      'src/user.ts': 'const apiKey = "hunter2hunter2"; user.name',
      '.env': 'NAME=hunter2',
    });
    await agent.run('job-1');
    const { system, user } = complete.mock.calls[0]![0];
    expect(JSON.parse(user)).toMatchObject({
      errorMessage: expect.stringContaining('[REDACTED]'),
      languages: ['TypeScript'],
      frameworks: ['Express'],
      files: [
        {
          path: 'src/user.ts',
          code: '1: const apiKey = "[REDACTED]"; user.name',
        },
      ],
    });
    expect(user).not.toContain('hunter2');
    expect(system).not.toContain('user.name');
  });

  it('does nothing unless an analysis is due', async () => {
    const { agent, DebugJob, locate } = setup();
    DebugJob.updateFirst.mockResolvedValue(null);
    await agent.run('job-1');
    expect(locate).not.toHaveBeenCalled();
  });

  it('fails if the workspace is missing or not checked out', async () => {
    const { agent, job, locate, complete } = setup();
    locate.mockResolvedValue(null);
    await expect(agent.run('job-1')).rejects.toThrow(/no longer exists/);
    job.checkoutStatus = 'FAILED';
    await expect(agent.run('job-1')).rejects.toThrow(/no longer exists/);
    expect(locate).toHaveBeenCalledOnce();
    expect(complete).not.toHaveBeenCalled();
  });

  it('completes without asking the model if there is no code', async () => {
    const { agent, updates, complete } = setup({ 'README.md': 'x' });
    await agent.run('job-1');
    expect(complete).not.toHaveBeenCalled();
    expect(updates()[1]).toMatchObject({
      codeAnalysisStatus: 'COMPLETED',
      codeAnalysis: { findings: [], relevantFiles: [] },
    });
  });

  it('works without scanner metadata', async () => {
    const { agent, job, updates } = setup();
    job.repositoryScan = null;
    await agent.run('job-1');
    expect(updates()).toHaveLength(2);
  });

  it('stores nothing from a malformed answer', async () => {
    const { agent, complete, updates } = setup();
    complete.mockResolvedValue('{"summary":1}');
    await expect(agent.run('job-1')).rejects.toMatchObject({
      reason: 'INVALID_RESPONSE',
    });
    expect(updates()).toHaveLength(1);
  });
});

describe('CodeAnalysisWorker', () => {
  const queueJob = (finished: boolean) =>
    ({
      data: { debugJobId: 'job-1' },
      finishedOn: finished ? 1 : undefined,
    }) as Job<AnalysisPayload>;

  it('retries OpenRouter failures, then records them', async () => {
    const { agent, complete, updates } = setup();
    const worker = new CodeAnalysisWorker(agent);
    const error = new AiError('RATE_LIMITED', 'Try later', { detail: 'x' });
    complete.mockRejectedValue(error);
    await expect(worker.process(queueJob(false))).rejects.toBe(error);
    await worker.onFailed(queueJob(false), error);
    await worker.onFailed(queueJob(true), error);
    expect(updates().slice(1)).toEqual([
      { codeAnalysisStatus: 'QUEUED', codeAnalysisError: null },
      { codeAnalysisStatus: 'FAILED', codeAnalysisError: 'Try later' },
    ]);
  });

  it('does not retry without an API key or a workspace', async () => {
    const { agent, complete, locate } = setup();
    const worker = new CodeAnalysisWorker(agent);
    complete.mockRejectedValue(new AiError('NOT_CONFIGURED', 'Not set up'));
    await expect(worker.process(queueJob(false))).rejects.toEqual(
      new AnalysisError('Not set up'),
    );
    locate.mockResolvedValue(null);
    await expect(worker.process(queueJob(false))).rejects.toThrow(
      AnalysisError,
    );
  });

  it('does not reveal unexpected errors, and survives a lost database', async () => {
    const { agent, DebugJob, updates } = setup();
    const worker = new CodeAnalysisWorker(agent);
    await worker.onFailed(queueJob(true), new Error('secret at /srv/x.js'));
    expect(updates()).toEqual([
      {
        codeAnalysisStatus: 'FAILED',
        codeAnalysisError: 'Unexpected error; see the worker log',
      },
    ]);
    DebugJob.updateFirst.mockRejectedValue(new Error('database down'));
    await expect(
      worker.onFailed(queueJob(true), new Error('x')),
    ).resolves.toBeUndefined();
  });
});
