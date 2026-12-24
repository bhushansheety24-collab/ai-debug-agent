import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { fakeModel } from '../../test/fake-model.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { WorkspaceManager } from './workspace.manager.js';

const JOB = '01a2a848-c6ba-71ed-b116-013204fdd2cd';
const OTHER = '01a2a848-c6ba-71ed-b116-013204fdd2ce';

describe('WorkspaceManager', () => {
  let temp: string;
  let root: string;
  let DebugJob: ReturnType<typeof fakeModel>;
  let workspaces: WorkspaceManager;

  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => {
    temp = realpathSync(mkdtempSync(join(tmpdir(), 'debugpilot-ws-')));
    root = join(temp, 'nested/root');
    vi.stubEnv('WORKSPACE_ROOT', root);
    DebugJob = fakeModel();
    workspaces = new WorkspaceManager({
      db: { orm: { public: { DebugJob } } },
    } as never as PrismaService);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(temp, { recursive: true, force: true });
  });

  it('creates a private directory per job and records it', async () => {
    const path = await workspaces.create(JOB);
    expect(path).toBe(join(root, JOB));
    expect(statSync(path).mode & 0o777).toBe(0o700);
    expect(DebugJob.where).toHaveBeenCalledWith({ id: JOB });
    expect(DebugJob.updateFirst).toHaveBeenCalledWith({ workspacePath: path });
    await expect(workspaces.create(OTHER)).resolves.not.toBe(path);
  });

  it('starts empty again when a job is retried', async () => {
    const path = await workspaces.create(JOB);
    writeFileSync(join(path, 'leftover'), '');
    await workspaces.create(JOB);
    expect(readdirSync(path)).toEqual([]);
  });

  it.each(['../escape', '/etc', '', '.', `${JOB}/../../x`, `${JOB}\0`])(
    'rejects the job ID %j',
    async (id) => {
      await expect(workspaces.create(id)).rejects.toThrow('Invalid job ID');
      await expect(workspaces.remove(id)).rejects.toThrow('Invalid job ID');
    },
  );

  it('removes a workspace without following symlinks', async () => {
    const outside = join(temp, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'keep'), '');
    const path = await workspaces.create(JOB);
    symlinkSync(outside, join(path, 'link'));

    await workspaces.remove(JOB);
    expect(existsSync(path)).toBe(false);
    expect(existsSync(join(outside, 'keep'))).toBe(true);
    expect(DebugJob.updateFirst).toHaveBeenLastCalledWith({
      workspacePath: null,
    });
    await expect(workspaces.remove(JOB)).resolves.toBeUndefined();
  });

  it.each([
    ['deleted', null, false],
    ['finished long ago', { status: 'COMPLETED', age: 25 }, false],
    ['finished recently', { status: 'COMPLETED', age: 23 }, true],
    ['unfinished', { status: 'AWAITING_APPROVAL', age: 999 }, true],
  ])('cleans up correctly after a job that is %s', async (_n, job, kept) => {
    const path = await workspaces.create(JOB);
    mkdirSync(join(root, 'not-a-job'));
    DebugJob.first.mockResolvedValue(
      job && {
        status: job.status,
        updatedAt: new Date(Date.now() - job.age * 3_600_000),
      },
    );
    await workspaces.removeExpired();
    expect(existsSync(path)).toBe(kept);
    expect(existsSync(join(root, 'not-a-job'))).toBe(true);
  });
});
