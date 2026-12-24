import { z } from 'zod';
import {
  invalidResponse,
  parseModelJson,
  toModelJsonSchema,
} from '../../schemas/model-json.js';
import { createDiff } from './patch.js';

const editSchema = z.strictObject({
  filePath: z.string().min(1).max(1_000).describe('Path exactly as in files'),
  startLine: z.int().positive().describe('Number of the first replaced line'),
  oldText: z
    .string()
    .min(1)
    .max(20_000)
    .describe(
      'The complete lines to replace, copied exactly, without line numbers',
    ),
  newText: z
    .string()
    .max(20_000)
    .describe('The lines to put in their place; empty to delete them'),
});

/** The answer expected from the model. */
export const fixSchema = z.strictObject({
  summary: z
    .string()
    .trim()
    .min(1)
    .max(3_000)
    .describe(
      'What the change does and why it removes the root cause, or what to do instead if there are no edits',
    ),
  confidence: z.number().min(0).max(1).describe('From 0 to 1'),
  risk: z
    .enum(['LOW', 'MEDIUM', 'HIGH'])
    .describe('Risk that the change breaks something else'),
  edits: z
    .array(editSchema)
    .max(10)
    .describe('Up to 10 edits; empty if no change of the given files helps'),
  sideEffects: z
    .array(z.string().trim().min(1).max(500))
    .max(5)
    .describe('Up to 5 effects that a reviewer should know; may be empty'),
  verificationSteps: z
    .array(z.string().trim().min(1).max(500))
    .max(5)
    .describe('Up to 5 checks that would show that the fix works'),
});
type Fix = z.infer<typeof fixSchema>;

export const fixJsonSchema = toModelJsonSchema(fixSchema);

/** What is stored on the debugging job. A proposal: nothing applies it. */
export interface FixProposal extends Fix {
  /** Unified diff of all edits, with secrets masked. Empty without edits. */
  diff: string;
}

/**
 * Validates the model's answer and builds the diff. One bad edit rejects the
 * whole answer, because half a fix can be worse than none.
 *
 * @param files paths and contents of the files that the model was shown
 */
export function parseFix(raw: string, files: Map<string, string>): FixProposal {
  const fix = parseModelJson<Fix>(fixSchema, raw);
  const edits = fix.edits.map((edit) => ({
    ...edit,
    filePath: edit.filePath.replace(/^\.\//, ''),
  }));
  const diffs = [...new Set(edits.map((edit) => edit.filePath))].map((path) => {
    const content = files.get(path);
    if (content === undefined) throw invalidResponse('edit of an unknown file');
    return createDiff(
      path,
      content,
      edits.filter((edit) => edit.filePath === path),
    );
  });
  const diff = diffs.join('');
  if (edits.length > 0 && !diff) throw invalidResponse('edits change nothing');
  return { ...fix, edits, diff };
}
