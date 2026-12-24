import { Logger } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeModel } from '../../../../test/fake-model.js';
import { tempWorkspace } from '../../../../test/temp-workspace.js';
import type { WorkspaceManager } from '../../../checkout/workspace.manager.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { OpenRouterService } from '../../services/openrouter.service.js';
import { AiError } from '../../types/ai-error.js';
import { RelevantFilesService } from '../code-analyzer/relevant-files.service.js';
import { WorkspaceReader } from '../code-analyzer/workspace-reader.js';
import { FixAgent } from './fix.agent.js';
import type { FixQueue } from './fix.queue.js';
import { FixService } from './fix.service.js';

const edit = {
  filePath: 'src/users.js',
  startLine: 1,
  oldText: 'const find = (id) => users.find((u) => u.id === id);',
  newText: 'const find = (id) => users.find((u) => u.id === Number(id));',
};
const fix = {
  summary: 'Converts the ID to a number.',
  confidence: 0.9,
  risk: 'LOW',
  edits: [edit],
  sideEffects: [],
  verificationSteps: ['Open /users/7.'],
};
const files = {
  'src/users.js': `${edit.oldText}\nconst password = "hunter2";\n`,
  'src/profile.js': 'user.name;\n',
  '.env': 'hunter2',
};
const job = {
  id: 'job-1',
  errorMessage: "TypeError: boom, token='hunter2hunter2'",
  workspacePath: '/srv/workspaces/job-1' as string | null,
  repositoryScan: { languages: [{ name: 'JavaScript' }] },
  codeAnalysis: { relevantFiles: ['src/profile.js', 'src/users.js', '.env'] },
  rootCauseAnalysisStatus: 'COMPLETED',
  rootCauseAnalysis: {
    rootCause: 'IDs of different types are compared.' as string | null,
    location: { filePath: 'src/users.js', lineNumber: 1 },
    causalChain: [{ description: 'No user is found.', location: null }],
    supportingFindings: [],
  } as object | null,
  fixProposalStatus: 'NOT_STARTED',
  fixProposalError: null,
  fixProposal: null,
};

function setup(changes: Partial<typeof job> = {}, answer: object = {}) {
  const DebugJob = fakeModel();
  DebugJob.updateFirst.mockResolvedValue({ ...job, ...changes });
  DebugJob.first.mockResolvedValue({ ...job, ...changes });
  const workspace = tempWorkspace(files);
  const locate = vi.fn().mockResolvedValue(workspace);
  const complete = vi
    .fn()
    .mockResolvedValue(JSON.stringify({ ...fix, ...answer }));
  const prisma = {
    db: { orm: { public: { DebugJob } } },
  } as never as PrismaService;
  const reader = new WorkspaceReader();
  const agent = new FixAgent(
    prisma,
    { locate } as never as WorkspaceManager,
    new RelevantFilesService(reader),
    reader,
    { complete } as never as OpenRouterService,
  );
  const add = vi.fn();
  const service = new FixService(prisma, { add } as never as FixQueue);
  const updates = () => DebugJob.updateFirst.mock.calls.map(([data]) => data);
  return { agent, service, add, locate, complete, updates, workspace };
}

beforeAll(() => Logger.overrideLogger(false));

describe('FixAgent', () => {
  it('stores a proposal with a diff, and changes no file', async () => {
    const { agent, updates, workspace } = setup();
    await agent.run('job-1');
    expect(updates()).toEqual([
      { fixProposalStatus: 'IN_PROGRESS', fixProposalError: null },
      {
        fixProposalStatus: 'COMPLETED',
        fixProposal: {
          ...fix,
          diff: `--- a/src/users.js
+++ b/src/users.js
@@ -1,2 +1,2 @@
-${edit.oldText}
+${edit.newText}
 const password = "[REDACTED]";
`,
        },
      },
    ]);
    for (const [path, content] of Object.entries(files)) {
      expect(readFileSync(join(workspace, path), 'utf8')).toBe(content);
    }
  });

  it('gives the model the diagnosis and the code, without secrets', async () => {
    const { agent, complete } = setup();
    await agent.run('job-1');
    const { system, user } = complete.mock.calls[0]![0];
    const sent = JSON.parse(user);
    expect(sent).toMatchObject({
      languages: ['JavaScript'],
      diagnosis: job.rootCauseAnalysis,
    });
    // The file with the root cause first; sensitive files never.
    expect(sent.files.map((f: { path: string }) => f.path)).toEqual([
      'src/users.js',
      'src/profile.js',
    ]);
    expect(user).not.toContain('hunter2');
    expect(system).not.toContain('boom');
  });

  it('accepts that no code change helps', async () => {
    const { agent, updates } = setup({}, { edits: [] });
    await agent.run('job-1');
    expect(updates()[1].fixProposal).toMatchObject({ edits: [], diff: '' });
  });

  it.each([
    ['a file it was not shown', { edits: [{ ...edit, filePath: '.env' }] }],
    ['a path outside', { edits: [{ ...edit, filePath: '../../etc/passwd' }] }],
    ['imagined code', { edits: [{ ...edit, oldText: 'imagined' }] }],
    ['one bad edit', { edits: [edit, { ...edit, oldText: 'imagined' }] }],
    ['no effect', { edits: [{ ...edit, newText: edit.oldText }] }],
    ['a missing field', { summary: undefined }],
    ['an unknown field', { command: 'rm -rf /' }],
    ['confidence above 1', { confidence: 90 }],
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

  it('fails without a root cause, a workspace or readable files', async () => {
    const noCause = setup({ rootCauseAnalysis: null });
    await expect(noCause.agent.run('job-1')).rejects.toThrow(/must be known/);
    const noWorkspace = setup();
    noWorkspace.locate.mockResolvedValue(null);
    await expect(noWorkspace.agent.run('job-1')).rejects.toThrow(
      /no longer exists/,
    );
    const noFiles = setup();
    noFiles.locate.mockResolvedValue(tempWorkspace({ 'a.txt': '' }));
    await expect(noFiles.agent.run('job-1')).rejects.toThrow(/can be read/);
    for (const { complete } of [noCause, noWorkspace, noFiles]) {
      expect(complete).not.toHaveBeenCalled();
    }
  });
});

describe('FixService', () => {
  it('queues a job whose root cause is known', async () => {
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
    [{ rootCauseAnalysisStatus: 'IN_PROGRESS' }, 'root cause analysis first'],
    [{ rootCauseAnalysis: { rootCause: null } }, 'nothing to fix'],
    [{ workspacePath: null }, 'expired'],
  ])('refuses %j', async (changes, message) => {
    const { service, add } = setup(changes);
    await expect(service.request('job-1')).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining(message),
    });
    expect(add).not.toHaveBeenCalled();
  });
});
