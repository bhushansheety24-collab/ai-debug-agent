import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { intFromEnv } from '../../common/env.js';
import { AiError } from '../types/ai-error.js';

const API_URL = 'https://openrouter.ai/api/v1/chat/completions';
/**
 * Used unless OPENROUTER_MODEL is set. All are free. The last one lets
 * OpenRouter pick any free model, in case the others are gone or busy.
 */
export const DEFAULT_MODELS = [
  'nvidia/nemotron-3.5-super-vl:free',
  'z-ai/glm-5.3:free',
  'google/gemma-4-31b-it:free',
  'openrouter/free',
];
const MIN_ATTEMPTS = 3;
/** Bounds the cost of one request. Includes any hidden reasoning tokens. */
const MAX_COMPLETION_TOKENS = 8_000;
/** Rate limited or overloaded: no answer was produced, so none is paid for. */
const RETRYABLE_STATUSES = new Set([429, 502, 503, 529]);

export interface CompletionRequest {
  system: string;
  user: string;
  /** JSON Schema that models with structured output support will follow. */
  responseSchema: { name: string; schema: Record<string, unknown> };
  /** Limit for all models together, instead of OPENROUTER_TIMEOUT_SECONDS. */
  timeoutMs?: number;
}

// Only what is used; everything else OpenRouter sends is ignored.
const errorSchema = z.object({
  code: z.number().optional().catch(undefined),
  message: z.string().catch('no message'),
});
/** One event of the streamed answer, or the body of an error response. */
const eventSchema = z.object({
  model: z.string().optional().catch(undefined),
  error: errorSchema.nullish(),
  choices: z
    .array(
      z.object({
        error: errorSchema.nullish(),
        finish_reason: z.string().nullish(),
        delta: z.object({ content: z.string().nullish() }).nullish(),
      }),
    )
    .optional(),
  usage: z
    .object({ prompt_tokens: z.number(), completion_tokens: z.number() })
    .nullish()
    .catch(undefined),
});

/** A failed attempt. Without a status, the request itself went wrong. */
interface Failure {
  error: AiError;
  status?: number;
}

/** Sends chat completions to OpenRouter. Reusable by any graph node. */
@Injectable()
export class OpenRouterService {
  private readonly logger = new Logger(OpenRouterService.name);
  private readonly timeoutMs =
    intFromEnv('OPENROUTER_TIMEOUT_SECONDS', 60) * 1000;
  private readonly switchMs = intFromEnv('OPENROUTER_SWITCH_SECONDS', 5) * 1000;

  /**
   * Returns the answer of the first model that gives a complete one, as text
   * that the caller must validate. Moves on to the next model when one fails or
   * goes silent. Always rejects with an AiError.
   */
  async complete(request: CompletionRequest): Promise<string> {
    const apiKey = process.env['OPENROUTER_API_KEY']?.trim();
    if (!apiKey) {
      throw new AiError('NOT_CONFIGURED', 'The AI service is not configured', {
        detail: 'OPENROUTER_API_KEY is not set',
      });
    }
    const models = configuredModels();
    const attempts = Math.max(MIN_ATTEMPTS, models.length);
    const deadline = Date.now() + (request.timeoutMs ?? this.timeoutMs);

    for (let attempt = 1; ; attempt++) {
      const model = models[(attempt - 1) % models.length]!;
      const result = await this.attempt(request, apiKey, model, deadline);
      if ('content' in result) return result.content;

      const { error, status } = result;
      // A rejected key is rejected for every model.
      if (Date.now() >= deadline || status === 401) throw error;
      let delayMs = 0;
      if (attempt >= models.length) {
        // Every model has failed. Waiting helps only with temporary limits.
        delayMs =
          error.retryAfter === undefined
            ? 1_000 * 2 ** (attempt - models.length)
            : error.retryAfter * 1_000;
        if (
          !isRetryable(status, error.retryAfter) ||
          attempt === attempts ||
          Date.now() + delayMs >= deadline
        ) {
          throw error;
        }
      }
      const next = models[attempt % models.length]!;
      this.logger.warn(
        `${model} failed (${error.detail}); trying ${next}${delayMs ? ` in ${delayMs}ms` : ''}`,
      );
      if (delayMs) await sleep(delayMs);
    }
  }

