import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { DebugJob } from '../../../debug-jobs/debug-job-status.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { CodeAnalysisQueue } from './code-analysis.queue.js';
import type { CodeAnalysis } from './code-analysis.schema.js';

export interface CodeAnalysisResponse {
  debugJobId: string;
  analysisStatus: DebugJob['codeAnalysisStatus'];
  /** Why the analysis failed. */
  error: string | null;
  summary: string | null;
  relevantFiles: string[];
  findings: CodeAnalysis['findings'];
}

/** The API's side of the Code Analyzer. The analysis runs in the worker. */
@Injectable()
export class CodeAnalysisService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: CodeAnalysisQueue,
  ) {}

  /** Enqueues an analysis, unless one is already waiting or running. */
  async request(debugJobId: string): Promise<CodeAnalysisResponse> {
    let job = await this.findJob(debugJobId);
    if (job.checkoutStatus !== 'CHECKED_OUT' || !job.workspacePath) {
      throw new ConflictException(
        'The job has no checked-out workspace; wait for its checkout, or submit it again if that failed or has expired',
      );
    }
    const previous = {
      codeAnalysisStatus: job.codeAnalysisStatus,
      codeAnalysisError: job.codeAnalysisError,
      codeAnalysis: job.codeAnalysis,
    };
    const isPending =
      job.codeAnalysisStatus === 'QUEUED' ||
      job.codeAnalysisStatus === 'IN_PROGRESS';
    // Stored first, because the worker acts only on QUEUED analyses.
    if (!isPending) {
      job = await this.update(job, {
        codeAnalysisStatus: 'QUEUED',
        codeAnalysisError: null,
        codeAnalysis: null,
      });
    }
    try {
      // Also when pending: brings back an entry lost with Redis data.
      await this.queue.add(job.id);
    } catch (error) {
      if (!isPending) await this.update(job, previous);
      throw error;
    }
    return toResponse(job);
  }

  async find(debugJobId: string): Promise<CodeAnalysisResponse> {
    return toResponse(await this.findJob(debugJobId));
  }

  private async findJob(id: string): Promise<DebugJob> {
    const job = await this.prisma.db.orm.public.DebugJob.where({ id }).first();
    if (!job) throw new NotFoundException(`Debug job ${id} not found`);
    return job;
  }

  private async update(
    { id }: DebugJob,
    data: Partial<Omit<DebugJob, 'id'>>,
  ): Promise<DebugJob> {
    const job = await this.prisma.db.orm.public.DebugJob.where({
      id,
    }).updateFirst(data);
    if (!job) throw new NotFoundException(`Debug job ${id} not found`);
    return job;
  }
}

function toResponse(job: DebugJob): CodeAnalysisResponse {
  // Written only by the agent, after validation.
  const analysis = job.codeAnalysis as unknown as CodeAnalysis | null;
  return {
    debugJobId: job.id,
    analysisStatus: job.codeAnalysisStatus,
    error: job.codeAnalysisError,
    summary: analysis?.summary ?? null,
    relevantFiles: analysis?.relevantFiles ?? [],
    findings: analysis?.findings ?? [],
  };
}
