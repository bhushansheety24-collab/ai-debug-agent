import { ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { FixProposal } from '../fix/fix.schema.js';
import {
  AnalysisRequests,
  toAnalysisResponse,
  type AnalysisResponse,
} from '../shared/analysis-requests.js';
import { AnalysisStore } from '../shared/analysis-store.js';
import { TestRunQueue } from './test-run.queue.js';
import type { TestRun } from './test.agent.js';

export type TestRunResponse = AnalysisResponse<TestRun>;

/** The API's side of the Test agent, which runs in the worker. */
@Injectable()
export class TestRunService {
  private readonly requests: AnalysisRequests;

  constructor(prisma: PrismaService, queue: TestRunQueue) {
    this.requests = new AnalysisRequests(
      new AnalysisStore(prisma, 'testRun'),
      queue,
    );
  }

  /** Enqueues a test run, unless one is already waiting or running. */
  async request(debugJobId: string): Promise<TestRunResponse> {
    const state = await this.requests.request(debugJobId, (job) => {
      if (job.fixProposalStatus !== 'COMPLETED') {
        throw new ConflictException('Complete the fix proposal first');
      }
      const fix = job.fixProposal as unknown as FixProposal | null;
      if (!fix?.edits.length) {
        throw new ConflictException(
          'The fix proposal changes no code, so there is nothing to test',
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

  async find(debugJobId: string): Promise<TestRunResponse> {
    return toAnalysisResponse(debugJobId, await this.requests.find(debugJobId));
  }
}
