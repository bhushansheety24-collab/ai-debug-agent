import { Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { z } from 'zod';
import { intFromEnv } from '../../../common/env.js';
import type { DebugJob } from '../../../debug-jobs/debug-job-status.js';
import type { AnalysisStore } from './analysis-store.js';

/**
 * Trying again cannot help, so BullMQ fails the analysis at once. The message
 * is safe to show to API clients.
 */
export class AnalysisError extends UnrecoverableError {}

/**
 * Limit for one attempt of an agent to get an answer. Longer than for the API,
 * because free models can need minutes and nobody waits for the response.
 */
export const agentTimeoutMs = (): number =>
  intFromEnv('AGENT_TIMEOUT_SECONDS', 180) * 1000;

/** The parts of the repository scanner's result that agents use. */
export interface RepositoryMetadata {
  languages: string[];
  frameworks: string[];
  sourceDirectories: string[];
  testDirectories: string[];
}

/** Stored JSON, so nothing about its form is taken for granted. */
const metadataSchema = z.object({
  languages: z
    .array(z.object({ name: z.string() }))
    .transform((languages) => languages.map(({ name }) => name))
    .catch([]),
  frameworks: z.array(z.string()).catch([]),
  sourceDirectories: z.array(z.string()).catch([]),
  testDirectories: z.array(z.string()).catch([]),
});

/** Runs an analysis of a debugging job and stores its result on the job. */
export abstract class AnalysisAgent {
  protected readonly logger = new Logger(this.constructor.name);

  protected constructor(private readonly store: AnalysisStore) {}

  /** Throws an AnalysisError or an AiError. */
  protected abstract analyze(
    job: DebugJob,
    metadata: RepositoryMetadata,
  ): Promise<object>;

  /** Does nothing if no analysis was requested. */
  async run(debugJobId: string): Promise<void> {
    const startedAt = Date.now();
    const job = await this.store.start(debugJobId);
    if (!job) {
      this.logger.warn(`Job ${debugJobId}: no analysis is due; skipped`);
      return;
    }
    const metadata = metadataSchema.parse(job.repositoryScan ?? {});
    const result = await this.analyze(job, metadata);
    const stored = await this.store.complete(job.id, result);
    this.logger.log(
      `Job ${job.id}: analysis ${stored ? 'completed' : 'discarded, the job changed meanwhile'} in ${Date.now() - startedAt}ms`,
    );
  }

  /** Records a failed attempt. */
  recordFailure(
    debugJobId: string,
    message: string,
    willRetry: boolean,
  ): Promise<void> {
    return this.store.fail(debugJobId, message, willRetry);
  }
}
