import { z } from 'zod';
import { AiError } from '../types/ai-error.js';

/**
 * JSON Schema to send to a model. Length and range limits are left out because
 * several providers reject them; parseModelJson enforces them afterwards.
 */
export function toModelJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const jsonSchema: Record<string, unknown> = z.toJSONSchema(schema, {
    override: ({ jsonSchema: node }) => {
      delete node.minLength;
      delete node.maxLength;
      delete node.minimum;
      delete node.maximum;
      delete node.exclusiveMinimum;
      delete node.maxItems;
      delete node.default;
    },
  });
  delete jsonSchema['$schema'];
  return jsonSchema;
}

/**
 * Accepts only a complete JSON value that matches the schema, optionally inside
 * one Markdown code fence, which some models always add. Otherwise throws an
 * AiError.
 */
export function parseModelJson<T>(schema: z.ZodType<T>, raw: string): T {
  const text = raw.trim();
  const json = /^```(?:json)?\s*\n([\s\S]*)\n\s*```$/i.exec(text)?.[1] ?? text;
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw invalidResponse('not valid JSON');
  }
  const result = schema.safeParse(value);
  if (!result.success) {
    // Field names and rules only: values are the model's and may be anything.
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join('.') || 'object'} (${issue.code})`,
    );
    throw invalidResponse(problems.slice(0, 10).join(', '));
  }
  return result.data;
}

/** The detail is logged, so it must not contain the model's text. */
export function invalidResponse(detail: string): AiError {
  return new AiError(
    'INVALID_RESPONSE',
    'The AI service returned an unusable answer',
    { detail },
  );
}
