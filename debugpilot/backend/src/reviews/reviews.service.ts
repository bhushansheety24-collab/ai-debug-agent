import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { FixProposal } from '../ai/agents/fix/fix.schema.js';
import type { RootCauseAnalysis } from '../ai/agents/root-cause/root-cause.schema.js';
import type { TestRun } from '../ai/agents/test-run/test.agent.js';
import type { PublicUser } from '../auth/auth.service.js';
import type { DebugJob } from '../debug-jobs/debug-job-status.js';
import type { DatabaseClient } from '../prisma/db.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateReviewDto } from './create-review.dto.js';
import { fixIdOf } from './fix-id.js';

type FixReviewModel = DatabaseClient['orm']['public']['FixReview'];
export type FixReview = NonNullable<
  Awaited<ReturnType<FixReviewModel['first']>>
>;

export interface ReviewResponse {
  debugJobId: string;
  /** NOT_READY: the fix cannot be approved yet; `blockers` says why. */
  reviewStatus: 'NOT_READY' | 'PENDING' | 'APPROVED' | 'REJECTED';
  blockers: string[];
  /** Reasons why approving needs `acceptUnproven`. */
  warnings: string[];
  /** Identifies the current fix. Null if there is none. */
  fixId: string | null;
  commitSha: string | null;
  errorMessage: string;
  diagnosis: RootCauseAnalysis | null;
  fix: FixProposal | null;
  /** Null unless the current fix was tested. */
  testRun: TestRun | null;
  /** All decisions about this job's fixes, the latest first. */
  history: FixReview[];
}

const WARNINGS: Record<TestRun['verdict'], string | null> = {
  FIXED: null,
  NO_REGRESSION:
    'The tests also passed without the fix, so they do not show that it works',
  STILL_FAILING: 'The tests fail with the fix as well',
  REGRESSION: 'The tests passed without the fix and fail with it',
};

/**
 * Records what a person decided about a proposed fix. A decision is about one
 * exact fix. It is never changed, but stops counting when the fix changes.
 */
@Injectable()
export class ReviewsService {
  constructor(private readonly prisma: PrismaService) {}

  async find(debugJobId: string): Promise<ReviewResponse> {
    const { DebugJob, FixReview } = this.prisma.db.orm.public;
    const job = await DebugJob.where({ id: debugJobId }).first();
    if (!job) throw new NotFoundException(`Debug job ${debugJobId} not found`);
    const history = await FixReview.where({ debugJobId })
      .orderBy((review) => review.id.desc())
      .all();
    return toResponse(job, history);
  }

  async create(
    debugJobId: string,
    { decision, fixId, comment, acceptUnproven }: CreateReviewDto,
    user: PublicUser,
  ): Promise<ReviewResponse> {
    const review = await this.find(debugJobId);
    if (review.fixId === null) {
      throw new ConflictException('There is no fix to review');
    }
    if (review.fixId !== fixId) {
      throw new ConflictException(
        'The fix has changed since it was reviewed; review it again',
      );
    }
    if (review.reviewStatus === decision) {
      throw new ConflictException(`The fix is already ${decision}`);
    }
    if (decision === 'APPROVED') {
      if (review.blockers.length > 0) {
        throw new ConflictException(review.blockers.join('; '));
      }
      if (review.warnings.length > 0 && !acceptUnproven) {
        throw new ConflictException(
          `${review.warnings.join('; ')}. Set acceptUnproven to approve it anyway`,
        );
      }
    }
    await this.prisma.db.orm.public.FixReview.create({
      debugJobId,
      fixId,
      decision,
      comment: comment?.trim() || null,
      testVerdict: review.testRun?.verdict ?? null,
      userId: user.id,
      reviewer: `${user.name} <${user.email}>`,
    });
    // Read again: if the fix changed meanwhile, the decision does not count.
    return this.find(debugJobId);
  }
}

function toResponse(job: DebugJob, history: FixReview[]): ReviewResponse {
  const fixId = fixIdOf(job);
  // Written only by the agents, after validation.
  const storedRun = job.testRun as unknown as TestRun | null;
  const testRun = fixId && storedRun?.fixId === fixId ? storedRun : null;
  const blockers: string[] = [];
  if (!fixId) blockers.push('There is no proposed code change');
  else if (!testRun) blockers.push('The current fix has not been tested');
  const warning = testRun && WARNINGS[testRun.verdict];

  const latest = history.find((review) => review.fixId === fixId);
  // An approval was given knowing the result of the tests, so it needs the same.
  const counts =
    latest?.decision === 'REJECTED' ||
    (testRun !== null && latest?.testVerdict === testRun.verdict);
  let reviewStatus: ReviewResponse['reviewStatus'] =
    blockers.length > 0 ? 'NOT_READY' : 'PENDING';
  if (latest && counts) reviewStatus = latest.decision;

  return {
    debugJobId: job.id,
    reviewStatus,
    blockers,
    warnings: warning ? [warning] : [],
    fixId,
    commitSha: job.checkedOutSha,
    errorMessage: job.errorMessage,
    diagnosis: job.rootCauseAnalysis as unknown as RootCauseAnalysis | null,
    fix: job.fixProposal as unknown as FixProposal | null,
    testRun,
    history,
  };
}
