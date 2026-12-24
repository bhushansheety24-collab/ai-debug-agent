import { Logger } from '@nestjs/common';
import { fakeModel } from '../../../../test/fake-model.js';
import { tempWorkspace } from '../../../../test/temp-workspace.js';
import type { WorkspaceManager } from '../../../checkout/workspace.manager.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { OpenRouterService } from '../../services/openrouter.service.js';
import { AiError } from '../../types/ai-error.js';
import { RelevantFilesService } from '../code-analyzer/relevant-files.service.js';
import { WorkspaceReader } from '../code-analyzer/workspace-reader.js';
import { RootCauseAgent } from './root-cause.agent.js';
import type { RootCauseQueue } from './root-cause.queue.js';
import { RootCauseService } from './root-cause.service.js';

const finding = (filePath: string, issue: string) => ({
  filePath,
  lineNumber: 1,
  issue,
  description: issue,
  severity: 'HIGH',
  confidence: 0.9,
});
const findings = [
  finding('src/profile.js', 'No null check'),
  finding('src/users.js', 'Number compared with a string'),
];
const diagnosis = {
  rootCause: 'IDs of different types are compared.',
  explanation: 'user.id is a number, id a string.',
  confidence: 0.95,
  severity: 'HIGH',
  location: { filePath: 'src/users.js', lineNumber: 1 },
  causalChain: [
    {
      description: 'No user is found.',
      location: { filePath: 'src/users.js', lineNumber: 1 },
    },
    { description: 'name is read from undefined.', location: null },
  ],
  supportingFindings: [1],
  alternativeCauses: [],
};
const job = {
  id: 'job-1',
  errorMessage: "TypeError: boom, token='hunter2hunter2'",
  workspacePath: '/srv/workspaces/job-1',
  repositoryScan: { languages: [{ name: 'JavaScript' }] },
  errorAnalysisStatus: 'COMPLETED',
  errorAnalysis: {
    summary: 'name of undefined',
    origin: { filePath: '/app/src/long.js', lineNumber: 500 },
    stackFrames: [{ filePath: '/app/src/long.js', lineNumber: 500 }],
  } as object | null,
  codeAnalysisStatus: 'COMPLETED',
  codeAnalysis: {
    summary: 's',
    findings,
    relevantFiles: ['src/long.js', 'src/users.js', '.env', '../outside.js'],
  } as object | null,
  rootCauseAnalysisStatus: 'NOT_STARTED',
  rootCauseAnalysisError: null,
  rootCauseAnalysis: null,
};

function setup(changes: Partial<typeof job> = {}, answer: object = {}) {
  const DebugJob = fakeModel();
  DebugJob.updateFirst.mockResolvedValue({ ...job, ...changes });
  DebugJob.first.mockResolvedValue({ ...job, ...changes });
  const workspace = tempWorkspace({
    'src/profile.js': 'user.name',
    'src/users.js': 'users.find((u) => u.id === id); // key="hunter2"',
    'src/long.js': Array.from({ length: 900 }, (_, i) => `// ${i + 1}`).join(
      '\n',
    ),
    '.env': 'hunter2',
  });
  const locate = vi.fn().mockResolvedValue(workspace);
  const complete = vi
    .fn()
    .mockResolvedValue(JSON.stringify({ ...diagnosis, ...answer }));
  const prisma = {
    db: { orm: { public: { DebugJob } } },
  } as never as PrismaService;
  const agent = new RootCauseAgent(
    prisma,
    { locate } as never as WorkspaceManager,
    new RelevantFilesService(new WorkspaceReader()),
    { complete } as never as OpenRouterService,
  );
  const add = vi.fn();
  const service = new RootCauseService(prisma, {
    add,
  } as never as RootCauseQueue);
  const updates = () => DebugJob.updateFirst.mock.calls.map(([data]) => data);
  const result = () => updates()[1].rootCauseAnalysis;
  return { agent, service, add, locate, complete, updates, result };
}

beforeAll(() => Logger.overrideLogger(false));

