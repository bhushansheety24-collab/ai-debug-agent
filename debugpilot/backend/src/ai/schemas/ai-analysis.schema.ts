import { z } from 'zod';
import { AiError } from '../types/ai-error.js';

/** The answer expected from the model, and the API's response. */
export const aiAnalysisSchema = z.strictObject({
  success: z
    .boolean()
    .describe('Whether the input was sufficient to find a likely cause'),
  summary: z
    .string()
    .trim()
    .min(1)
    .max(1_000)
    .describe('The likely cause in one or two sentences'),
  reasoning: z
    .string()
    .trim()
    .min(1)
    .max(10_000)
    .describe('How the evidence supports the summary'),
  confidence: z
    .number()
    .min(0)
    .max(1)
    .describe('Confidence in the summary, from 0 to 1'),
  suggestedActions: z
    .array(z.string().trim().min(1).max(1_000))
    .max(10)
    .describe('Up to 10 concrete next steps, most useful first'),
});

export type AiAnalysis = z.infer<typeof aiAnalysisSchema>;

/**
 * JSON Schema sent to the model. Length and range limits are left out because
 * several providers reject them; aiAnalysisSchema enforces them afterwards.
 */
export const aiAnalysisJsonSchema: Record<string, unknown> = z.toJSONSchema(
  aiAnalysisSchema,
  {
    override: ({ jsonSchema }) => {
      delete jsonSchema.minLength;
      delete jsonSchema.maxLength;
      delete jsonSchema.minimum;
      delete jsonSchema.maximum;
      delete jsonSchema.maxItems;
    },
  },
);
delete aiAnalysisJsonSchema['$schema'];

/**
 * Accepts only a complete JSON object that matches the schema, optionally
 * inside one Markdown code fence, which some models always add.
 */
export function parseAiAnalysis(raw: string): AiAnalysis {
  const text = raw.trim();
  const json = /^```(?:json)?\s*\n([\s\S]*)\n\s*```$/i.exec(text)?.[1] ?? text;
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw invalidResponse('not valid JSON');
  }
  const result = aiAnalysisSchema.safeParse(value);
  if (!result.success) {
    // Field names and rules only: values are the model's and may be anything.
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join('.') || 'object'} (${issue.code})`,
    );
    throw invalidResponse(problems.slice(0, 10).join(', '));
  }
  return result.data;
}

function invalidResponse(detail: string): AiError {
  return new AiError(
    'INVALID_RESPONSE',
    'The AI service returned an unusable answer',
    { detail },
  );
}
