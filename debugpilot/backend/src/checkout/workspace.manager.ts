import { lstat, mkdir, readdir, realpath, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import { intFromEnv } from '../common/env.js';
import { FINISHED_STATUSES } from '../debug-jobs/debug-job-status.js';
import { PrismaService } from '../prisma/prisma.service.js';

const HOUR_MS = 60 * 60 * 1000;

/**
 * Owns the directories below WORKSPACE_ROOT. Each is named after its job, and
 * paths are always built from the job ID, never read back from the database.
 */
@Injectable()
export class WorkspaceManager
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(WorkspaceManager.name);
  private readonly root = resolve(
    process.env['WORKSPACE_ROOT'] || join(homedir(), '.debugpilot/workspaces'),
  );
  private readonly ttlMs = intFromEnv('WORKSPACE_TTL_HOURS', 24, 0) * HOUR_MS;
  private timer?: NodeJS.Timeout;

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap(): void {
    const sweep = () =>
      void this.removeExpired().catch((error: unknown) =>
        this.logger.error('Workspace cleanup failed', error),
      );
    sweep();
    this.timer = setInterval(sweep, HOUR_MS);
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  /** Creates an empty directory for a job, replacing a failed attempt's. */
  async create(debugJobId: string): Promise<string> {
    const path = await this.pathFor(debugJobId);
    await rm(path, { recursive: true, force: true });
    // Not recursive: fails rather than reuse a directory made meanwhile.
    await mkdir(path, { mode: 0o700 });
    await this.recordPath(debugJobId, path);
    return path;
  }

  /** Returns the path of a job's workspace, or null if it is not on disk. */
  async locate(debugJobId: string): Promise<string | null> {
    const path = await this.pathFor(debugJobId);
    const stats = await lstat(path).catch(() => null);
    return stats?.isDirectory() ? path : null;
  }

  async remove(debugJobId: string): Promise<void> {
    // `rm` deletes symlinks themselves, never what they point to.
    await rm(await this.pathFor(debugJobId), { recursive: true, force: true });
    await this.recordPath(debugJobId, null);
  }

  /**
   * Removes workspaces of deleted jobs, and of jobs that finished longer ago
   * than the retention time. Anything not named like a job is left alone.
   */
  async removeExpired(): Promise<void> {
    const names = await readdir(await this.realRoot());
    for (const id of names.filter((name) => isUUID(name))) {
      const job = await this.prisma.db.orm.public.DebugJob.where({ id })
        .select('status', 'updatedAt')
        .first();
      const expired =
        !job ||
        ((FINISHED_STATUSES as readonly string[]).includes(job.status) &&
          job.updatedAt.getTime() <= Date.now() - this.ttlMs);
      if (!expired) continue;
      await this.remove(id);
      this.logger.log(`Removed workspace of job ${id}`);
    }
  }

  private async pathFor(debugJobId: string): Promise<string> {
    // A UUID cannot contain a separator or "..", so it cannot leave the root.
    if (!isUUID(debugJobId)) throw new Error('Invalid job ID for a workspace');
    return join(await this.realRoot(), debugJobId.toLowerCase());
  }

  private async realRoot(): Promise<string> {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    return realpath(this.root);
  }

  private async recordPath(id: string, path: string | null): Promise<void> {
    await this.prisma.db.orm.public.DebugJob.where({ id }).updateFirst({
      workspacePath: path,
    });
  }
}
