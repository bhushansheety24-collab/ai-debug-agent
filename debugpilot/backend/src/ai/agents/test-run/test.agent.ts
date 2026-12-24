import { stripVTControlCharacters } from 'node:util';
import { Injectable } from '@nestjs/common';
import { WorkspaceManager } from '../../../checkout/workspace.manager.js';
import type { DebugJob } from '../../../debug-jobs/debug-job-status.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import {
  DockerSandboxFactory,
  SandboxError,
  type CommandResult,
  type DockerSandbox,
} from '../../../sandbox/docker-sandbox.js';
import { fixIdOf } from '../../../reviews/fix-id.js';
import { WorkspaceReader } from '../code-analyzer/workspace-reader.js';
import type { FixProposal } from '../fix/fix.schema.js';
import { applyEdits } from '../fix/patch.js';
import { AnalysisAgent, AnalysisError } from '../shared/analysis-agent.js';
import { AnalysisStore } from '../shared/analysis-store.js';
import { redactSecrets } from '../shared/redact-secrets.js';
import {
  noTests,
  planTests,
  projectFiles,
  type TestPlan,
} from './test-plan.js';

export interface TestResult extends CommandResult {
  passed: boolean;
}

/** What is stored on the debugging job. */
export interface TestRun {
  /** The fix that was tested; see fixIdOf(). */
  fixId: string;
  /**
   * FIXED: the tests failed before the fix and pass with it.
   * NO_REGRESSION: they pass both times, so they do not cover the error.
   * STILL_FAILING: they fail both times.
   * REGRESSION: they passed before the fix and fail with it.
   */
  verdict: 'FIXED' | 'NO_REGRESSION' | 'STILL_FAILING' | 'REGRESSION';
  runtime: TestPlan['runtime'];
  directory: string;
  command: string;
  before: TestResult;
  after: TestResult;
}

/**
 * Runs the project's own tests without and with the proposed fix, on a copy in a
 * Docker sandbox. Needs no AI: the exit codes decide. The workspace is only read.
 */
@Injectable()
export class TestAgent extends AnalysisAgent {
  constructor(
    prisma: PrismaService,
    private readonly workspaces: WorkspaceManager,
    private readonly reader: WorkspaceReader,
    private readonly sandboxes: DockerSandboxFactory,
  ) {
    super(new AnalysisStore(prisma, 'testRun'));
  }

  protected async analyze(job: DebugJob): Promise<TestRun> {
    // Written only by the Fix agent, after validation.
    const fix = job.fixProposal as unknown as FixProposal | null;
    // The API checked this too, but the fix may have been restarted since.
    const fixId = fixIdOf(job);
    if (!fix || !fixId) {
      throw new AnalysisError(
        'A fix with a code change must be proposed first',
      );
    }
    const workspace = await this.workspaces.locate(job.id);
    if (!workspace) {
      throw new AnalysisError(
        'The workspace of this job no longer exists; submit the job again',
      );
    }
    const changes = await this.changedFiles(workspace, fix);
    const plan = await planTests(workspace, [...changes.keys()]);
    const files = await projectFiles(workspace);
    try {
      const sandbox = await this.sandboxes.open(job.id, plan.image);
      try {
        await sandbox.copyIn(workspace, files);
        return { fixId, ...(await this.test(sandbox, plan, changes)) };
      } finally {
        await sandbox.close();
      }
    } catch (error) {
      if (error instanceof SandboxError) throw new AnalysisError(error.message);
      throw error;
    }
  }

  private async test(
    sandbox: DockerSandbox,
    plan: TestPlan,
    changes: Map<string, string>,
  ): Promise<Omit<TestRun, 'fixId'>> {
    if (plan.install) {
      const { command, directory } = plan.install;
      const install = await sandbox.run(command, directory, plan.env);
      if (install.exitCode !== 0) {
        throw new AnalysisError(
          `The dependencies could not be installed${install.timedOut ? ' in time' : ''}: ${clean(install.output).slice(-500)}`,
        );
      }
    }
    // From here on, code of the repository runs.
    await sandbox.goOffline();
    const runTests = async (): Promise<TestResult> => {
      const result = await sandbox.run(plan.test, plan.directory, plan.env);
      if (result.exitCode === plan.noTestsExitCode) {
        throw noTests('none were found');
      }
      return {
        passed: result.exitCode === 0,
        ...result,
        output: clean(result.output),
      };
    };
    const before = await runTests();
    for (const [path, content] of changes) {
      await sandbox.writeFile(path, content);
    }
    const after = await runTests();
    return {
      verdict: verdictOf(before.passed, after.passed),
      runtime: plan.runtime,
      directory: plan.directory,
      command: plan.test.join(' '),
      before,
      after,
    };
  }

  /** Contents of the changed files with the fix. */
  private async changedFiles(
    workspace: string,
    { edits }: FixProposal,
  ): Promise<Map<string, string>> {
    const changes = new Map<string, string>();
    for (const path of new Set(edits.map((edit) => edit.filePath))) {
      const content = await this.reader.read(workspace, path);
      if (content === null) {
        throw new AnalysisError('A file of the fix can no longer be read');
      }
      changes.set(
        path,
        applyEdits(
          content,
          edits.filter((edit) => edit.filePath === path),
        ),
      );
    }
    return changes;
  }
}

function verdictOf(before: boolean, after: boolean): TestRun['verdict'] {
  if (after) return before ? 'NO_REGRESSION' : 'FIXED';
  return before ? 'REGRESSION' : 'STILL_FAILING';
}

/** Output of untrusted programs, for people and later perhaps for a model. */
function clean(output: string): string {
  const text = stripVTControlCharacters(output)
    .replace(/\r\n?/g, '\n')
    // PostgreSQL cannot store NUL.
    .replace(/(?![\t\n])\p{Cc}/gu, '');
  // Replaces half characters at the cut, which JSON columns refuse.
  return redactSecrets(Buffer.from(text).toString()).trim();
}
