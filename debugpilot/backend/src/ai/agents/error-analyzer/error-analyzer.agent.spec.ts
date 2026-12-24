import { Logger } from '@nestjs/common';
import { fakeModel } from '../../../../test/fake-model.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { OpenRouterService } from '../../services/openrouter.service.js';
import { AiError } from '../../types/ai-error.js';
import { ErrorAnalyzerAgent } from './error-analyzer.agent.js';

const assessment = {
  errorType: 'TypeError',
  category: 'NULL_REFERENCE',
  summary: 'name was read from undefined.',
  severity: 'HIGH',
  confidence: 0.9,
  possibleCauses: [{ cause: 'The user was not found.', confidence: 0.7 }],
  missingInformation: [],
};
const frames = [
  {
    filePath: '/app/node_modules/x/index.js',
    lineNumber: 1,
    functionName: 'call',
    isThirdParty: true,
  },
  {
    filePath: '/app/src/user.js',
    lineNumber: 3,
    functionName: 'show',
    isThirdParty: false,
  },
];

function setup(originFrame: unknown = 1) {
  const DebugJob = fakeModel();
  DebugJob.updateFirst.mockResolvedValue({
    id: 'job-1',
    errorMessage: `TypeError: boom password='hunter2hunter2'
    at call (/app/node_modules/x/index.js:1:1)
    at show (/app/src/user.js:3:18)`,
    // No workspace is needed.
    checkoutStatus: 'FAILED',
    workspacePath: null,
    repositoryScan: { languages: [{ name: 'JavaScript' }] },
  });
  const complete = vi
    .fn()
    .mockResolvedValue(JSON.stringify({ ...assessment, originFrame }));
  const agent = new ErrorAnalyzerAgent(
    { db: { orm: { public: { DebugJob } } } } as never as PrismaService,
    { complete } as never as OpenRouterService,
  );
  const updates = () => DebugJob.updateFirst.mock.calls.map(([data]) => data);
  return { agent, DebugJob, complete, updates };
}

describe('ErrorAnalyzerAgent', () => {
  beforeAll(() => Logger.overrideLogger(false));

  it('stores the assessment with the origin and the stack frames', async () => {
    const { agent, updates } = setup();
    await agent.run('job-1');
    expect(updates()).toEqual([
      { errorAnalysisStatus: 'IN_PROGRESS', errorAnalysisError: null },
      {
        errorAnalysisStatus: 'COMPLETED',
        errorAnalysis: {
          ...assessment,
          origin: frames[1],
          stackFrames: frames,
        },
      },
    ]);
  });

  it('sends the error as data, without secrets', async () => {
    const { agent, complete } = setup();
    await agent.run('job-1');
    const { system, user, timeoutMs } = complete.mock.calls[0]![0];
    expect(timeoutMs).toBe(180_000);
    expect(JSON.parse(user)).toMatchObject({
      errorMessage: expect.stringContaining("password='[REDACTED]'"),
      languages: ['JavaScript'],
      frameworks: [],
      stackFrames: frames.map((frame, index) => ({ index, ...frame })),
    });
    expect(user).not.toContain('hunter2');
    expect(system).not.toContain('boom');
  });

  it.each([null, 99])('has no origin for frame %s', async (originFrame) => {
    const { agent, updates } = setup(originFrame);
    await agent.run('job-1');
    expect(updates()[1].errorAnalysis.origin).toBeNull();
  });

  it.each([
    ['text', 'It is a TypeError.'],
    ['a missing field', JSON.stringify(assessment)],
    ['a negative frame', { originFrame: -1 }],
    ['an unknown category', { category: 'MAGIC' }],
    ['confidence above 1', { confidence: 90 }],
    ['an unknown field', { fix: 'rm -rf /' }],
    [
      'too many causes',
      { possibleCauses: Array(6).fill({ cause: 'x', confidence: 1 }) },
    ],
  ])('stores nothing from an answer with %s', async (_name, change) => {
    const { agent, complete, updates } = setup();
    complete.mockResolvedValue(
      typeof change === 'string'
        ? change
        : JSON.stringify({ ...assessment, originFrame: 1, ...change }),
    );
    await expect(agent.run('job-1')).rejects.toMatchObject({
      reason: 'INVALID_RESPONSE',
    });
    expect(updates()).toHaveLength(1);
  });

  it('passes OpenRouter failures on, and records them', async () => {
    const { agent, complete, updates } = setup();
    const error = new AiError('TIMEOUT', 'Too slow');
    complete.mockRejectedValue(error);
    await expect(agent.run('job-1')).rejects.toBe(error);
    await agent.recordFailure('job-1', error.message, false);
    expect(updates()[1]).toEqual({
      errorAnalysisStatus: 'FAILED',
      errorAnalysisError: 'Too slow',
    });
  });

  it('does nothing unless an analysis is due', async () => {
    const { agent, DebugJob, complete } = setup();
    DebugJob.updateFirst.mockResolvedValue(null);
    await agent.run('job-1');
    expect(complete).not.toHaveBeenCalled();
  });
});
