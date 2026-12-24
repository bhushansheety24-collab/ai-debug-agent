import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { intFromEnv } from '../common/env.js';
import { CheckoutError, PermanentCheckoutError } from './checkout.errors.js';
import { directorySize } from './directory-size.js';

const SIZE_CHECK_INTERVAL_MS = 500;
const MAX_OUTPUT_CHARS = 64 * 1024;

// Overrides that stop repository content from running programs or writing
// outside the workspace. Symlinks are checked out as small text files.
const SAFE_CONFIG = [
  'core.hooksPath=/dev/null',
  'core.attributesFile=/dev/null',
  'core.fsmonitor=false',
  'core.symlinks=false',
  'credential.helper=',
  'gc.auto=0',
  'maintenance.auto=false',
  'submodule.recurse=false',
].flatMap((setting) => ['-c', setting]);

// Everything else, including DATABASE_URL and GITHUB_TOKEN, is withheld.
const PASSED_ENV = [
  'PATH',
  'HTTPS_PROXY',
  'https_proxy',
  'NO_PROXY',
  'no_proxy',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'GIT_SSL_CAINFO',
];

class GitError extends Error {
  constructor(
    readonly command: string,
    readonly stderr: string,
  ) {
    super(`git ${command} failed: ${stderr || 'no output'}`);
  }
}

interface RunOptions {
  token?: string | null;
  signal?: AbortSignal;
  /** Receives output as it arrives, instead of having it collected. */
  onStdout?: (chunk: string) => void;
}

export interface CheckoutRequest {
  url: string;
  /** Full 40-character commit SHA. */
  sha: string;
  /** Existing, empty directory. */
  directory: string;
  token?: string | null;
}

@Injectable()
export class GitService {
  private readonly logger = new Logger(GitService.name);
  private readonly timeoutMs = intFromEnv('GIT_TIMEOUT_SECONDS', 120) * 1000;
  private readonly maxMegabytes = intFromEnv('MAX_REPOSITORY_MB', 500);
  private readonly maxBytes = this.maxMegabytes * 1024 * 1024;
  private readonly maxFiles = intFromEnv('MAX_REPOSITORY_FILES', 50_000);

  /** Overridden only by tests, which clone from the local disk. */
  protected readonly allowedProtocol: string = 'https';

  /**
   * Downloads exactly one commit, checks its size before unpacking it, checks
   * it out and verifies the result.
   */
  async checkoutCommit(
    request: CheckoutRequest,
  ): Promise<{ sha: string; fileCount: number }> {
    const { sha, directory } = request;
    if (!/^[0-9a-f]{40}$/.test(sha)) {
      throw new PermanentCheckoutError('A full commit SHA is required');
    }
    await this.run(directory, ['init', '--quiet', '--template=']);
    await this.fetch(request);

    // Annotated tags and trees have SHAs too. A tag would be resolved to the
    // commit it points at, which is not the object that was asked for.
    const type = await this.run(directory, ['cat-file', '-t', sha]);
    if (type.trim() !== 'commit') {
      throw new PermanentCheckoutError(`${sha} is not a commit`);
    }

    const fileCount = await this.checkTreeLimits(directory, sha);
    await this.run(directory, ['checkout', '--quiet', '--detach', sha]);
    return { sha: await this.verifiedHead(directory, sha), fileCount };
  }

  private async verifiedHead(directory: string, sha: string): Promise<string> {
    const head = (await this.run(directory, ['rev-parse', 'HEAD'])).trim();
    if (head !== sha) {
      throw new PermanentCheckoutError(
        `Checked out ${head} instead of the requested ${sha}`,
      );
    }
    return head;
  }

  private async fetch(request: CheckoutRequest): Promise<void> {
    const { url, sha, directory, token } = request;
    const tooLarge = new AbortController();
    const timer = setInterval(() => {
      directorySize(directory).then(
        (size) => size > this.maxBytes && tooLarge.abort(),
        (error) => this.logger.warn(`Could not measure ${directory}: ${error}`),
      );
    }, SIZE_CHECK_INTERVAL_MS);

    try {
      await this.run(
        directory,
        ['fetch', '--quiet', '--depth=1', '--no-tags', '--', url, sha],
        { token, signal: tooLarge.signal },
      );
    } catch (error) {
      if (tooLarge.signal.aborted) throw this.tooLarge();
      if (error instanceof GitError) {
        if (/not our ref|unadvertised object/.test(error.stderr)) {
          throw new PermanentCheckoutError(
            `Commit ${sha} does not exist in the repository`,
          );
        }
        if (
          /could not read Username|Repository not found|Authentication failed/.test(
            error.stderr,
          )
        ) {
          throw new PermanentCheckoutError(
            'The repository no longer exists or is private',
          );
        }
        this.logger.warn(error.message);
        throw new CheckoutError('The repository could not be downloaded');
      }
      throw error;
    } finally {
      clearInterval(timer);
    }
    // A fast download can finish between two size checks.
    if ((await directorySize(directory)) > this.maxBytes) throw this.tooLarge();
  }

