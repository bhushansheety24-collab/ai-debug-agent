import { StateSchema } from '@langchain/langgraph';
import { z } from 'zod';
import { aiAnalysisSchema } from '../schemas/ai-analysis.schema.js';
import { debugInputSchema } from '../schemas/debug-input.schema.js';

/** Shared by all nodes. Each node returns only the fields it changes. */
export const DebuggingState = new StateSchema({
  input: debugInputSchema,
  /** The model's answer, unchecked. Read it only to validate it. */
  rawResponse: z.string().optional(),
  /** Set only once the answer has been validated. */
  analysis: aiAnalysisSchema.optional(),
});

export type DebuggingStateValue = typeof DebuggingState.State;
export type DebuggingStateUpdate = typeof DebuggingState.Update;
