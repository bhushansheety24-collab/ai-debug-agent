import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { WorkspaceReader } from '../src/ai/agents/code-analyzer/workspace-reader.js';
import {
  TestAgent,
  type TestRun,
} from '../src/ai/agents/test-run/test.agent.js';
import type { WorkspaceManager } from '../src/checkout/workspace.manager.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { DockerSandboxFactory } from '../src/sandbox/docker-sandbox.js';
import { fakeModel } from './fake-model.js';
import { tempWorkspace } from './temp-workspace.js';

const docker = (...args: string[]) =>
  execFileSync('docker', args, { encoding: 'utf8', stdio: 'pipe' });
const hasDocker = (() => {
  try {
    docker('info');
    return true;
  } catch {
    return false;
  }
})();
const IMAGE = 'node:22-slim';

// Real containers. Skipped on machines without Docker.
describe.skipIf(!hasDocker)('Docker sandbox (e2e)', () => {
  beforeAll(() => {
    Logger.overrideLogger(false);
    // May download the image.
    docker('run', '--rm', IMAGE, 'true');
  }, 300_000);
  afterEach(() => {
    vi.unstubAllEnvs();
    expect(
      docker('ps', '--all', '--quiet', '--filter=label=debugpilot.sandbox'),
    ).toBe('');
  });

  const node = (code: string) => ['node', '--eval', code];
  async function withSandbox(
    test: (
      sandbox: Awaited<ReturnType<DockerSandboxFactory['open']>>,
    ) => Promise<void>,
  ) {
    const sandbox = await new DockerSandboxFactory().open(randomUUID(), IMAGE);
    try {
      await test(sandbox);
    } finally {
      await sandbox.close();
    }
  }

  it('finds out that a fix works, without changing the workspace', async () => {
    const files = {
      'package.json': '{"type":"module","scripts":{"test":"node --test"}}',
      'src/add.js': 'export const add = (a, b) => a - b;\n',
      'test/add.test.js': `import assert from 'node:assert';
import test from 'node:test';
import { add } from '../src/add.js';
test('adds', () => assert.equal(add(2, 2), 4));
`,
    };
    const workspace = tempWorkspace(files);
    const id = randomUUID();
    const DebugJob = fakeModel();
    DebugJob.updateFirst.mockResolvedValue({
      id,
      checkedOutSha: 'a'.repeat(40),
      fixProposal: {
        edits: [
          {
            filePath: 'src/add.js',
            startLine: 1,
            oldText: 'export const add = (a, b) => a - b;',
            newText: 'export const add = (a, b) => a + b;',
          },
        ],
      },
    });
    const agent = new TestAgent(
      { db: { orm: { public: { DebugJob } } } } as never as PrismaService,
      { locate: async () => workspace } as never as WorkspaceManager,
      new WorkspaceReader(),
      new DockerSandboxFactory(),
    );
    await agent.run(id);
    const run = DebugJob.updateFirst.mock.calls[1]![0].testRun as TestRun;
    expect(run.verdict).toBe('FIXED');
    expect(run.before.output).toContain('0 == 4');
    expect(run.after.output).toMatch(/pass 1\b/);
    for (const [path, content] of Object.entries(files)) {
      expect(readFileSync(join(workspace, path), 'utf8')).toBe(content);
    }
  }, 60_000);

  it('isolates the code', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'hunter2');
    await withSandbox(async (sandbox) => {
      const root = tempWorkspace({ '-dir/a b.txt': 'content' });
      await sandbox.copyIn(root, ['-dir/a b.txt']);
      await sandbox.goOffline();
      const { output } = await sandbox.run(
        node(`
          const fs = require('fs');
          const attempt = (f) => { try { return f() ?? 'done' } catch (e) { return e.code } };
          (async () => console.log(JSON.stringify({
            file: fs.readFileSync('a b.txt', 'utf8'),
            user: process.getuid(),
            env: Object.values(process.env).some((v) => v.includes('hunter2')),
            system: attempt(() => fs.writeFileSync('/etc/x', '')),
            tooLarge: attempt(() => { for (let i = 0; i < 2000; i++) fs.appendFileSync('/tmp/x', Buffer.alloc(1e6)) }),
            docker: fs.existsSync('/var/run/docker.sock'),
            capabilities: /CapEff:\\s*0+\\n/.test(fs.readFileSync('/proc/self/status', 'utf8')),
            network: Object.keys(require('os').networkInterfaces()),
            internet: await fetch('http://1.1.1.1').then(() => 'online', (e) => e.cause.code),
          })))();`),
        '-dir',
      );
      expect(JSON.parse(output)).toEqual({
        file: 'content',
        user: 1000,
        env: false,
        system: 'EROFS',
        tooLarge: 'ENOSPC',
        docker: false,
        capabilities: true,
        network: ['lo'],
        internet: 'ENETUNREACH',
      });
    });
  }, 60_000);

  it('ends code that runs too long or in the background', async () => {
    vi.stubEnv('SANDBOX_TIMEOUT_SECONDS', '2');
    await withSandbox(async (sandbox) => {
      const endless = await sandbox.run(
        node(`
          require('child_process').spawn('sleep', ['1000'], { detached: true, stdio: 'inherit' }).unref();
          process.on('SIGTERM', () => {});
          console.log('started');
          for (;;);`),
        '.',
      );
      expect(endless).toMatchObject({
        exitCode: 137,
        timedOut: true,
        output: 'started\n',
      });
      expect(endless.durationMs).toBeLessThan(10_000);
      // Only the container's own first process may be left of the two.
      const sleeping = await sandbox.run(
        node(`
          const fs = require('fs');
          const pids = fs.readdirSync('/proc').filter((name) => /^\\d+$/.test(name));
          console.log(pids.filter((pid) => /^\\d+ .sleep. [^Z]/.test(fs.readFileSync('/proc/' + pid + '/stat', 'utf8'))).join());`),
        '.',
      );
      expect(sleeping.output).toBe('1\n');
    });
  }, 60_000);

  it('limits the memory, and reports a sandbox that stopped', async () => {
    vi.stubEnv('SANDBOX_MEMORY_MB', '256');
    await withSandbox(async (sandbox) => {
      const greedy = await sandbox.run(
        node('const a = []; for (;;) a.push(Buffer.alloc(1e7, 1));'),
        '.',
      );
      expect(greedy).toMatchObject({ exitCode: 137, timedOut: false });
      await sandbox.close();
      await expect(sandbox.run(['true'], '.')).rejects.toThrow(
        /stopped working/,
      );
    });
  }, 60_000);

  it('reports an image that does not exist', async () => {
    await expect(
      new DockerSandboxFactory().open(randomUUID(), 'debugpilot.invalid/none'),
    ).rejects.toThrow(/check that Docker runs/);
  }, 60_000);
});
