import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { fakeModel } from '../../test/fake-model.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CreateReviewDto } from './create-review.dto.js';
import { fixIdOf } from './fix-id.js';
import { ReviewsService } from './reviews.service.js';

const edit = { filePath: 'a.js', startLine: 1, oldText: 'a', newText: 'b' };
const proposal = (edits: object[]) => ({
  checkedOutSha: 'c'.repeat(40),
  fixProposal: { edits } as never,
});
const fixId = fixIdOf(proposal([edit]))!;
const otherId = fixIdOf(proposal([{ ...edit, newText: 'c' }]))!;

describe('fixIdOf', () => {
  it('depends on the change and the commit, not on the order of keys', () => {
    const { filePath, ...rest } = edit;
    expect(fixIdOf(proposal([{ ...rest, filePath }]))).toBe(fixId);
    const others = [
      { ...proposal([edit]), checkedOutSha: 'd'.repeat(40) },
      proposal([edit, edit]),
      proposal([{ ...edit, filePath: 'b.js' }]),
      proposal([{ ...edit, startLine: 2 }]),
      proposal([{ ...edit, oldText: 'x' }]),
      proposal([{ ...edit, newText: 'x' }]),
    ].map(fixIdOf);
    expect(new Set([fixId, ...others]).size).toBe(7);
  });

  it('is null without a change', () => {
    expect(fixIdOf(proposal([]))).toBeNull();
    expect(fixIdOf({ ...proposal([edit]), fixProposal: null })).toBeNull();
    expect(fixIdOf({ ...proposal([edit]), checkedOutSha: null })).toBeNull();
  });
});

describe('CreateReviewDto', () => {
  const errors = (body: object) =>
    validateSync(plainToInstance(CreateReviewDto, body)).map((e) => e.property);

  it('accepts a decision about one fix', () => {
    expect(errors({ decision: 'REJECTED', fixId })).toEqual([]);
  });

  it.each([
    [{ decision: 'approved' }, 'decision'],
    [{ decision: undefined }, 'decision'],
    [{ fixId: 'latest' }, 'fixId'],
    [{ fixId: undefined }, 'fixId'],
    [{ comment: 'a\0' }, 'comment'],
    [{ comment: 'a'.repeat(2_001) }, 'comment'],
    [{ acceptUnproven: 'true' }, 'acceptUnproven'],
  ])('refuses %j', (change, property) => {
    expect(errors({ decision: 'APPROVED', fixId, ...change })).toEqual([
      property,
    ]);
  });
});

function setup(changes: object = {}, reviews: object[] = []) {
  const DebugJob = fakeModel();
  const FixReview = fakeModel();
  DebugJob.first.mockResolvedValue({
    id: 'job-1',
    errorMessage: 'boom',
    rootCauseAnalysis: { rootCause: 'x' },
    ...proposal([edit]),
    testRun: { fixId, verdict: 'FIXED' },
    ...changes,
  });
  FixReview.all.mockResolvedValue(reviews);
  const service = new ReviewsService({
    db: { orm: { public: { DebugJob, FixReview } } },
  } as never as PrismaService);
  return { service, DebugJob, create: FixReview.create };
}
const user = { id: 'user-1', name: 'Ada', email: 'ada@example.com' };
const approval = { fixId, decision: 'APPROVED', testVerdict: 'FIXED' };
const rejection = { ...approval, decision: 'REJECTED' };

