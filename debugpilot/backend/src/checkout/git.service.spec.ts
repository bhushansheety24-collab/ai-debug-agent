import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { Logger } from '@nestjs/common';
import {
  createGitRepository,
  LocalGitService,
} from '../../test/git-fixture.js';
import { CheckoutError, PermanentCheckoutError } from './checkout.errors.js';
import { GitService } from './git.service.js';

const URL = 'https://github.com/octo/demo.git';

// Runs the real Git against a repository on the local disk.
describe('GitService', () => {
  const temp = mkdtempSync(join(tmpdir(), 'debugpilot-git-'));
  const marker = join(temp, 'executed');
  const repo = createGitRepository(join(temp, 'source'));
  let first: string;
  let second: string;
  let count = 0;

  const newDirectory = () => {
    const directory = join(temp, `workspace-${count++}`);
    mkdirSync(directory);
    return directory;
  };
  /** Puts a stand-in for Git first in the PATH. */
  const fakeGit = (script: string) => {
    const bin = join(temp, `bin-${count++}`);
    mkdirSync(bin);
    writeFileSync(join(bin, 'git'), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    vi.stubEnv('PATH', `${bin}${delimiter}${process.env['PATH']}`);
  };

  beforeAll(() => {
    Logger.overrideLogger(false);
    LocalGitService.source = join(temp, 'source');
    first = repo.commit({ 'a.txt': 'first' });
    repo.link('link', '/etc/passwd');
    second = repo.commit({
      'a.txt': 'second',
      '.gitattributes': '* filter=evil',
      '.gitmodules': `[submodule "x"]\n\tpath = x\n\turl = ${URL}\n`,
      '.githooks/post-checkout': `#!/bin/sh\ntouch ${marker}\n`,
      'package.json': `{"scripts":{"postinstall":"touch ${marker}"}}`,
    });
  });
  afterEach(() => vi.unstubAllEnvs());
  afterAll(() => rmSync(temp, { recursive: true, force: true }));

  it('checks out exactly the requested commit, not the newest', async () => {
    const directory = newDirectory();
    await expect(
      new LocalGitService().checkoutCommit({ url: URL, sha: first, directory }),
    ).resolves.toEqual({ sha: first, fileCount: 1 });
    expect(readFileSync(join(directory, 'a.txt'), 'utf8')).toBe('first');
  });

  it('neutralises symlinks and runs nothing from the repository', async () => {
    const directory = newDirectory();
    await new LocalGitService().checkoutCommit({
      url: URL,
      sha: second,
      directory,
    });
    expect(lstatSync(join(directory, 'link')).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(directory, 'link'), 'utf8')).toBe('/etc/passwd');
    expect(existsSync(marker)).toBe(false);
  });

  it('fails for good when the commit does not exist', async () => {
    const directory = newDirectory();
    const result = new LocalGitService().checkoutCommit({
      url: URL,
      sha: 'd'.repeat(40),
      directory,
    });
    await expect(result).rejects.toThrow(PermanentCheckoutError);
    await expect(result).rejects.toThrow('does not exist');
    expect(existsSync(join(directory, 'a.txt'))).toBe(false);
  });

  it('refuses abbreviated SHAs, options and tag objects', async () => {
    const git = new LocalGitService();
    for (const sha of ['main', first.slice(0, 7), '--upload-pack=id']) {
      await expect(
        git.checkoutCommit({ url: URL, sha, directory: newDirectory() }),
      ).rejects.toThrow('A full commit SHA is required');
    }
    repo.git('tag', '--annotate', 'v1', '--message', 'v1', first);
    await expect(
      git.checkoutCommit({
        url: URL,
        sha: repo.git('rev-parse', 'v1'),
        directory: newDirectory(),
      }),
    ).rejects.toThrow('is not a commit');
  });

  it('enforces the limits before writing any file', async () => {
    const big = repo.commit({ 'zeros.bin': '0'.repeat(2 * 1024 * 1024) });
    vi.stubEnv('MAX_REPOSITORY_MB', '1');
    let directory = newDirectory();
    await expect(
      new LocalGitService().checkoutCommit({ url: URL, sha: big, directory }),
    ).rejects.toThrow('larger than 1 MB');
    expect(existsSync(join(directory, 'zeros.bin'))).toBe(false);

    vi.stubEnv('MAX_REPOSITORY_FILES', '2');
    directory = newDirectory();
    await expect(
      new LocalGitService().checkoutCommit({
        url: URL,
        sha: second,
        directory,
      }),
    ).rejects.toThrow('more than 2 files');
    expect(existsSync(join(directory, 'a.txt'))).toBe(false);
  });

  it('only allows HTTPS remotes', async () => {
    await expect(
      new GitService().checkoutCommit({
        url: `file://${LocalGitService.source}`,
        sha: first,
        directory: newDirectory(),
      }),
    ).rejects.toThrow('could not be downloaded');
  });

  it('stops a download that grows too large', async () => {
    fakeGit(
      `case "$*" in *" fetch "*) head -c 2097152 /dev/zero > pack; sleep 30;; esac`,
    );
    vi.stubEnv('MAX_REPOSITORY_MB', '1');
    await expect(
      new GitService().checkoutCommit({
        url: URL,
        sha: first,
        directory: newDirectory(),
      }),
    ).rejects.toThrow('larger than 1 MB');
  });

  it('kills Git and its children after the timeout', async () => {
    const survivor = join(temp, 'survivor');
    fakeGit(`(sleep 2; touch ${survivor}) & wait`);
    vi.stubEnv('GIT_TIMEOUT_SECONDS', '1');
    const result = new GitService().checkoutCommit({
      url: URL,
      sha: first,
      directory: newDirectory(),
    });
    await expect(result).rejects.toThrow(CheckoutError);
    await expect(result).rejects.toThrow('longer than 1 seconds');
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(existsSync(survivor)).toBe(false);
  });

  it('keeps credentials out of arguments, logs and other environments', async () => {
    const seen = join(temp, 'seen');
    fakeGit(
      `case "$*" in *" fetch "*) echo "$*" > ${seen}; env >> ${seen}; echo "bad $GIT_CONFIG_VALUE_0 s3cret" >&2; exit 1;; esac`,
    );
    vi.stubEnv('DATABASE_URL', 'postgresql://hidden');
    const warn = vi.spyOn(Logger.prototype, 'warn');
    await expect(
      new GitService().checkoutCommit({
        url: URL,
        sha: first,
        directory: newDirectory(),
        token: 's3cret',
      }),
    ).rejects.toThrow(/^The repository could not be downloaded$/);

    const basic = Buffer.from('x-access-token:s3cret').toString('base64');
    const [args, ...env] = readFileSync(seen, 'utf8').split('\n');
    expect(args).not.toMatch(basic);
    expect(args).not.toMatch('s3cret');
    expect(env.join('\n')).toMatch(basic);
    expect(env.join('\n')).not.toMatch('hidden');
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toMatch(/bad Authorization: Basic \*\*\* \*\*\*/);
  });
});