describe('RootCauseAgent', () => {
  it('stores the diagnosis with the findings that support it', async () => {
    const { agent, updates } = setup();
    await agent.run('job-1');
    expect(updates()).toEqual([
      { rootCauseAnalysisStatus: 'IN_PROGRESS', rootCauseAnalysisError: null },
      {
        rootCauseAnalysisStatus: 'COMPLETED',
        rootCauseAnalysis: { ...diagnosis, supportingFindings: [findings[1]] },
      },
    ]);
  });

  it('gives the model both results and the code, without secrets', async () => {
    const { agent, complete } = setup();
    await agent.run('job-1');
    const { system, user } = complete.mock.calls[0]![0];
    const sent = JSON.parse(user);
    expect(sent).toMatchObject({
      languages: ['JavaScript'],
      errorAnalysis: { summary: 'name of undefined' },
      codeFindings: findings.map((f, index) => ({ index, ...f })),
    });
    // Files with findings first; sensitive and outside files never.
    expect(sent.files.map((f: { path: string }) => f.path)).toEqual([
      'src/profile.js',
      'src/users.js',
      'src/long.js',
    ]);
    // The origin of the error decides which part of a long file is shown.
    expect(sent.files[2].code).toContain('\n500: // 500\n');
    expect(sent.files[2].code).not.toContain('\n700: ');
    expect(sent.errorMessage).toContain('[REDACTED]');
    expect(system).not.toContain('boom');
  });

  it('drops locations and findings that do not exist', async () => {
    const { agent, result } = setup(
      {},
      {
        location: { filePath: '/etc/passwd', lineNumber: 1 },
        causalChain: [
          {
            description: 'x',
            location: { filePath: './src/users.js', lineNumber: 99 },
          },
        ],
        supportingFindings: [7, 0, 0],
      },
    );
    await agent.run('job-1');
    expect(result()).toMatchObject({
      location: null,
      causalChain: [
        {
          description: 'x',
          location: { filePath: 'src/users.js', lineNumber: null },
        },
      ],
      supportingFindings: [findings[0]],
    });
  });

  it('accepts that the cause stays unknown', async () => {
    const { agent, result } = setup({}, { rootCause: null, confidence: 0.1 });
    await agent.run('job-1');
    expect(result()).toMatchObject({ rootCause: null, location: null });
  });

  it.each([
    ['a wrong type', { rootCause: 5 }],
    ['a missing field', { explanation: undefined }],
    ['confidence above 1', { confidence: 95 }],
    ['an unknown field', { patch: 'rm -rf /' }],
    ['a negative index', { supportingFindings: [-1] }],
  ])('stores nothing from an answer with %s', async (_name, answer) => {
    const { agent, updates } = setup({}, answer);
    await expect(agent.run('job-1')).rejects.toMatchObject({
      reason: 'INVALID_RESPONSE',
    });
    expect(updates()).toHaveLength(1);
  });

  it('passes OpenRouter failures on', async () => {
    const { agent, complete } = setup();
    const error = new AiError('RATE_LIMITED', 'Try later');
    complete.mockRejectedValue(error);
    await expect(agent.run('job-1')).rejects.toBe(error);
  });

  it('fails without earlier results or a workspace', async () => {
    for (const missing of [{ errorAnalysis: null }, { codeAnalysis: null }]) {
      const { agent, complete } = setup(missing);
      await expect(agent.run('job-1')).rejects.toThrow(/completed first/);
      expect(complete).not.toHaveBeenCalled();
    }
    const { agent, locate } = setup();
    locate.mockResolvedValue(null);
    await expect(agent.run('job-1')).rejects.toThrow(/no longer exists/);
  });
});

describe('RootCauseService', () => {
  it('queues a job whose other analyses are completed', async () => {
    const { service, add } = setup();
    expect(await service.request('job-1')).toEqual({
      debugJobId: 'job-1',
      analysisStatus: 'QUEUED',
      error: null,
      analysis: null,
    });
    expect(add).toHaveBeenCalledExactlyOnceWith('job-1');
  });

  it.each([
    [{ errorAnalysisStatus: 'FAILED' }, 'first: error analysis'],
    [{ codeAnalysisStatus: 'IN_PROGRESS' }, 'first: code analysis'],
    [
      { errorAnalysisStatus: 'QUEUED', codeAnalysisStatus: 'QUEUED' },
      'first: error analysis, code analysis',
    ],
    [{ workspacePath: null as never }, 'expired'],
  ])('refuses %j', async (changes, message) => {
    const { service, add } = setup(changes);
    await expect(service.request('job-1')).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining(message),
    });
    expect(add).not.toHaveBeenCalled();
  });
});
