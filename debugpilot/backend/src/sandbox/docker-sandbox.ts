import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';
import { Injectable, Logger } from '@nestjs/common';
import { intFromEnv } from '../common/env.js';

/** The message is safe to show to API clients. */
export class SandboxError extends Error {}

export interface CommandResult {
  /** 137 if the command was killed, for example for using too much memory. */
  exitCode: number;
  timedOut: boolean;
  durationMs: number;
  /** The end of what the command printed. Untrusted. */
  output: string;
}

const PROJECT = '/sandbox/project';
const HOME = '/sandbox/home';
const NETWORK = 'bridge';
/** Includes downloading the image, once. */
const START_TIMEOUT_MS = 10 * 60_000;
const MANAGEMENT_TIMEOUT_MS = 60_000;
const MAX_OUTPUT_CHARS = 20_000;

// Everything else, including DATABASE_URL and API keys, is withheld.
const PASSED_ENV = [
  'PATH',
  'HOME',
  'DOCKER_HOST',
  'DOCKER_CONTEXT',
  'DOCKER_CONFIG',
  'DOCKER_CERT_PATH',
  'DOCKER_TLS_VERIFY',
];

/** Starts containers in which untrusted code can run. Needs Docker. */
@Injectable()
export class DockerSandboxFactory {
  private readonly memoryMb = intFromEnv('SANDBOX_MEMORY_MB', 2048, 256);
  private readonly timeoutMs =
    intFromEnv('SANDBOX_TIMEOUT_SECONDS', 300) * 1000;

  /**
   * Starts a container with network access, which goOffline() takes away. It
   * shares no files with this machine.
   */
  async open(id: string, image: string): Promise<DockerSandbox> {
    const name = `debugpilot-sandbox-${id}`;
    // Left behind if a worker crashed.
    await docker(['rm', '--force', name]);
    const { exitCode, output } = await docker(
      [
        'run',
        '--detach',
        '--rm',
        `--name=${name}`,
        '--hostname=sandbox',
        '--label=debugpilot.sandbox',
        `--network=${NETWORK}`,
        '--user=1000:1000',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges',
        '--read-only',
        // In memory, so that both sizes are limited and nothing is left on disk.
        `--tmpfs=/sandbox:rw,exec,nosuid,nodev,uid=1000,gid=1000,mode=700,size=${Math.floor(this.memoryMb / 2)}m`,
        '--tmpfs=/tmp:rw,exec,nosuid,nodev,size=64m',
        `--memory=${this.memoryMb}m`,
        // Equal to the memory, which means no swap.
        `--memory-swap=${this.memoryMb}m`,
        '--cpus=2',
        '--pids-limit=512',
        '--log-driver=none',
        `--env=HOME=${HOME}`,
        '--env=CI=true',
        '--env=NO_COLOR=1',
        '--entrypoint=sleep',
        image,
        // The container ends by itself if a crashed worker cannot remove it.
        String(Math.ceil((5 * this.timeoutMs) / 1000)),
      ],
      { timeoutMs: START_TIMEOUT_MS },
    );
    if (exitCode !== 0) {
      new Logger(DockerSandboxFactory.name).error(
        `Could not start a sandbox: ${output.trim().slice(-1_000)}`,
      );
      throw new SandboxError(
        'The sandbox could not be started; check that Docker runs on the worker',
      );
    }
    const sandbox = new DockerSandbox(name, this.timeoutMs);
    try {
      await sandbox.manage(['mkdir', PROJECT, HOME]);
    } catch (error) {
      await sandbox.close();
      throw error;
    }
    return sandbox;
  }
}

export class DockerSandbox {
  constructor(
    private readonly name: string,
    private readonly timeoutMs: number,
  ) {}

