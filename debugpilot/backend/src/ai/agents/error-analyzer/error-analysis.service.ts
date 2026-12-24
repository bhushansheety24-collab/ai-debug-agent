import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import {
  AnalysisRequests,
  toAnalysisResponse,
  type AnalysisResponse,
} from '../shared/analysis-requests.js';
import { AnalysisStore } from '../shared/analysis-store.js';
import { ErrorAnalysisQueue } from './error-analysis.queue.js';
import type { ErrorAnalysis } from './error-analysis.schema.js';

export type ErrorAnalysisResponse = AnalysisResponse<ErrorAnalysis>;

/** The API's side of the Error Analyzer. The analysis runs in the worker. */
@Injectable()
export class ErrorAnalysisService {
  private readonly requests: AnalysisRequests;

  constructor(prisma: PrismaService, queue: ErrorAnalysisQueue) {
    this.requests = new AnalysisRequests(
      new AnalysisStore(prisma, 'errorAnalysis'),
      queue,
    );
  }

  /** Enqueues an analysis, unless one is already waiting or running. */
  async request(debugJobId: string): Promise<ErrorAnalysisResponse> {
    return toAnalysisResponse(
      debugJobId,
      await this.requests.request(debugJobId),
    );
  }

  async find(debugJobId: string): Promise<ErrorAnalysisResponse> {
    return toAnalysisResponse(debugJobId, await this.requests.find(debugJobId));
  }
}
