import { Injectable, Logger } from '@nestjs/common';
import type { DebugJob } from '../debug-jobs/debug-job-status.js';
import { GitHubCredentials } from '../github/github-credentials.js';
import {
  gitHubUrl,
  parseGitHubUrl,
  type GitHubRepositoryRef,
} from '../github/github-url.js';
import { GitHubClient, GitHubError } from '../github/github.client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CheckoutError, PermanentCheckoutError } from './checkout.errors.js';
import { directorySize } from './directory-size.js';
import { GitService } from './git.service.js';
import { RepositoryScanner } from './repository-scanner.js';
import { WorkspaceManager } from './workspace.manager.js';

@Injectable()
export class RepositoryCheckoutService {
  private readonly logger = new Logger(RepositoryCheckoutService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GitHubClient,
    private readonly credentials: GitHubCredentials,
    private readonly git: GitService,
    private readonly workspaces: WorkspaceManager,
    private readonly scanner: RepositoryScanner,
  ) {}

  /**
   * Checks out the job's commit in a new workspace, scans it, and records the
   * results on the job. On failure the workspace is removed.
   */
  async prepare(job: DebugJob): Promise<void> {
    try {
      await this.update(job.id, {
        checkoutStatus: 'IN_PROGRESS',
        checkoutError: null,
        checkedOutSha: null,
        workspaceSizeBytes: null,
        workspaceFileCount: null,
        repositoryScan: null,
      });
      const directory = await this.checkOut(job);
      const scan = await this.scanner.scan(directory);
      await this.update(job.id, { repositoryScan: { ...scan } });
      this.logger.log(
        `Job ${job.id} scanned ${scan.filesScanned} files: ${scan.languages.map((l) => l.name).join(', ') || 'no known languages'}`,
      );
    } catch (error) {
      await this.recordFailure(job.id, error);
      throw error;
    }
  }

  private async checkOut(job: DebugJob): Promise<string> {
    const repository = await this.prisma.db.orm.public.Repository.where({
      id: job.repositoryId,
    }).first();
    if (!repository) {
      throw new PermanentCheckoutError('The repository was deleted');
    }
    // Checked again: rows may predate the validation in the API.
    const ref = parseGitHubUrl(repository.repositoryUrl);
    if (!ref) {
      throw new PermanentCheckoutError(
        'The repository URL is not a GitHub repository URL',
      );
    }
    if (!job.commitSha) {
      throw new PermanentCheckoutError('The job has no commit SHA');
    }

    const sha = await this.fullSha(ref, job.commitSha);
    // Public repositories are cloned anonymously, so that a token with wider
    // access cannot be used to read one that has since become private.
    const token =
      (repository.visibility ?? 'PUBLIC') === 'PUBLIC'
        ? null
        : await this.credentials.getToken(ref);

    const directory = await this.workspaces.create(job.id);
    const result = await this.git.checkoutCommit({
      url: `${gitHubUrl(ref)}.git`,
      sha,
      directory,
      token,
    });
    await this.update(job.id, {
      checkoutStatus: 'CHECKED_OUT',
      checkedOutSha: result.sha,
      workspaceFileCount: result.fileCount,
      workspaceSizeBytes: await directorySize(directory),
    });
    this.logger.log(
      `Job ${job.id} checked out ${ref.owner}/${ref.name} at ${result.sha}`,
    );
    return directory;
  }

  private async fullSha(
    ref: GitHubRepositoryRef,
    commitSha: string,
  ): Promise<string> {
    if (commitSha.length === 40) return commitSha;
    try {
      return await this.github.resolveCommitSha(ref, commitSha);
    } catch (error) {
      if (!(error instanceof GitHubError)) throw error;
      const temporary =
        error.reason === 'UNAVAILABLE' || error.reason === 'RATE_LIMITED';
      throw temporary
        ? new CheckoutError(error.message)
        : new PermanentCheckoutError(error.message);
    }
  }

  /** Never throws, so that the original error reaches BullMQ. */
  private async recordFailure(id: string, error: unknown): Promise<void> {
    const known =
      error instanceof CheckoutError || error instanceof PermanentCheckoutError;
    try {
      await this.update(id, {
        checkoutStatus: 'FAILED',
        checkoutError: known
          ? error.message
          : 'Unexpected error; see the worker log',
      });
      await this.workspaces.remove(id);
    } catch (updateError) {
      this.logger.error(`Job ${id}: could not clean up`, updateError);
    }
  }

  private async update(
    id: string,
    data: Partial<Omit<DebugJob, 'id'>>,
  ): Promise<void> {
    await this.prisma.db.orm.public.DebugJob.where({ id }).updateFirst(data);
  }
}
