import type { TestRun } from '../ai/agents/test-run/test.agent.js';
import type { ReviewResponse } from '../reviews/reviews.service.js';

const TESTS: Record<TestRun['verdict'], string> = {
  FIXED: 'The tests failed without this change and pass with it.',
  NO_REGRESSION:
    'The tests pass with and without this change, so they do not show that it works.',
  STILL_FAILING: 'The tests fail with and without this change.',
  REGRESSION: 'The tests passed without this change and **fail with it**.',
};

/**
 * Makes text of a model harmless on GitHub: no formatting, links or images, no
 * notifications of people, and no references that would close issues.
 */
function plain(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*_{}[\]<>()#+!|~&-]/g, '\\$&')
    .replace(/[@#]|:\/\/|\bGH(?=\\?-\d)|\bwww(?=\.)/gi, '$&\u200b');
}

export function pullRequestTitle({ diagnosis, fix }: ReviewResponse): string {
  const text = (fix?.summary || diagnosis?.rootCause || 'a bug')
    .replace(/\s+/g, ' ')
    .replace(/[@#]/g, '$&\u200b');
  return `Fix: ${text.length > 80 ? `${text.slice(0, 79).trimEnd()}…` : text}`;
}

/** Leaves out the error message, which may contain private data. */
export function pullRequestBody(review: ReviewResponse): string {
  const { diagnosis, fix, testRun, commitSha } = review;
  const list = (title: string, items: string[] = []) =>
    items.length === 0
      ? []
      : [`## ${title}`, items.map((item) => `- ${plain(item)}`).join('\n')];
  return [
    ...(diagnosis?.rootCause
      ? ['## Root cause', plain(diagnosis.rootCause)]
      : []),
    '## Change',
    plain(fix?.summary ?? ''),
    ...list('Side effects', fix?.sideEffects),
    '## Tests',
    testRun ? `${TESTS[testRun.verdict]} (\`${testRun.command}\`)` : '',
    ...list('How to check', fix?.verificationSteps),
    '---',
    `Written by AI and approved by a person in DebugPilot, for commit ${commitSha}. Review it before merging.`,
  ].join('\n\n');
}