describe('ReviewsService', () => {
  it('shows everything needed to decide', async () => {
    const { service } = setup();
    expect(await service.find('job-1')).toEqual({
      debugJobId: 'job-1',
      reviewStatus: 'PENDING',
      blockers: [],
      warnings: [],
      fixId,
      commitSha: 'c'.repeat(40),
      errorMessage: 'boom',
      diagnosis: { rootCause: 'x' },
      fix: { edits: [edit] },
      testRun: { fixId, verdict: 'FIXED' },
      history: [],
    });
  });

  it.each([
    ['an approval', {}, [approval], 'APPROVED'],
    ['a rejection', {}, [rejection], 'REJECTED'],
    ['only the latest decision', {}, [rejection, approval], 'REJECTED'],
    [
      'no approval of another fix',
      {},
      [{ ...approval, fixId: otherId }],
      'PENDING',
    ],
    [
      'the decision about this fix, not a later one about another',
      {},
      [{ ...rejection, fixId: otherId }, approval],
      'APPROVED',
    ],
    [
      'no approval while tests run again',
      { testRun: null },
      [approval],
      'NOT_READY',
    ],
    [
      'no approval after a different test result',
      { testRun: { fixId, verdict: 'REGRESSION' } },
      [approval],
      'PENDING',
    ],
    [
      'a rejection without tests',
      { testRun: null },
      [{ ...rejection, testVerdict: null }],
      'REJECTED',
    ],
    [
      'no approval without a fix',
      { fixProposal: null },
      [approval],
      'NOT_READY',
    ],
  ])('counts %s', async (_name, job, reviews, status) => {
    const { service } = setup(job, reviews);
    expect((await service.find('job-1')).reviewStatus).toBe(status);
  });

  it('stores a decision with what the person saw', async () => {
    const { service, create } = setup();
    await service.create(
      'job-1',
      {
        decision: 'APPROVED',
        fixId,
        comment: ' Looks good ',
      },
      user,
    );
    expect(create).toHaveBeenCalledExactlyOnceWith({
      debugJobId: 'job-1',
      fixId,
      decision: 'APPROVED',
      comment: 'Looks good',
      testVerdict: 'FIXED',
      userId: 'user-1',
      reviewer: 'Ada <ada@example.com>',
    });
  });

  it.each<[string, object, object, string]>([
    ['another fix', {}, { fixId: otherId }, 'has changed'],
    ['no fix', { fixProposal: null }, {}, 'no fix'],
    ['an untested fix', { testRun: null }, {}, 'not been tested'],
    [
      'a fix whose predecessor was tested',
      { testRun: { fixId: otherId, verdict: 'FIXED' } },
      { acceptUnproven: true },
      'not been tested',
    ],
    [
      'a result from before fixes had an ID',
      { testRun: { verdict: 'FIXED' } },
      {},
      'not been tested',
    ],
    [
      'a fix without proof',
      { testRun: { fixId, verdict: 'NO_REGRESSION' } },
      {},
      'acceptUnproven',
    ],
    [
      'a fix that fails',
      { testRun: { fixId, verdict: 'STILL_FAILING' } },
      {},
      'acceptUnproven',
    ],
    [
      'a harmful fix',
      { testRun: { fixId, verdict: 'REGRESSION' } },
      {},
      'acceptUnproven',
    ],
  ])('does not approve %s', async (_name, job, dto, message) => {
    const { service, create } = setup(job);
    await expect(
      service.create('job-1', { decision: 'APPROVED', fixId, ...dto }, user),
    ).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining(message),
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('approves an unproven fix if the person insists', async () => {
    const { service, create } = setup({
      testRun: { fixId, verdict: 'NO_REGRESSION' },
    });
    await service.create(
      'job-1',
      {
        decision: 'APPROVED',
        fixId,
        acceptUnproven: true,
      },
      user,
    );
    expect(create).toHaveBeenCalledOnce();
  });

  it('rejects an untested fix, and lets a person change their mind', async () => {
    const untested = setup({ testRun: null });
    await untested.service.create(
      'job-1',
      { decision: 'REJECTED', fixId },
      user,
    );
    expect(untested.create).toHaveBeenCalledOnce();
    const approved = setup({}, [approval]);
    await approved.service.create(
      'job-1',
      { decision: 'REJECTED', fixId },
      user,
    );
    expect(approved.create).toHaveBeenCalledOnce();
  });

  it('refuses the same decision twice', async () => {
    const { service, create } = setup({}, [approval]);
    await expect(
      service.create('job-1', { decision: 'APPROVED', fixId }, user),
    ).rejects.toMatchObject({ status: 409 });
    expect(create).not.toHaveBeenCalled();
  });

  it('knows no unknown job', async () => {
    const { service, DebugJob } = setup();
    DebugJob.first.mockResolvedValue(null);
    await expect(service.find('job-1')).rejects.toMatchObject({ status: 404 });
  });
});
