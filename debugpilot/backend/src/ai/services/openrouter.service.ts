import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { intFromEnv } from '../../common/env.js';
import { AiError } from '../types/ai-error.js';

const API_URL = 'https://openrouter.ai/api/v1/chat/completions';
const MAX_ATTEMPTS = 3;
/** Bounds the cost of one request. Includes any hidden reasoning tokens. */
const MAX_COMPLETION_TOKENS = 8_000;
/** Rate limited or overloaded: no answer was produced, so none is paid for. */
const RETRYABLE_STATUSES = new Set([429, 502, 503, 529]);

export interface CompletionRequest {
  system: string;
  user: string;
  /** JSON Schema that models with structured output support will follow. */
  responseSchema: { name: string; schema: Record<string, unknown> };
}

// Only what is used; everything else OpenRouter sends is ignored.
const errorSchema = z.object({
  code: z.number().optional().catch(undefined),
  message: z.string().catch('no message'),
});
const responseSchema = z.object({
  error: errorSchema.nullish(),
  choices: z
    .array(
      z.object({
        error: errorSchema.nullish(),
        finish_reason: z.string().nullish(),
        message: z.object({ content: z.string().nullish() }).optional(),
      }),
    )
    .optional(),
  usage: z
    .object({ prompt_tokens: z.number(), completion_tokens: z.number() })
    .optional()
    .catch(undefined),
});

/** Sends chat completions to OpenRouter. Reusable by any graph node. */
@Injectable()
export class OpenRouterService {
  private readonly logger = new Logger(OpenRouterService.name);
  private readonly timeoutMs =
    intFromEnv('OPENROUTER_TIMEOUT_SECONDS', 60) * 1000;

  /**
   * Returns the model's answer as text, which the caller must validate. Always
   * rejects with an AiError. The timeout covers all attempts together.
   */
  async complete(request: CompletionRequest): Promise<string> {
    const apiKey = process.env['OPENROUTER_API_KEY']?.trim();
    const model = process.env['OPENROUTER_MODEL']?.trim();
    if (!apiKey || !model) {
      throw new AiError('NOT_CONFIGURED', 'The AI service is not configured', {
        detail: `${apiKey ? 'OPENROUTER_MODEL' : 'OPENROUTER_API_KEY'} is not set`,
      });
    }

    const deadline = Date.now() + this.timeoutMs;
    const signal = AbortSignal.timeout(this.timeoutMs);
    try {
      for (let attempt = 1; ; attempt++) {
        const result = await this.send(request, apiKey, model, signal);
        if ('content' in result) return result.content;

        const { error, status } = result;
        const delayMs =
          error.retryAfter === undefined
            ? 1_000 * 2 ** (attempt - 1)
            : error.retryAfter * 1_000;
        if (
          !isRetryable(status, error.retryAfter) ||
          attempt === MAX_ATTEMPTS ||
          Date.now() + delayMs >= deadline
        ) {
          throw error;
        }
        this.logger.warn(
          `Attempt ${attempt}/${MAX_ATTEMPTS} failed (${error.detail}); retrying in ${delayMs}ms`,
        );
        await sleep(delayMs, undefined, { signal });
      }
    } catch (error) {
      if (error instanceof AiError) throw error;
      if (signal.aborted) {
        throw new AiError('TIMEOUT', 'The AI service took too long to answer', {
          detail: `no answer within ${this.timeoutMs}ms`,
        });
      }
      const { cause, message } = error as Error;
      throw new AiError('UNAVAILABLE', 'The AI service is unavailable', {
        detail: clean(cause instanceof Error ? cause.message : message, apiKey),
      });
    }
  }

  private async send(
    { system, user, responseSchema: { name, schema } }: CompletionRequest,
    apiKey: string,
    model: string,
    signal: AbortSignal,
  ): Promise<{ content: string } | { error: AiError; status: number }> {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        max_completion_tokens: MAX_COMPLETION_TOKENS,
        response_format: {
          type: 'json_schema',
          json_schema: { name, strict: true, schema },
        },
      }),
      signal,
      // Never pass the key on to another host.
      redirect: 'error',
    });
    const text = await response.text();
    const parsed = responseSchema.safeParse(parseJson(text));
    const body = parsed.success ? parsed.data : undefined;

    const choice = body?.choices?.[0];
    // OpenRouter also reports failures of the model with status 200, at the top
    // level or next to a partial answer.
    const failure = body?.error ?? choice?.error;
    if (!response.ok || failure) {
      const status = response.ok ? (failure?.code ?? 502) : response.status;
      const message = clean(failure?.message ?? 'no message', apiKey);
      return {
        status,
        error: toAiError(
          status,
          `status ${status}: ${message}`,
          parseRetryAfter(response.headers.get('retry-after')),
        ),
      };
    }

    const content = choice?.message?.content;
    if (choice?.finish_reason === 'error') {
      throw new AiError('UNAVAILABLE', 'The AI service is unavailable', {
        detail: 'the model stopped with an error',
      });
    }
    // "length" and "content_filter" leave an incomplete answer.
    if (
      !content ||
      ['length', 'content_filter'].includes(choice?.finish_reason ?? '')
    ) {
      throw new AiError(
        'INVALID_RESPONSE',
        'The AI service returned an unusable answer',
        {
          detail: choice
            ? `no complete answer, finish reason ${clean(String(choice.finish_reason), apiKey)}`
            : 'unexpected response format',
        },
      );
    }
    if (body?.usage) {
      const { prompt_tokens, completion_tokens } = body.usage;
      this.logger.log(
        `${model} used ${prompt_tokens} input and ${completion_tokens} output tokens`,
      );
    }
    return { content };
  }
}

function isRetryable(status: number, retryAfter?: number): boolean {
  // A 402 with Retry-After means that running requests fill the spending
  // budget for a moment. Without it, credit is missing.
  return (
    RETRYABLE_STATUSES.has(status) ||
    (status === 402 && retryAfter !== undefined)
  );
}

function toAiError(
  status: number,
  detail: string,
  retryAfter: number | undefined,
): AiError {
  if (status === 429) {
    return new AiError(
      'RATE_LIMITED',
      'The AI service is rate limited; try again later',
      { detail, retryAfter },
    );
  }
  if (status === 408 || status === 504 || status === 524) {
    return new AiError('TIMEOUT', 'The AI service took too long to answer', {
      detail,
    });
  }
  // Includes a rejected key (401), missing credit (402) and an unknown model
  // (400 or 404). Clients cannot act on those; the log says which it is.
  return new AiError('UNAVAILABLE', 'The AI service is unavailable', {
    detail,
    retryAfter,
  });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Reads both forms of the header: seconds, or a date. */
function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = /^\d+$/.test(value)
    ? Number(value)
    : Math.ceil((Date.parse(value) - Date.now()) / 1_000);
  return Number.isFinite(seconds) ? Math.max(seconds, 0) : undefined;
}

/** Makes text from outside fit for one log line, without the API key. */
function clean(text: string, apiKey: string): string {
  return text
    .replaceAll(apiKey, '***')
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .slice(0, 300);
}