  /** Asks one model, giving up once it sends nothing for switchMs. */
  private async attempt(
    request: CompletionRequest,
    apiKey: string,
    model: string,
    deadline: number,
  ): Promise<{ content: string } | Failure> {
    // fetch and AbortSignal.any() hold signals so weakly that garbage collection
    // can make them miss an abort. So the limits are enforced here as well.
    const abort = new AbortController();
    const aborted = new Promise<never>((_resolve, reject) => {
      abort.signal.addEventListener('abort', () =>
        reject(new Error('Aborted')),
      );
    });
    aborted.catch(() => {});
    let timeout: string | undefined;
    const stop = (reason: string) => {
      timeout ??= reason;
      abort.abort();
    };
    const silence = setTimeout(
      () => stop(`no response for ${this.switchMs}ms`),
      this.switchMs,
    );
    const total = setTimeout(
      () =>
        stop(
          `no complete answer within ${request.timeoutMs ?? this.timeoutMs}ms`,
        ),
      deadline - Date.now(),
    );
    try {
      return await Promise.race([
        this.send(request, apiKey, model, abort.signal, () =>
          silence.refresh(),
        ),
        aborted,
      ]);
    } catch (error) {
      if (error instanceof AiError) return { error };
      if (timeout) {
        return {
          error: new AiError(
            'TIMEOUT',
            'The AI service took too long to answer',
            { detail: timeout },
          ),
        };
      }
      const { cause, message } = error as Error;
      return {
        error: new AiError('UNAVAILABLE', 'The AI service is unavailable', {
          detail: clean(
            cause instanceof Error ? cause.message : message,
            apiKey,
          ),
        }),
      };
    } finally {
      clearTimeout(silence);
      clearTimeout(total);
      // Closes the connection if the answer was abandoned half-way.
      abort.abort();
    }
  }

  private async send(
    { system, user, responseSchema: { name, schema } }: CompletionRequest,
    apiKey: string,
    model: string,
    signal: AbortSignal,
    onActivity: () => void,
  ): Promise<{ content: string } | Failure> {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        // Shows early whether the model is answering at all.
        stream: true,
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
    const failed = (
      status: number,
      error?: z.infer<typeof errorSchema> | null,
    ): Failure => ({
      status,
      error: toAiError(
        status,
        `status ${status}: ${clean(error?.message ?? 'no message', apiKey)}`,
        parseRetryAfter(response.headers.get('retry-after')),
      ),
    });
    if (!response.ok) {
      return failed(response.status, parseEvent(await response.text())?.error);
    }

    let content = '';
    let finishReason: string | undefined;
    for await (const data of readEvents(response, signal)) {
      onActivity();
      if (data === '[DONE]') break;
      const event = parseEvent(data);
      const choice = event?.choices?.[0];
      // Once a model has started, its failures arrive with status 200.
      const error = event?.error ?? choice?.error;
      if (error) return failed(error.code ?? 502, error);
      content += choice?.delta?.content ?? '';
      finishReason = choice?.finish_reason ?? finishReason;
      if (event?.usage) {
        const { prompt_tokens, completion_tokens } = event.usage;
        this.logger.log(
          `${clean(event.model ?? model, apiKey)} used ${prompt_tokens} input and ${completion_tokens} output tokens`,
        );
      }
    }
    if (finishReason === 'error') return failed(502);
    // "length", "content_filter" or no reason at all: the answer is incomplete.
    if (!content || finishReason !== 'stop') {
      throw new AiError(
        'INVALID_RESPONSE',
        'The AI service returned an unusable answer',
        {
          detail: `no complete answer, finish reason ${clean(finishReason ?? 'missing', apiKey)}`,
        },
      );
    }
    return { content };
  }
}

/** Models in order of preference. */
function configuredModels(): string[] {
  const models = (process.env['OPENROUTER_MODEL'] ?? '')
    .split(',')
    .map((model) => model.trim())
    .filter(Boolean);
  return models.length > 0 ? models : DEFAULT_MODELS;
}

/**
 * Yields the data of each server-sent event. Comments, which OpenRouter sends
 * while a model is still silent, are skipped.
 */
async function* readEvents(
  { body }: Response,
  signal: AbortSignal,
): AsyncGenerator<string> {
  if (!body) return;
  const reader = body.getReader();
  // Closes the connection, also when the answer is abandoned half-way.
  signal.addEventListener('abort', () => void reader.cancel().catch(() => {}));
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop()!;
    for (const line of lines) {
      if (line.startsWith('data:')) yield line.slice(5).trim();
    }
  }
}

function isRetryable(status: number | undefined, retryAfter?: number): boolean {
  // A 402 with Retry-After means that running requests fill the spending
  // budget for a moment. Without it, credit is missing.
  return (
    (status !== undefined && RETRYABLE_STATUSES.has(status)) ||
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

function parseEvent(text: string): z.infer<typeof eventSchema> | undefined {
  try {
    return eventSchema.parse(JSON.parse(text));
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
