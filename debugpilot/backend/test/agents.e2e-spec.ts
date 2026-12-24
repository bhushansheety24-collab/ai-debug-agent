import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication, INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { App } from 'supertest/types.js';
import { CODE_ANALYSIS_QUEUE } from '../src/ai/agents/code-analyzer/code-analysis.queue.js';
import { ERROR_ANALYSIS_QUEUE } from '../src/ai/agents/error-analyzer/error-analysis.queue.js';
import { FIX_QUEUE } from '../src/ai/agents/fix/fix.queue.js';
import { TEST_RUN_QUEUE } from '../src/ai/agents/test-run/test-run.queue.js';
import { ROOT_CAUSE_QUEUE } from '../src/ai/agents/root-cause/root-cause.queue.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { GitService } from '../src/checkout/git.service.js';
import { WorkspaceManager } from '../src/checkout/workspace.manager.js';
import { DEBUG_JOBS_QUEUE } from '../src/debug-jobs/debug-jobs.queue.js';
import { DebugJobsService } from '../src/debug-jobs/debug-jobs.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { WorkerModule } from '../src/worker/worker.module.js';
import { createGitRepository, LocalGitService } from './git-fixture.js';
import { logIn } from './log-in.js';

const TEST_REDIS_URL =
  process.env['TEST_REDIS_URL'] || 'redis://localhost:6379/15';
const JOBS_URL = '/api/v1/debug/jobs';

