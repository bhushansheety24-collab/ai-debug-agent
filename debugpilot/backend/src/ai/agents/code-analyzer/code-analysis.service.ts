import { ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { AnalysisRequests } from '../shared/analysis-requests.js';
import {
  AnalysisStore,
  type AnalysisState,
  type AnalysisStatus,
} from '../shared/analysis-store.js';
import { CodeAnalysisQueue } from './code-analysis.queue.js';
import type { CodeAnalysis } from './code-analysis.schema.js';

export interface CodeAnalysisResponse {
  debugJobId: string;
  analysisStatus: AnalysisStatus;
  /** Why the analysis failed. */
  error: string | null;
  summary: string | null;
  relevantFiles: string[];
  findings: CodeAnalysis['findings'];
}

/** The API's side of the Code Analyzer. The analysis runs in the worker. */
@Injectable()
export class CodeAnalysisService {
  private readonly requests: AnalysisRequests;

  constructor(prisma: PrismaService, queue: CodeAnalysisQueue) {
    this.requests = new AnalysisRequests(
      new AnalysisStore(prisma, 'codeAnalysis'),
      queue,
    );
  }

  /** Enqueues an analysis, unless one is already waiting or running. */
  async request(debugJobId: string): Promise<CodeAnalysisResponse> {
    const state = await this.requests.request(debugJobId, (job) => {
      if (job.checkoutStatus !== 'CHECKED_OUT' || !job.workspacePath) {
        throw new ConflictException(
          'The job has no checked-out workspace; wait for its checkout, or submit it again if that failed or has expired',
        );
      }
    });
    return toResponse(debugJobId, state);
  }

  async find(debugJobId: string): Promise<CodeAnalysisResponse> {
    return toResponse(debugJobId, await this.requests.find(debugJobId));
  }
}

function toResponse(
  debugJobId: string,
  { status, error, result }: AnalysisState,
): CodeAnalysisResponse {
  const analysis = result as CodeAnalysis | null;
  return {
    debugJobId,
    analysisStatus: status,
    error,
    summary: analysis?.summary ?? null,
    relevantFiles: analysis?.relevantFiles ?? [],
    findings: analysis?.findings ?? [],
  };
}