  /** Copies files into the project. Paths are relative to the root. */
  async copyIn(root: string, paths: string[]): Promise<void> {
    // "./" keeps a name like "--option" from being read as one.
    const list = paths.map((path) => `./${path}\0`).join('');
    const tar = spawn(
      'tar',
      ['--create', '--file=-', `--directory=${root}`, '--null', '-T', '-'],
      { env: passedEnv(), stdio: ['pipe', 'pipe', 'ignore'] },
    );
    const finished = new Promise<boolean>((resolve) => {
      tar.on('error', () => resolve(false));
      tar.on('close', (code) => resolve(code === 0));
    });
    tar.stdin.on('error', () => {});
    tar.stdin.end(list);
    await this.manage(
      ['tar', '--extract', '--no-same-owner', `--directory=${PROJECT}`],
      tar.stdout,
    );
    if (!(await finished)) {
      throw new SandboxError('The project could not be copied to the sandbox');
    }
  }

  /** Replaces the content of a file of the project. */
  async writeFile(path: string, content: string): Promise<void> {
    await this.manage(
      ['sh', '-c', 'cat > "$1"', 'sh', `${PROJECT}/${path}`],
      content,
    );
  }

  /** Takes the network away for good. Call it before running untrusted code. */
  async goOffline(): Promise<void> {
    const { exitCode } = await docker([
      'network',
      'disconnect',
      '--force',
      NETWORK,
      this.name,
    ]);
    const { output } = await docker([
      'inspect',
      '--format={{len .NetworkSettings.Networks}}',
      this.name,
    ]);
    if (exitCode !== 0 || output.trim() !== '0') {
      throw new SandboxError('The sandbox could not be taken offline');
    }
  }

  /**
   * Runs a command, without a shell, and then ends everything it started.
   *
   * @param directory relative to the project; null is an empty directory outside
   */
  async run(
    command: string[],
    directory: string | null,
    env: Record<string, string> = {},
  ): Promise<CommandResult> {
    const startedAt = Date.now();
    const { exitCode, output } = await docker(
      [
        'exec',
        `--workdir=${directory === null ? HOME : `${PROJECT}/${directory}`}`,
        ...Object.entries(env).map(([key, value]) => `--env=${key}=${value}`),
        this.name,
        'timeout',
        '--signal=KILL',
        String(this.timeoutMs / 1000),
        ...command,
      ],
      // Only if the limit inside the container fails.
      { timeoutMs: this.timeoutMs + 15_000 },
    );
    const durationMs = Date.now() - startedAt;
    // Spares only the container's first process. Also shows that it still runs.
    await this.manage(['sh', '-c', 'kill -9 -1; true']);
    return {
      exitCode,
      timedOut: durationMs >= this.timeoutMs,
      durationMs,
      output,
    };
  }

  async close(): Promise<void> {
    await docker(['rm', '--force', this.name]);
  }

  /** Runs a command of ours, which must succeed. */
  async manage(command: string[], input?: string | Readable): Promise<void> {
    const { exitCode, output } = await docker(
      ['exec', ...(input ? ['--interactive'] : []), this.name, ...command],
      { input },
    );
    if (exitCode === 0) return;
    new Logger(DockerSandbox.name).error(
      `${command[0]} failed in ${this.name}: ${output.trim().slice(-1_000)}`,
    );
    throw new SandboxError(
      'The sandbox stopped working; the project may need more memory or space',
    );
  }
}

function passedEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of PASSED_ENV) {
    if (process.env[name]) env[name] = process.env[name];
  }
  return env;
}

/** Runs the Docker client. No shell is involved. */
function docker(
  args: string[],
  {
    input,
    timeoutMs = MANAGEMENT_TIMEOUT_MS,
  }: { input?: string | Readable; timeoutMs?: number } = {},
): Promise<{ exitCode: number; output: string }> {
  return new Promise((resolve) => {
    const child = spawn('docker', args, {
      env: passedEnv(),
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
    let output = '';
    const collect = (chunk: string) => {
      output = (output + chunk).slice(-MAX_OUTPUT_CHARS);
    };
    child.stdout!.setEncoding('utf8').on('data', collect);
    child.stderr!.setEncoding('utf8').on('data', collect);
    if (child.stdin) {
      // The command may end before it has read everything.
      child.stdin.on('error', () => {});
      if (typeof input === 'string') child.stdin.end(input);
      else input?.pipe(child.stdin);
    }
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ exitCode: 127, output: error.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? 137, output });
    });
  });
}