// Real PostgreSQL, Redis and Git. Only the requests to OpenRouter are mocked.
describe('Agents (e2e)', () => {
  let app: INestApplication<App>;
  let workerApp: INestApplicationContext;
  let redis: Redis;
  let queues: Queue[];
  let temp: string;
  let repositoryId: string;
  let jobId: string;
  let source: ReturnType<typeof createGitRepository>;
  let commitSha: string;
  const fetchMock = vi.fn<typeof fetch>();
  const reply = (content: string) =>
    fetchMock.mockImplementation(
      async () =>
        new Response(
          `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\n`,
        ),
    );
  let login: Awaited<ReturnType<typeof logIn>>;
  const http = () => login.client;
  const analysisUrl = (id: string) => `${JOBS_URL}/${id}/code-analysis`;
  const waitFor = (id: string, analysisStatus: string) =>
    vi.waitFor(
      async () => {
        const { body } = await http().get(analysisUrl(id));
        expect(body.analysisStatus).toBe(analysisStatus);
        return body;
      },
      // Longer than the delay before a retry.
      { timeout: 15_000, interval: 50 },
    );
  const submitJob = async (): Promise<string> => {
    const { body } = await http()
      .post(JOBS_URL)
      .send({
        repositoryId,
        commitSha,
        errorMessage: `TypeError: ${randomUUID()}\n    at greet (/app/src/user.js:2:15)`,
      })
      .expect(201);
    await vi.waitFor(
      async () => {
        const job = await http().get(`${JOBS_URL}/${body.id}`);
        expect(job.body.status).toBe('COMPLETED');
      },
      { timeout: 10_000, interval: 50 },
    );
    return body.id;
  };

  beforeAll(async () => {
    vi.spyOn(
      DebugJobsService.prototype,
      'enqueueWaitingJobs',
    ).mockResolvedValue();
    vi.stubGlobal('fetch', fetchMock);
    process.env['OPENROUTER_API_KEY'] = 'test-key';
    process.env['OPENROUTER_MODEL'] = 'test/model';
    process.env['REDIS_URL'] = TEST_REDIS_URL;
    temp = mkdtempSync(join(tmpdir(), 'debugpilot-e2e-'));
    process.env['WORKSPACE_ROOT'] = join(temp, 'workspaces');

    redis = new Redis(TEST_REDIS_URL, { maxRetriesPerRequest: null });
    queues = [
      DEBUG_JOBS_QUEUE,
      CODE_ANALYSIS_QUEUE,
      ERROR_ANALYSIS_QUEUE,
      ROOT_CAUSE_QUEUE,
      FIX_QUEUE,
      TEST_RUN_QUEUE,
    ].map((name) => new Queue(name, { connection: redis }));
    for (const queue of queues) await queue.obliterate({ force: true });

    LocalGitService.source = join(temp, 'source');
    source = createGitRepository(LocalGitService.source);
    commitSha = source.commit({
      'src/user.js':
        'export function greet(user) {\n  return "Hi " + user.name;\n}\n',
      '.env': 'SECRET=hunter2',
    });

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    login = await logIn(app);
    const workerRef = await Test.createTestingModule({
      imports: [WorkerModule],
    })
      .overrideProvider(GitService)
      .useClass(LocalGitService)
      .compile();
    workerApp = await workerRef.init();

    const repository = await app
      .get(PrismaService)
      .db.orm.public.Repository.create({
        name: 'example',
        repositoryUrl: 'https://github.com/octo/example',
      });
    repositoryId = repository.id;
    jobId = await submitJob();
  });

  afterAll(async () => {
    await login?.remove();
    await app
      ?.get(PrismaService)
      .db.orm.public.Repository.where({ id: repositoryId })
      .deleteAll();
    for (const queue of queues) await queue.obliterate({ force: true });
    await workerApp?.close();
    await app?.close();
    redis?.disconnect();
    rmSync(temp, { recursive: true, force: true });
    vi.unstubAllGlobals();
  });

  it('is not started by the job itself', async () => {
    const { body } = await http().get(analysisUrl(jobId)).expect(200);
    expect(body).toEqual({
      debugJobId: jobId,
      analysisStatus: 'NOT_STARTED',
      error: null,
      summary: null,
      relevantFiles: [],
      findings: [],
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('runs in the worker and stores the findings', async () => {
    const finding = {
      filePath: 'src/user.js',
      lineNumber: 2,
      issue: 'Missing null check',
      description: 'user may be undefined.',
      severity: 'HIGH',
      confidence: 0.9,
    };
    reply(JSON.stringify({ summary: 'One issue.', findings: [finding] }));
    const { body: accepted } = await http()
      .post(analysisUrl(jobId))
      .expect(202);
    expect(accepted.analysisStatus).toBe('QUEUED');

    expect(await waitFor(jobId, 'COMPLETED')).toEqual({
      debugJobId: jobId,
      analysisStatus: 'COMPLETED',
      error: null,
      summary: 'One issue.',
      relevantFiles: ['src/user.js'],
      findings: [finding],
    });
    const sent = fetchMock.mock.calls[0]![1]?.body as string;
    expect(sent).toContain('user.name');
    expect(sent).not.toContain('hunter2');

    // The job itself is unchanged, and its workspace still matches the commit.
    const { body: job } = await http().get(`${JOBS_URL}/${jobId}`);
    expect(job).toMatchObject({
      status: 'COMPLETED',
      codeAnalysisStatus: 'COMPLETED',
    });
    expect(job).not.toHaveProperty('codeAnalysis');
  });

  it('retries a malformed answer, then reports the failure', async () => {
    fetchMock.mockClear();
    reply('no JSON');
    await http().post(analysisUrl(jobId)).expect(202);
    expect(await waitFor(jobId, 'FAILED')).toMatchObject({
      error: 'The AI service returned an unusable answer',
      summary: null,
      findings: [],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // A failed analysis can be requested again.
    reply('{"summary":"Nothing found.","findings":[]}');
    await http().post(analysisUrl(jobId)).expect(202);
    await waitFor(jobId, 'COMPLETED');
  }, 30_000);

  it('refuses unknown jobs, and jobs without a workspace', async () => {
    await http().post(analysisUrl(randomUUID())).expect(404);
    await http().get(analysisUrl(randomUUID())).expect(404);
    await http().post(analysisUrl('..%2F..')).expect(400);
    const id = await submitJob();
    await workerApp.get(WorkspaceManager, { strict: false }).remove(id);
    await http().post(analysisUrl(id)).expect(409);
  });

  it('fails if the workspace has vanished from the disk', async () => {
    const id = await submitJob();
    rmSync(join(temp, 'workspaces', id), { recursive: true });
    await http().post(analysisUrl(id)).expect(202);
    expect((await waitFor(id, 'FAILED')).error).toMatch(/no longer exists/);
  });

  it('analyses the error of a job, even without a workspace', async () => {
    const id = await submitJob();
    await workerApp.get(WorkspaceManager, { strict: false }).remove(id);
    const assessment = {
      errorType: 'TypeError',
      category: 'NULL_REFERENCE',
      summary: 'Something was undefined.',
      severity: 'HIGH',
      confidence: 0.8,
      possibleCauses: [{ cause: 'No user was passed.', confidence: 0.6 }],
      missingInformation: [],
    };
    reply(JSON.stringify({ ...assessment, originFrame: 0 }));
    const url = `${JOBS_URL}/${id}/error-analysis`;
    const { body: accepted } = await http().post(url).expect(202);
    expect(accepted).toEqual({
      debugJobId: id,
      analysisStatus: 'QUEUED',
      error: null,
      analysis: null,
    });
    const frame = {
      filePath: '/app/src/user.js',
      lineNumber: 2,
      functionName: 'greet',
      isThirdParty: false,
    };
    await vi.waitFor(
      async () =>
        expect((await http().get(url)).body).toEqual({
          debugJobId: id,
          analysisStatus: 'COMPLETED',
          error: null,
          analysis: { ...assessment, origin: frame, stackFrames: [frame] },
        }),
      { timeout: 10_000, interval: 50 },
    );

    // The agents do not affect each other.
    const { body: job } = await http().get(`${JOBS_URL}/${id}`);
    expect(job).toMatchObject({
      errorAnalysisStatus: 'COMPLETED',
      codeAnalysisStatus: 'NOT_STARTED',
    });
    expect(job).not.toHaveProperty('errorAnalysis');
    await http().post(`${JOBS_URL}/${randomUUID()}/error-analysis`).expect(404);
  });

  it('combines both analyses into a diagnosis and proposes a fix', async () => {
    const id = await submitJob();
    const url = `${JOBS_URL}/${id}/root-cause-analysis`;
    const { body: refused } = await http().post(url).expect(409);
    expect(refused.message).toBe(
      'Complete these first: error analysis, code analysis',
    );
    const fixUrl = `${JOBS_URL}/${id}/fix-proposal`;
    await http().post(fixUrl).expect(409);
    const testUrl = `${JOBS_URL}/${id}/test-run`;
    await http().post(testUrl).expect(409);

    const location = { filePath: 'src/user.js', lineNumber: 2 };
    const finding = {
      ...location,
      issue: 'Missing null check',
      description: 'user may be undefined.',
      severity: 'HIGH',
      confidence: 0.9,
    };
    const run = async (path: string, answer: object) => {
      reply(JSON.stringify(answer));
      await http().post(`${JOBS_URL}/${id}/${path}`).expect(202);
      return vi.waitFor(
        async () => {
          const { body } = await http().get(`${JOBS_URL}/${id}/${path}`);
          expect(body.analysisStatus).toBe('COMPLETED');
          return body;
        },
        { timeout: 10_000, interval: 50 },
      );
    };
    await run('error-analysis', {
      errorType: 'TypeError',
      category: 'NULL_REFERENCE',
      summary: 'Something was undefined.',
      severity: 'HIGH',
      confidence: 0.8,
      originFrame: 0,
      possibleCauses: [],
      missingInformation: [],
    });
    await run('code-analysis', { summary: 'One issue.', findings: [finding] });
    const diagnosis = {
      rootCause: 'greet is called without a user.',
      explanation: 'Line 2 reads user.name unchecked.',
      confidence: 0.9,
      severity: 'HIGH',
      location,
      causalChain: [{ description: 'user.name is read.', location }],
      alternativeCauses: [],
    };
    const { analysis } = await run('root-cause-analysis', {
      ...diagnosis,
      supportingFindings: [0],
    });
    expect(analysis).toEqual({ ...diagnosis, supportingFindings: [finding] });

    const { body: job } = await http().get(`${JOBS_URL}/${id}`);
    expect(job.rootCauseAnalysisStatus).toBe('COMPLETED');
    expect(job).not.toHaveProperty('rootCauseAnalysis');

    const fix = {
      summary: 'Greets a missing user as a guest.',
      confidence: 0.8,
      risk: 'LOW',
      edits: [
        {
          filePath: 'src/user.js',
          startLine: 2,
          oldText: '  return "Hi " + user.name;',
          newText: '  return "Hi " + (user?.name ?? "guest");',
        },
      ],
      sideEffects: [],
      verificationSteps: ['Call greet() without a user.'],
    };
    const { analysis: proposal } = await run('fix-proposal', fix);
    expect(proposal).toEqual({
      ...fix,
      diff: `--- a/src/user.js
+++ b/src/user.js
@@ -1,3 +1,3 @@
 export function greet(user) {
-  return "Hi " + user.name;
+  return "Hi " + (user?.name ?? "guest");
 }
`,
    });
    // It is only a proposal.
    const workspace = await workerApp
      .get(WorkspaceManager, { strict: false })
      .locate(id);
    expect(readFileSync(join(workspace!, 'src/user.js'), 'utf8')).toContain(
      'return "Hi " + user.name;',
    );
    const { body: fixed } = await http().get(`${JOBS_URL}/${id}`);
    expect(fixed.fixProposalStatus).toBe('COMPLETED');
    expect(fixed).not.toHaveProperty('fixProposal');

    // sandbox.e2e-spec.ts covers projects with tests, which need Docker.
    await http().post(testUrl).expect(202);
    await vi.waitFor(
      async () =>
        expect((await http().get(testUrl)).body).toEqual({
          debugJobId: id,
          analysisStatus: 'FAILED',
          error:
            'The project has no tests to run: its package.json has no test script',
          analysis: null,
        }),
      { timeout: 5_000, interval: 50 },
    );

    // A person decides about the fix, once it is tested.
    const reviewUrl = `${JOBS_URL}/${id}/review`;
    const { body: untested } = await http().get(reviewUrl).expect(200);
    expect(untested).toMatchObject({
      reviewStatus: 'NOT_READY',
      blockers: ['The current fix has not been tested'],
      diagnosis: { rootCause: diagnosis.rootCause },
      fix: { diff: proposal.diff },
      history: [],
    });
    const { fixId } = untested;
    const decide = (decision: string, other: object = {}) =>
      http()
        .post(reviewUrl)
        .send({ decision, fixId, ...other });
    await decide('APPROVED').expect(409);
    await decide('APPROVED', { fixId: 'x' }).expect(400);
    // Setting the status of the job is not an approval.
    await http()
      .patch(`${JOBS_URL}/${id}/status`)
      .send({ status: 'APPROVED' })
      .expect(200);
    expect((await http().get(reviewUrl)).body.reviewStatus).toBe('NOT_READY');

    // In place of a sandbox.
    await app
      .get(PrismaService)
      .db.orm.public.DebugJob.where({ id })
      .updateFirst({
        status: 'COMPLETED',
        testRunStatus: 'COMPLETED',
        testRun: { fixId, verdict: 'NO_REGRESSION' },
      });
    await decide('APPROVED').expect(409);
    const { body: approved } = await decide('APPROVED', {
      acceptUnproven: true,
      comment: 'Checked by hand',
    }).expect(201);
    expect(approved).toMatchObject({
      reviewStatus: 'APPROVED',
      history: [
        {
          decision: 'APPROVED',
          comment: 'Checked by hand',
          testVerdict: 'NO_REGRESSION',
          fixId,
        },
      ],
    });
    const { body: rejected } = await decide('REJECTED').expect(201);
    expect(rejected.reviewStatus).toBe('REJECTED');
    expect(
      rejected.history.map((r: { decision: string }) => r.decision),
    ).toEqual(['REJECTED', 'APPROVED']);

    // A new fix needs a new decision.
    fix.edits[0]!.newText = '  return "Hi " + (user?.name ?? "you");';
    await run('fix-proposal', fix);
    const { body: changed } = await http().get(reviewUrl);
    expect(changed).toMatchObject({ reviewStatus: 'NOT_READY', testRun: null });
    expect(changed.fixId).not.toBe(fixId);
    expect(changed.history).toHaveLength(2);
    await decide('REJECTED').expect(409);

    const pullsUrl = `${JOBS_URL}/${id}/pull-requests`;
    await http().post(pullsUrl).expect(409);
    expect((await http().get(pullsUrl).expect(200)).body).toEqual([]);
  });

  it('runs all steps by itself, and again from where it stopped', async () => {
    const answers = {
      possibleCauses: {
        errorType: 'TypeError',
        category: 'NULL_REFERENCE',
        summary: 'Something was undefined.',
        severity: 'HIGH',
        confidence: 0.8,
        originFrame: 0,
        possibleCauses: [],
        missingInformation: [],
      },
      supportingFindings: {
        rootCause: 'greet is called without a user.',
        explanation: 'x',
        confidence: 0.9,
        severity: 'HIGH',
        location: null,
        causalChain: [],
        supportingFindings: [],
        alternativeCauses: [],
      },
      verificationSteps: {
        summary: 'x',
        confidence: 0.8,
        risk: 'LOW',
        edits: [
          {
            filePath: 'src/user.js',
            startLine: 2,
            oldText: '  return "Hi " + user.name;',
            newText: '  return "Hi";',
          },
        ],
        sideEffects: [],
        verificationSteps: [],
      },
      findings: { summary: 'x', findings: [] },
    };
    // Each request names the fields of the answer that it wants.
    fetchMock.mockClear();
    fetchMock.mockImplementation(async (_url, init) => {
      const { response_format: format } = JSON.parse(init!.body as string);
      const fields = Object.keys(format.json_schema.schema.properties);
      const [, answer] = Object.entries(answers).find(([field]) =>
        fields.includes(field),
      )!;
      const choice = {
        delta: { content: JSON.stringify(answer) },
        finish_reason: 'stop',
      };
      return new Response(`data: ${JSON.stringify({ choices: [choice] })}\n\n`);
    });
    const { body: job } = await http()
      .post(JOBS_URL)
      .send({
        repositoryId,
        commitSha,
        errorMessage: `TypeError: ${randomUUID()}\n    at greet (/app/src/user.js:2:15)`,
        autoRun: true,
      })
      .expect(201);
    const url = `${JOBS_URL}/${job.id}`;
    const settled = () =>
      vi.waitFor(
        async () => {
          const { body } = await http().get(url);
          expect(body).toMatchObject({
            errorAnalysisStatus: 'COMPLETED',
            codeAnalysisStatus: 'COMPLETED',
            rootCauseAnalysisStatus: 'COMPLETED',
            fixProposalStatus: 'COMPLETED',
            // The project has no tests.
            testRunStatus: 'FAILED',
          });
        },
        { timeout: 15_000, interval: 50 },
      );
    await settled();
    expect(fetchMock).toHaveBeenCalledTimes(4);
    const { body: review } = await http().get(`${url}/review`);
    expect(review).toMatchObject({ reviewStatus: 'NOT_READY', history: [] });

    // Only the failed step runs again.
    const { body: again } = await http().post(`${url}/run`).expect(202);
    expect(again).toEqual({ started: ['testRun'] });
    await settled();
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // A repeated step clears what was based on it, and the run goes on.
    await http().post(`${url}/error-analysis`).expect(202);
    const { body: restarted } = await http().get(url);
    expect(restarted.testRunStatus).not.toBe('FAILED');
    await settled();
    expect(fetchMock).toHaveBeenCalledTimes(7);
    await http().post(`${JOBS_URL}/${randomUUID()}/run`).expect(404);
  }, 40_000);
});
