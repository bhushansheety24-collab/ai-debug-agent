import { fakeModel } from '../../test/fake-model.js';
import { GitHubError, type GitHubClient } from '../github/github.client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { RepositoriesService } from './repositories.service.js';

const URL = 'https://github.com/octo/demo';
const metadata = {
  githubId: 1,
  owner: 'octo',
  name: 'demo',
  url: URL,
  defaultBranch: 'main',
  visibility: 'PUBLIC',
};

function setup() {
  const Repository = fakeModel();
  const DebugJob = fakeModel();
  const github = { getRepository: vi.fn().mockResolvedValue(metadata) };
  const service = new RepositoriesService(
    {
      db: { orm: { public: { Repository, DebugJob } } },
    } as never as PrismaService,
    github as never as GitHubClient,
  );
  return { Repository, DebugJob, github, service };
}

describe('RepositoriesService', () => {
  it('stores the metadata of a public repository', async () => {
    const { service, Repository } = setup();
    Repository.create.mockResolvedValue({ id: 'r' });
    await expect(service.create(`${URL}.git`)).resolves.toEqual({
      repository: { id: 'r' },
      created: true,
    });
    expect(Repository.create).toHaveBeenCalledWith({
      githubId: 1,
      owner: 'octo',
      name: 'demo',
      repositoryUrl: URL,
      defaultBranch: 'main',
      visibility: 'PUBLIC',
    });
  });

  it('refreshes a repository that is already registered', async () => {
    const { service, Repository } = setup();
    Repository.create.mockRejectedValue({ sqlState: '23505' });
    Repository.updateFirst.mockResolvedValue({ id: 'r' });
    await expect(service.create(URL)).resolves.toEqual({
      repository: { id: 'r' },
      created: false,
    });
    expect(Repository.where).toHaveBeenCalledWith({ githubId: 1 });
  });

  it('rejects other URLs without contacting GitHub', async () => {
    const { service, github } = setup();
    await expect(
      service.create('https://evil.com/octo/demo'),
    ).rejects.toMatchObject({ status: 400 });
    expect(github.getRepository).not.toHaveBeenCalled();
  });

  it('rejects private repositories', async () => {
    const { service, github, Repository } = setup();
    github.getRepository.mockResolvedValue({
      ...metadata,
      visibility: 'PRIVATE',
    });
    await expect(service.create(URL)).rejects.toMatchObject({ status: 422 });
    expect(Repository.create).not.toHaveBeenCalled();
  });

  it.each([
    ['NOT_FOUND', 404],
    ['ACCESS_DENIED', 422],
    ['RATE_LIMITED', 503],
    ['UNAVAILABLE', 502],
  ] as const)('reports %s as %i', async (reason, status) => {
    const { service, github } = setup();
    github.getRepository.mockRejectedValue(new GitHubError(reason, 'why'));
    await expect(service.create(URL)).rejects.toMatchObject({
      status,
      message: 'why',
    });
  });

  it('deletes a repository only when no job is unfinished', async () => {
    const { service, Repository, DebugJob } = setup();
    Repository.first.mockResolvedValue({ id: 'r' });
    DebugJob.first.mockResolvedValue({ id: 'j' });
    await expect(service.remove('r')).rejects.toMatchObject({ status: 409 });
    expect(Repository.deleteAll).not.toHaveBeenCalled();

    DebugJob.first.mockResolvedValue(null);
    await service.remove('r');
    expect(Repository.deleteAll).toHaveBeenCalledOnce();
  });
});