  /**
   * Compressed data can unpack to far more than was downloaded, so the limits
   * are checked against the commit's file list before anything is written.
   */
  private async checkTreeLimits(
    directory: string,
    sha: string,
  ): Promise<number> {
    const exceeded = new AbortController();
    let files = 0;
    let bytes = 0;
    let rest = '';
    try {
      await this.run(
        directory,
        ['ls-tree', '-r', '-z', '--format=%(objectsize)', sha],
        {
          signal: exceeded.signal,
          onStdout: (chunk) => {
            const sizes = (rest + chunk).split('\0');
            rest = sizes.pop() ?? '';
            files += sizes.length;
            // Submodules have the size "-". They are not downloaded.
            for (const size of sizes) bytes += Number(size) || 0;
            if (files > this.maxFiles || bytes > this.maxBytes) {
              exceeded.abort();
            }
          },
        },
      );
    } catch (error) {
      if (!exceeded.signal.aborted) throw error;
    }
    if (files > this.maxFiles) {
      throw new PermanentCheckoutError(
        `The repository has more than ${this.maxFiles} files`,
      );
    }
    if (bytes > this.maxBytes) throw this.tooLarge();
    return files;
  }

  private tooLarge(): PermanentCheckoutError {
    return new PermanentCheckoutError(
      `The repository is larger than ${this.maxMegabytes} MB`,
    );
  }

  private run(
    directory: string,
    args: string[],
    { token, signal, onStdout }: RunOptions = {},
  ): Promise<string> {
    const command = args[0] ?? '';
    const env: NodeJS.ProcessEnv = {
      LC_ALL: 'C',
      GIT_ALLOW_PROTOCOL: this.allowedProtocol,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_LFS_SKIP_SMUDGE: '1',
      GIT_NO_REPLACE_OBJECTS: '1',
      GIT_TERMINAL_PROMPT: '0',
    };
    for (const name of PASSED_ENV) {
      if (process.env[name]) env[name] = process.env[name];
    }
    const secrets: string[] = [];
    if (token) {
      // Through the environment, because arguments are visible to every user of
      // the machine. Limited to github.com, so redirects do not receive it.
      const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
      env['GIT_CONFIG_COUNT'] = '1';
      env['GIT_CONFIG_KEY_0'] = 'http.https://github.com/.extraHeader';
      env['GIT_CONFIG_VALUE_0'] = `Authorization: Basic ${basic}`;
      secrets.push(token, basic);
    }

    return new Promise((resolve, reject) => {
      // No shell is involved. `detached` puts Git and its helper processes in
      // one group, so that all of them can be killed.
      const child = spawn(
        'git',
        [
          ...SAFE_CONFIG,
          `--git-dir=${join(directory, '.git')}`,
          `--work-tree=${directory}`,
          ...args,
        ],
        {
          cwd: directory,
          env,
          detached: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      let stdout = '';
      let stderr = '';
      let timedOut = false;

      const kill = () => {
        try {
          if (child.pid) process.kill(-child.pid, 'SIGKILL');
        } catch {
          // Already gone.
        }
      };
      const timer = setTimeout(() => {
        timedOut = true;
        kill();
      }, this.timeoutMs);
      signal?.addEventListener('abort', kill, { once: true });

      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        if (onStdout) onStdout(chunk);
        else stdout = (stdout + chunk).slice(0, MAX_OUTPUT_CHARS);
      });
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
        stderr = (stderr + chunk).slice(-MAX_OUTPUT_CHARS);
      });
      const settle = (finish: () => void) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', kill);
        finish();
      };
      child.on('error', (error) => {
        this.logger.error(`Could not start git: ${error.message}`);
        settle(() => reject(new CheckoutError('Git could not be started')));
      });
      child.on('close', (code) =>
        settle(() => {
          if (code === 0) return resolve(stdout);
          if (timedOut) {
            return reject(
              new CheckoutError(
                `git ${command} took longer than ${this.timeoutMs / 1000} seconds`,
              ),
            );
          }
          reject(new GitError(command, cleanOutput(stderr, secrets)));
        }),
      );
    });
  }
}

/** Removes secrets and control characters from text a remote may influence. */
function cleanOutput(text: string, secrets: string[]): string {
  for (const secret of secrets) text = text.replaceAll(secret, '***');
  return text
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .trim()
    .slice(-500);
}
