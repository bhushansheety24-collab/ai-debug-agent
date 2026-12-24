import { z } from 'zod';
import { parseModelJson, toModelJsonSchema } from './model-json.js';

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

export const aiAnalysisJsonSchema = toModelJsonSchema(aiAnalysisSchema);

export function parseAiAnalysis(raw: string): AiAnalysis {
  return parseModelJson(aiAnalysisSchema, raw);
}
