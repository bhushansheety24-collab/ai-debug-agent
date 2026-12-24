import { ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { RootCauseAnalysis } from '../root-cause/root-cause.schema.js';
import {
  AnalysisRequests,
  toAnalysisResponse,
  type AnalysisResponse,
} from '../shared/analysis-requests.js';
import { AnalysisStore } from '../shared/analysis-store.js';
import { FixQueue } from './fix.queue.js';
import type { FixProposal } from './fix.schema.js';

export type FixResponse = AnalysisResponse<FixProposal>;

/** The API's side of the Fix agent, which runs in the worker. */
@Injectable()
export class FixService {
  private readonly requests: AnalysisRequests;

  constructor(prisma: PrismaService, queue: FixQueue) {
    this.requests = new AnalysisRequests(
      new AnalysisStore(prisma, 'fixProposal'),
      queue,
    );
  }

  /** Enqueues a proposal, unless one is already waiting or being made. */
  async request(debugJobId: string): Promise<FixResponse> {
    const state = await this.requests.request(debugJobId, (job) => {
      if (job.rootCauseAnalysisStatus !== 'COMPLETED') {
        throw new ConflictException('Complete the root cause analysis first');
      }
      const diagnosis =
        job.rootCauseAnalysis as unknown as RootCauseAnalysis | null;
      if (!diagnosis?.rootCause) {
        throw new ConflictException(
          'The root cause is unknown, so there is nothing to fix',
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

  async find(debugJobId: string): Promise<FixResponse> {
    return toAnalysisResponse(debugJobId, await this.requests.find(debugJobId));
  }
}
