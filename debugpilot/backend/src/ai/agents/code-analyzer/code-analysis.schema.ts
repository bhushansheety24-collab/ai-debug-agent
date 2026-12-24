import { z } from 'zod';
import {
  invalidResponse,
  parseModelJson,
  toModelJsonSchema,
} from '../../schemas/model-json.js';
import type { RelevantFile } from './relevant-files.service.js';

const findingSchema = z.strictObject({
  filePath: z.string().min(1).max(1_000).describe('Path exactly as given'),
  lineNumber: z
    .int()
    .positive()
    .nullable()
    .default(null)
    .describe('Line of the issue, or null if it has no single line'),
  issue: z.string().trim().min(1).max(300).describe('Short title'),
  description: z
    .string()
    .trim()
    .min(1)
    .max(3_000)
    .describe('What is wrong in the code and how it relates to the error'),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  confidence: z.number().min(0).max(1).describe('From 0 to 1'),
});

/** The answer expected from the model. */
export const codeFindingsSchema = z.strictObject({
  summary: z
    .string()
    .trim()
    .min(1)
    .max(2_000)
    .describe('What the analysis found, in a few sentences'),
  findings: z
    .array(findingSchema)
    .max(20)
    .describe('Most relevant to the error first; empty if there are none'),
});
export type CodeFindings = z.infer<typeof codeFindingsSchema>;

export const codeFindingsJsonSchema = toModelJsonSchema(codeFindingsSchema);

/** What is stored on the debugging job. */
export interface CodeAnalysis extends CodeFindings {
  /** Files the model was shown, most relevant first. */
  relevantFiles: string[];
}

/**
 * Validates the model's answer. Findings about files it was not shown are made
 * up, so they are dropped, and so are line numbers that it did not see.
 */
export function parseCodeFindings(
  raw: string,
  files: Pick<RelevantFile, 'path' | 'code'>[],
): CodeFindings {
  const { summary, findings } = parseModelJson<CodeFindings>(
    codeFindingsSchema,
    raw,
  );
  const shown = new Map(files.map((file) => [file.path, file.code]));
  const grounded = findings.flatMap((finding) => {
    const filePath = finding.filePath.replace(/^\.\//, '');
    const code = shown.get(filePath);
    if (code === undefined) return [];
    const { lineNumber } = finding;
    const seen =
      lineNumber !== null && `\n${code}`.includes(`\n${lineNumber}: `);
    return [{ ...finding, filePath, lineNumber: seen ? lineNumber : null }];
  });
  if (findings.length > 0 && grounded.length === 0) {
    throw invalidResponse('all findings are about unknown files');
  }
  return { summary, findings: grounded };
}
