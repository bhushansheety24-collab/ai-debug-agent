import { z } from 'zod';
import { parseModelJson, toModelJsonSchema } from '../../schemas/model-json.js';
import type { StackFrame } from './stack-trace.js';

const ERROR_CATEGORIES = [
  'SYNTAX',
  'TYPE',
  'NULL_REFERENCE',
  'INVALID_INPUT',
  'DEPENDENCY',
  'CONFIGURATION',
  'DATABASE',
  'NETWORK',
  'AUTHORIZATION',
  'RESOURCE_LIMIT',
  'CONCURRENCY',
  'ASSERTION',
  'OTHER',
] as const;

/** The answer expected from the model. */
export const errorAssessmentSchema = z.strictObject({
  errorType: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .nullable()
    .describe('Name of the error as given, such as TypeError, or null'),
  category: z.enum(ERROR_CATEGORIES),
  summary: z
    .string()
    .trim()
    .min(1)
    .max(2_000)
    .describe('What went wrong, in plain words, in one to three sentences'),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  confidence: z.number().min(0).max(1).describe('From 0 to 1'),
  originFrame: z
    .int()
    .nonnegative()
    .nullable()
    .describe('Index of the stack frame where the error arose, or null'),
  possibleCauses: z
    .array(
      z.strictObject({
        cause: z.string().trim().min(1).max(1_000),
        confidence: z.number().min(0).max(1).describe('From 0 to 1'),
      }),
    )
    .max(5)
    .describe('Up to 5 possible causes, most likely first'),
  missingInformation: z
    .array(z.string().trim().min(1).max(500))
    .max(5)
    .describe('Up to 5 facts that would help; empty if nothing is missing'),
});
type ErrorAssessment = z.infer<typeof errorAssessmentSchema>;

export const errorAssessmentJsonSchema = toModelJsonSchema(
  errorAssessmentSchema,
);

/** What is stored on the debugging job. */
export interface ErrorAnalysis extends Omit<ErrorAssessment, 'originFrame'> {
  /** The stack frame where the error arose, if the error has one. */
  origin: StackFrame | null;
  /** Read from the error by code, not by the model. */
  stackFrames: StackFrame[];
}

/**
 * Validates the model's answer. The model names the origin by its index, so it
 * cannot make up a location; an index that does not exist is ignored.
 */
export function parseErrorAssessment(
  raw: string,
  stackFrames: StackFrame[],
): ErrorAnalysis {
  const { originFrame, ...assessment } = parseModelJson<ErrorAssessment>(
    errorAssessmentSchema,
    raw,
  );
  return {
    ...assessment,
    origin: (originFrame !== null && stackFrames[originFrame]) || null,
    stackFrames,
  };
}
