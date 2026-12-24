import { Logger } from '@nestjs/common';
import { EnvGitHubCredentials } from './github-credentials.js';
import { GitHubClient } from './github.client.js';

const ref = { owner: 'octo', name: 'demo' };
const SHA = 'abc123'.padEnd(40, '0');
const metadata = {
  id: 3_000_000_000,
  name: 'Demo',
  owner: { login: 'Octo' },
  default_branch: 'main',
  private: false,
  visibility: 'public',
  disabled: false,
};

describe('GitHubClient', () => {
  const fetchMock = vi.fn<typeof fetch>();
  const client = new GitHubClient(new EnvGitHubCredentials());
  const reply = (body: unknown, status = 200, headers = {}) =>
    fetchMock.mockResolvedValue(
      new Response(typeof body === 'string' ? body : JSON.stringify(body), {
        status,
        headers,
      }),
    );

  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('GITHUB_TOKEN', '');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('returns metadata with the canonical name', async () => {
    reply(metadata);
    await expect(client.getRepository(ref)).resolves.toEqual({
      githubId: 3_000_000_000,
      owner: 'Octo',
      name: 'Demo',
      url: 'https://github.com/Octo/Demo',
      defaultBranch: 'main',
      visibility: 'PUBLIC',
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.github.com/repos/octo/demo');
    expect(init?.headers).not.toHaveProperty('Authorization');
  });

  it('detects private repositories and sends a configured token', async () => {
    vi.stubEnv('GITHUB_TOKEN', 'secret');
    reply({ ...metadata, private: true, visibility: undefined });
    await expect(client.getRepository(ref)).resolves.toMatchObject({
      visibility: 'PRIVATE',
    });
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: 'Bearer secret',
    });
  });

  it.each([
    [404, {}, 'NOT_FOUND'],
    [403, { 'x-ratelimit-remaining': '0' }, 'RATE_LIMITED'],
    [429, {}, 'RATE_LIMITED'],
    [403, {}, 'ACCESS_DENIED'],
    [451, {}, 'ACCESS_DENIED'],
    [401, {}, 'UNAVAILABLE'],
    [500, {}, 'UNAVAILABLE'],
  ])('maps status %i %j to %s', async (status, headers, reason) => {
    reply({}, status, headers);
    await expect(client.getRepository(ref)).rejects.toMatchObject({ reason });
  });

  it('handles network failures, odd bodies and disabled repositories', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(client.getRepository(ref)).rejects.toMatchObject({
      reason: 'UNAVAILABLE',
    });
    for (const body of ['<html>', 'null', { ...metadata, name: '../x' }]) {
      reply(body);
      await expect(client.getRepository(ref)).rejects.toMatchObject({
        reason: 'UNAVAILABLE',
      });
    }
    reply({ ...metadata, disabled: true });
    await expect(client.getRepository(ref)).rejects.toMatchObject({
      reason: 'ACCESS_DENIED',
    });
  });

  it('expands an abbreviated SHA', async () => {
    reply(SHA);
    await expect(client.resolveCommitSha(ref, 'abc123')).resolves.toBe(SHA);
  });

  it('refuses a branch whose name looks like a SHA', async () => {
    reply('f'.repeat(40));
    await expect(client.resolveCommitSha(ref, 'abc123')).rejects.toMatchObject({
      reason: 'NOT_FOUND',
    });
  });

  it.each([404, 409, 422])('reports a missing commit (%i)', async (status) => {
    reply({}, status);
    await expect(client.resolveCommitSha(ref, 'abc123')).rejects.toMatchObject({
      reason: 'NOT_FOUND',
    });
  });
});
