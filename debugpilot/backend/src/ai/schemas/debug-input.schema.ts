import { z } from 'zod';

export const debugInputSchema = z.object({
  errorMessage: z.string(),
  codeSnippet: z.string().optional(),
  language: z.string().optional(),
});

export type DebugInput = z.infer<typeof debugInputSchema>;
