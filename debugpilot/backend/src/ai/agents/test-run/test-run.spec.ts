import { Logger } from '@nestjs/common';
import { fakeModel } from '../../../../test/fake-model.js';
import { tempWorkspace } from '../../../../test/temp-workspace.js';
import type { WorkspaceManager } from '../../../checkout/workspace.manager.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import {
  SandboxError,
  type DockerSandboxFactory,
} from '../../../sandbox/docker-sandbox.js';
import { WorkspaceReader } from '../code-analyzer/workspace-reader.js';
import { AnalysisError } from '../shared/analysis-agent.js';
import type { TestRunQueue } from './test-run.queue.js';
import { TestRunService } from './test-run.service.js';
import { TestAgent } from './test.agent.js';

const job = {
  id: 'job-1',
  workspacePath: '/srv/workspaces/job-1' as string | null,
  checkedOutSha: 'a'.repeat(40),
  fixProposalStatus: 'COMPLETED',
  fixProposal: {
    edits: [
      { filePath: 'a.js', startLine: 1, oldText: 'old', newText: 'new' },
    ] as object[],
  } as object | null,
  testRunStatus: 'NOT_STARTED',
  testRunError: null,
  testRun: null,
};
const result = (exitCode: number, output = '') => ({
  exitCode,
  timedOut: false,
  durationMs: 5,
  output,
});

function setup(changes: Partial<typeof job> = {}) {
  const DebugJob = fakeModel();
  DebugJob.updateFirst.mockResolvedValue({ ...job, ...changes });
  DebugJob.first.mockResolvedValue({ ...job, ...changes });
  const calls: string[] = [];
  const log =
    (name: string) =>
    async (...args: unknown[]) =>
      void calls.push([name, ...args.slice(0, 1).flat()].join(' '));
  const run = vi.fn().mockResolvedValue(result(0));
  const sandbox = {
    copyIn: vi.fn(async () => void calls.push('copy')),
    writeFile: vi.fn(log('write')),
    goOffline: vi.fn(log('offline')),
    close: vi.fn(log('close')),
    run: vi.fn(async (command: string[], ...rest: unknown[]) => {
      calls.push(command.slice(0, 2).join(' '));
      return run(command, ...rest);
    }),
  };
  const open = vi.fn().mockResolvedValue(sandbox);
  const locate = vi.fn().mockResolvedValue(
    tempWorkspace({
      'a.js': 'old\n',
      'package.json': '{"scripts":{"test":"node --test"}}',
      '.env': 'SECRET=1',
    }),
  );
  const prisma = {
    db: { orm: { public: { DebugJob } } },
  } as never as PrismaService;
  const agent = new TestAgent(
    prisma,
    { locate } as never as WorkspaceManager,
    new WorkspaceReader(),
    { open } as never as DockerSandboxFactory,
  );
  const add = vi.fn();
  const service = new TestRunService(prisma, { add } as never as TestRunQueue);
  const stored = () => DebugJob.updateFirst.mock.calls[1]![0].testRun;
  return { agent, service, add, open, locate, run, sandbox, calls, stored };
}

beforeAll(() => Logger.overrideLogger(false));

describe('TestAgent', () => {
  it('tests without and with the fix, offline', async () => {
    const { agent, calls, sandbox, stored } = setup();
    await agent.run('job-1');
    expect(calls).toEqual([
      'copy',
      'npm install',
      'offline',
      'npm test',
      'write a.js',
      'npm test',
      'close',
    ]);
    expect(sandbox.writeFile).toHaveBeenCalledWith('a.js', 'new\n');
    expect(sandbox.copyIn).toHaveBeenCalledWith(expect.any(String), [
      'a.js',
      'package.json',
    ]);
    expect(stored()).toEqual({
      fixId: expect.stringMatching(/^[0-9a-f]{64}$/),
      verdict: 'NO_REGRESSION',
      runtime: 'Node.js',
      directory: '.',
      command: 'npm test',
      before: { passed: true, ...result(0) },
      after: { passed: true, ...result(0) },
    });
  });

  it.each([
    [1, 0, 'FIXED'],
    [0, 0, 'NO_REGRESSION'],
    [1, 1, 'STILL_FAILING'],
    [0, 1, 'REGRESSION'],
  ])('exit codes %i and %i mean %s', async (before, after, verdict) => {
    const { agent, run, stored } = setup();
    run
      .mockResolvedValueOnce(result(0))
      .mockResolvedValueOnce(result(before))
      .mockResolvedValueOnce(result(after));
    await agent.run('job-1');
    expect(stored().verdict).toBe(verdict);
  });

  it('stores readable output without secrets', async () => {
    const { agent, run, stored } = setup();
    run.mockResolvedValue(
      result(0, "\u001b[31mred\u001b[0m\0\r\npassword='hunter2' \ud83d"),
    );
    await agent.run('job-1');
    expect(stored().after.output).toBe("red\npassword='[REDACTED]' \ufffd");
  });

  it('runs no tests if the installation fails', async () => {
    const { agent, run, calls } = setup();
    run.mockResolvedValue(result(1, 'npm error 404'));
    await expect(agent.run('job-1')).rejects.toThrow(
      'The dependencies could not be installed: npm error 404',
    );
    expect(calls).toEqual(['copy', 'npm install', 'close']);
  });

  it('runs no tests unless the sandbox is offline', async () => {
    const { agent, sandbox, calls } = setup();
    sandbox.goOffline.mockRejectedValue(new SandboxError('Still online'));
    await expect(agent.run('job-1')).rejects.toThrow(AnalysisError);
    expect(calls).toEqual(['copy', 'npm install', 'close']);
  });

  it('reports a missing Docker without retrying', async () => {
    const { agent, open } = setup();
    open.mockRejectedValue(new SandboxError('No Docker'));
    await expect(agent.run('job-1')).rejects.toThrow(
      new AnalysisError('No Docker'),
    );
  });

  it('starts no sandbox without a fix or a workspace', async () => {
    const noFix = setup({ fixProposal: { edits: [] } });
    await expect(noFix.agent.run('job-1')).rejects.toThrow(/proposed first/);
    const noWorkspace = setup();
    noWorkspace.locate.mockResolvedValue(null);
    await expect(noWorkspace.agent.run('job-1')).rejects.toThrow(
      /no longer exists/,
    );
    for (const { open } of [noFix, noWorkspace]) {
      expect(open).not.toHaveBeenCalled();
    }
  });
});

describe('TestRunService', () => {
  it('queues a job with a proposed code change', async () => {
    const { service, add } = setup();
    expect(await service.request('job-1')).toMatchObject({
      analysisStatus: 'QUEUED',
    });
    expect(add).toHaveBeenCalledExactlyOnceWith('job-1');
  });

  it.each([
    [{ fixProposalStatus: 'FAILED' }, 'fix proposal first'],
    [{ fixProposal: { edits: [] } }, 'nothing to test'],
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
