import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { PaginationDto } from '../common/pagination.dto.js';
import { FINISHED_STATUSES } from '../debug-jobs/debug-job-status.js';
import { parseGitHubUrl } from '../github/github-url.js';
import {
  GitHubClient,
  GitHubError,
  type GitHubErrorReason,
} from '../github/github.client.js';
import type { DatabaseClient } from '../prisma/db.js';
import { isUniqueViolation } from '../prisma/is-unique-violation.js';
import { PrismaService } from '../prisma/prisma.service.js';

type RepositoryModel = DatabaseClient['orm']['public']['Repository'];
export type Repository = NonNullable<
  Awaited<ReturnType<RepositoryModel['first']>>
>;

const HTTP_STATUS: Record<GitHubErrorReason, HttpStatus> = {
  NOT_FOUND: HttpStatus.NOT_FOUND,
  ACCESS_DENIED: HttpStatus.UNPROCESSABLE_ENTITY,
  RATE_LIMITED: HttpStatus.SERVICE_UNAVAILABLE,
  UNAVAILABLE: HttpStatus.BAD_GATEWAY,
};

@Injectable()
export class RepositoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GitHubClient,
  ) {}

  /**
   * Registers a public GitHub repository. If it is already registered, its
   * metadata is refreshed instead and `created` is false.
   */
  async create(
    repositoryUrl: string,
  ): Promise<{ repository: Repository; created: boolean }> {
    const ref = parseGitHubUrl(repositoryUrl);
    if (!ref) {
      throw new BadRequestException(
        'repositoryUrl must look like https://github.com/owner/repository',
      );
    }

    const metadata = await this.github
      .getRepository(ref)
      .catch((error: unknown) => {
        if (!(error instanceof GitHubError)) throw error;
        throw new HttpException(error.message, HTTP_STATUS[error.reason]);
      });
    if (metadata.visibility !== 'PUBLIC') {
      throw new UnprocessableEntityException(
        'Only public repositories are supported',
      );
    }

    const { githubId, url, ...rest } = metadata;
    const data = { ...rest, repositoryUrl: url };
    const { Repository } = this.prisma.db.orm.public;
    try {
      const repository = await Repository.create({ ...data, githubId });
      return { repository, created: true };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const repository = await Repository.where({ githubId }).updateFirst(data);
      if (!repository) {
        throw new ConflictException(
          'The repository was deleted while this request was processed; retry',
        );
      }
      return { repository, created: false };
    }
  }

  async findAll({ limit, offset }: PaginationDto): Promise<Repository[]> {
    // IDs are UUIDv7, so ordering by ID is ordering by creation time.
    return this.prisma.db.orm.public.Repository.orderBy((r) => r.id.desc())
      .offset(offset)
      .limit(limit)
      .all();
  }

  async findOne(id: string): Promise<Repository> {
    const repository = await this.prisma.db.orm.public.Repository.where({
      id,
    }).first();
    if (!repository) throw new NotFoundException(`Repository ${id} not found`);
    return repository;
  }

  /** Also deletes the repository's jobs. The worker removes their workspaces. */
  async remove(id: string): Promise<void> {
    await this.findOne(id);
    const { Repository, DebugJob } = this.prisma.db.orm.public;
    const unfinished = await DebugJob.where({ repositoryId: id })
      .where((j) => j.status.notIn([...FINISHED_STATUSES]))
      .first();
    if (unfinished) {
      throw new ConflictException(
        'The repository has unfinished jobs; wait for them or cancel them first',
      );
    }
    await Repository.where({ id }).deleteAll();
  }
}
