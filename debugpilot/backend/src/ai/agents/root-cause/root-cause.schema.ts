import { z } from 'zod';
import { parseModelJson, toModelJsonSchema } from '../../schemas/model-json.js';
import type { CodeAnalysis } from '../code-analyzer/code-analysis.schema.js';
import type { RelevantFile } from '../code-analyzer/relevant-files.service.js';
import {
  groundLocation,
  type CodeLocation,
} from '../shared/ground-location.js';

const locationSchema = z.strictObject({
  filePath: z.string().min(1).max(1_000).describe('Path exactly as in files'),
  lineNumber: z.int().positive().nullable(),
});
const confidence = z.number().min(0).max(1).describe('From 0 to 1');

/** The answer expected from the model. */
export const diagnosisSchema = z.strictObject({
  rootCause: z
    .string()
    .trim()
    .min(1)
    .max(1_000)
    .nullable()
    .describe(
      'The one underlying cause, in one or two sentences, or null if the evidence does not show it',
    ),
  explanation: z
    .string()
    .trim()
    .min(1)
    .max(5_000)
    .describe('The evidence for the root cause, or why it stays unknown'),
  confidence,
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  location: locationSchema
    .nullable()
    .describe('Where the root cause is, or null if it is not in the code'),
  causalChain: z
    .array(
      z.strictObject({
        description: z.string().trim().min(1).max(1_000),
        location: locationSchema.nullable(),
      }),
    )
    .max(8)
    .describe('Up to 8 steps from the root cause to the error, in order'),
  supportingFindings: z
    .array(z.int().nonnegative())
    .max(20)
    .describe('Indexes of the codeFindings that support the root cause'),
  alternativeCauses: z
    .array(
      z.strictObject({
        cause: z.string().trim().min(1).max(1_000),
        confidence,
      }),
    )
    .max(3)
    .describe('Up to 3 other explanations that remain possible'),
});
type Diagnosis = z.infer<typeof diagnosisSchema>;

export const diagnosisJsonSchema = toModelJsonSchema(diagnosisSchema);

/** What is stored on the debugging job. */
export interface RootCauseAnalysis extends Omit<
  Diagnosis,
  'supportingFindings'
> {
  supportingFindings: CodeAnalysis['findings'];
}

/**
 * Validates the model's answer. Locations it was not shown and findings that do
 * not exist are dropped; the text about them is kept.
 */
export function parseDiagnosis(
  raw: string,
  findings: CodeAnalysis['findings'],
  files: Pick<RelevantFile, 'path' | 'code'>[],
): RootCauseAnalysis {
  const diagnosis = parseModelJson<Diagnosis>(diagnosisSchema, raw);
  const ground = (location: CodeLocation | null) =>
    location && groundLocation(location, files);
  return {
    ...diagnosis,
    // Without a root cause there is no place where it could be.
    location: diagnosis.rootCause === null ? null : ground(diagnosis.location),
    causalChain: diagnosis.causalChain.map((step) => ({
      ...step,
      location: ground(step.location),
    })),
    supportingFindings: [...new Set(diagnosis.supportingFindings)].flatMap(
      (index) => findings[index] ?? [],
    ),
  };
}
