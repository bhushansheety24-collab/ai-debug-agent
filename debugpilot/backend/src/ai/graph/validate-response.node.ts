import { parseAiAnalysis } from '../schemas/ai-analysis.schema.js';
import type {
  DebuggingStateUpdate,
  DebuggingStateValue,
} from './debugging.state.js';

/** Throws an AiError, which ends the run, if the answer is malformed. */
export function validateResponseNode({
  rawResponse,
}: DebuggingStateValue): DebuggingStateUpdate {
  return { analysis: parseAiAnalysis(rawResponse ?? '') };
}
