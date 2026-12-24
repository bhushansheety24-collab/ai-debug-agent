import type { DebugJob } from '../debug-jobs/debug-job-status.js';
import { nextSteps } from './next-steps.js';

const job = (fields: object = {}) =>
  ({
    checkoutStatus: 'CHECKED_OUT',
    errorAnalysisStatus: 'NOT_STARTED',
    codeAnalysisStatus: 'NOT_STARTED',
    rootCauseAnalysisStatus: 'NOT_STARTED',
    fixProposalStatus: 'NOT_STARTED',
    testRunStatus: 'NOT_STARTED',
    ...fields,
  }) as unknown as DebugJob;
const analysed = {
  errorAnalysisStatus: 'COMPLETED',
  codeAnalysisStatus: 'COMPLETED',
};
const diagnosed = {
  ...analysed,
  rootCauseAnalysisStatus: 'COMPLETED',
  rootCauseAnalysis: { rootCause: 'x' },
};
const fixed = {
  ...diagnosed,
  fixProposalStatus: 'COMPLETED',
  fixProposal: { edits: [{}] },
};

describe('nextSteps', () => {
  it.each<[string, object, string[]]>([
    ['nothing before the checkout', { checkoutStatus: 'IN_PROGRESS' }, []],
    ['both analyses first', {}, ['errorAnalysis', 'codeAnalysis']],
    [
      'nothing while one runs',
      { ...analysed, codeAnalysisStatus: 'QUEUED' },
      [],
    ],
    ['the diagnosis after both', analysed, ['rootCauseAnalysis']],
    ['a fix for a known cause', diagnosed, ['fixProposal']],
    [
      'no fix for an unknown cause',
      { ...diagnosed, rootCauseAnalysis: { rootCause: null } },
      [],
    ],
    ['the tests of a fix', fixed, ['testRun']],
    ['no tests without a change', { ...fixed, fixProposal: { edits: [] } }, []],
    ['nothing after the tests', { ...fixed, testRunStatus: 'COMPLETED' }, []],
    ['no failed step', { ...fixed, testRunStatus: 'FAILED' }, []],
  ])('starts %s', (_name, fields, expected) => {
    expect(nextSteps(job(fields), ['NOT_STARTED'])).toEqual(expected);
  });

  it('repeats failed steps on request', () => {
    const failed = job({ ...analysed, codeAnalysisStatus: 'FAILED' });
    expect(nextSteps(failed, ['NOT_STARTED', 'FAILED'])).toEqual([
      'codeAnalysis',
    ]);
  });
});
