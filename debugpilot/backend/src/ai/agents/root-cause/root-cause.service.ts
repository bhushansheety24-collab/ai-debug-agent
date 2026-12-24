import { ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import {
  AnalysisRequests,
  toAnalysisResponse,
  type AnalysisResponse,
} from '../shared/analysis-requests.js';
import { AnalysisStore } from '../shared/analysis-store.js';
import { RootCauseQueue } from './root-cause.queue.js';
import type { RootCauseAnalysis } from './root-cause.schema.js';

export type RootCauseResponse = AnalysisResponse<RootCauseAnalysis>;

/** The API's side of the Root Cause agent. The analysis runs in the worker. */
@Injectable()
export class RootCauseService {
  private readonly requests: AnalysisRequests;

  constructor(prisma: PrismaService, queue: RootCauseQueue) {
    this.requests = new AnalysisRequests(
      new AnalysisStore(prisma, 'rootCauseAnalysis'),
      queue,
    );
  }

  /** Enqueues an analysis, unless one is already waiting or running. */
  async request(debugJobId: string): Promise<RootCauseResponse> {
    const state = await this.requests.request(debugJobId, (job) => {
      const missing = [
        job.errorAnalysisStatus !== 'COMPLETED' && 'error analysis',
        job.codeAnalysisStatus !== 'COMPLETED' && 'code analysis',
      ].filter(Boolean);
      if (missing.length > 0) {
        throw new ConflictException(
          `Complete these first: ${missing.join(', ')}`,
        );
      }
      if (!job.workspacePath) {
        throw new ConflictException(
          'The workspace of this job has expired; submit the job again',
        );
      }
    });
    return toAnalysisResponse(debugJobId, state);
  }

  async find(debugJobId: string): Promise<RootCauseResponse> {
    return toAnalysisResponse(debugJobId, await this.requests.find(debugJobId));
  }
}
