import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { Logger } from '@nestjs/common';
import { DEFAULT_MODELS, OpenRouterService } from './openrouter.service.js';

const KEY = 'sk-or-test-key';
const request = {
  system: 'system prompt',
  user: 'user input',
  responseSchema: { name: 'demo', schema: { type: 'object' } },
};
/** The events of an answer, split into two parts. */
const answer = (content: string, finish_reason: string | null = 'stop') => {
  const events = [
    { choices: [{ delta: { content: content.slice(0, 2) } }] },
    { choices: [{ delta: { content: content.slice(2) }, finish_reason }] },
    { choices: [], usage: { prompt_tokens: 1, completion_tokens: 2 } },
  ];
  return `: OPENROUTER PROCESSING\n\n${events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')}data: [DONE]\n\n`;
};
const event = (data: object) => `data: ${JSON.stringify(data)}\n\n`;

describe('OpenRouterService', () => {
  const fetchMock = vi.fn<typeof fetch>();
  const respond = (
    body: unknown,
    status = 200,
    headers: Record<string, string> = {},
  ) =>
    fetchMock.mockImplementationOnce(
      async () =>
        new Response(typeof body === 'string' ? body : JSON.stringify(body), {
          status,
          headers,
        }),
    );
  /** Sends each part after its delay in ms, then stays silent. */
  const stream = (...parts: [number, string][]) =>
    fetchMock.mockImplementationOnce(async (_url, init) => {
      let timers: NodeJS.Timeout[] = [];
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          timers = parts.map(([delay, text]) =>
            setTimeout(
              () => controller.enqueue(new TextEncoder().encode(text)),
              delay,
            ),
          );
          init!.signal!.addEventListener('abort', () => {
            timers.forEach(clearTimeout);
            controller.error(init!.signal!.reason);
          });
        },
      });
      return new Response(body);
    });
  const usedModels = () =>
    fetchMock.mock.calls.map(
      ([, init]) =>
        (JSON.parse(init?.body as string) as { model: string }).model,
    );
  const error = (code: number, message = 'why') => ({
    error: { code, message },
  });
  const complete = () => new OpenRouterService().complete(request);
  const warn = vi.spyOn(Logger.prototype, 'warn');

  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => {
    fetchMock.mockReset();
    warn.mockClear();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('OPENROUTER_API_KEY', KEY);
    vi.stubEnv('OPENROUTER_MODEL', 'vendor/model');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('sends the prompt, model and schema and returns the answer', async () => {
    respond(answer('hello'));
    await expect(complete()).resolves.toBe('hello');

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(init?.headers).toMatchObject({ Authorization: `Bearer ${KEY}` });
    expect(JSON.parse(init?.body as string)).toMatchObject({
      model: 'vendor/model',
      stream: true,
      messages: [
        { role: 'system', content: 'system prompt' },
        { role: 'user', content: 'user input' },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'demo', strict: true, schema: { type: 'object' } },
      },
    });
  });

  it('reports a missing API key without sending anything', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', ' ');
    await expect(complete()).rejects.toMatchObject({
      reason: 'NOT_CONFIGURED',
      detail: 'OPENROUTER_API_KEY is not set',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses only free models by default', async () => {
    vi.stubEnv('OPENROUTER_MODEL', '');
    for (const status of [429, 404, 503]) respond(error(status), status);
    respond(answer('hello'));
    await expect(complete()).resolves.toBe('hello');
    expect(usedModels()).toEqual(DEFAULT_MODELS);
    for (const model of DEFAULT_MODELS) {
      expect(model).toMatch(/:free$|^openrouter\/free$/);
    }
  });

  describe('with several models', () => {
    beforeEach(() => {
      vi.stubEnv('OPENROUTER_MODEL', 'a/one, b/two');
      vi.stubEnv('OPENROUTER_SWITCH_SECONDS', '1');
    });

    it('switches when a model never responds', async () => {
      fetchMock.mockImplementationOnce(
        (_url, init) =>
          new Promise((_resolve, reject) =>
            init!.signal!.addEventListener('abort', () =>
              reject(init!.signal!.reason as Error),
            ),
          ),
      );
      respond(answer('hello'));
      const startedAt = Date.now();
      await expect(complete()).resolves.toBe('hello');
      expect(Date.now() - startedAt).toBeLessThan(1_500);
      expect(usedModels()).toEqual(['a/one', 'b/two']);
    });

    it('switches when a model only sends keep-alive comments', async () => {
      stream([0, ': PROCESSING\n\n'], [600, ': PROCESSING\n\n']);
      respond(answer('hello'));
      await expect(complete()).resolves.toBe('hello');
    });

    it('discards the partial answer of a model that goes silent', async () => {
      stream([0, event({ choices: [{ delta: { content: 'partial' } }] })]);
      respond(answer('hello'));
      await expect(complete()).resolves.toBe('hello');
    });

    it('stays with a slow model that keeps answering', async () => {
      const part = (content: string) =>
        event({ choices: [{ delta: { content } }] });
      stream(
        [0, part('a')],
        [600, part('b')],
        [1_200, part('c')],
        [
          1_800,
          `${event({ choices: [{ finish_reason: 'stop' }] })}data: [DONE]\n`,
        ],
      );
      await expect(complete()).resolves.toBe('abc');
      expect(fetchMock).toHaveBeenCalledOnce();
    });

    it('switches after a truncated answer or a network error', async () => {
      respond(answer('{"succ', 'length'));
      respond(answer('hello'));
      await expect(complete()).resolves.toBe('hello');
      fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
      respond(answer('hello'));
      await expect(complete()).resolves.toBe('hello');
    });

    it('does not try other models with a rejected key', async () => {
      respond(error(401), 401);
      await expect(complete()).rejects.toMatchObject({ reason: 'UNAVAILABLE' });
      expect(fetchMock).toHaveBeenCalledOnce();
    });

    it('fails once every model has failed', async () => {
      respond(error(404), 404);
      respond(error(404), 404);
      await expect(complete()).rejects.toMatchObject({ reason: 'UNAVAILABLE' });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  it.each([
    [400, 'UNAVAILABLE'],
    [401, 'UNAVAILABLE'],
    [402, 'UNAVAILABLE'],
    [404, 'UNAVAILABLE'],
    [408, 'TIMEOUT'],
    [500, 'UNAVAILABLE'],
    [524, 'TIMEOUT'],
  ])('reports status %i as %s without retrying', async (status, reason) => {
    respond(error(status), status);
    await expect(complete()).rejects.toMatchObject({
      reason,
      detail: `status ${status}: why`,
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('retries when rate limited or overloaded, then succeeds', async () => {
    respond(error(429), 429, { 'Retry-After': '0' });
    respond(error(402), 402, { 'Retry-After': '0' });
    respond(answer('hello'));
    await expect(complete()).resolves.toBe('hello');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('retries an overload reported without JSON', async () => {
    respond('<html>', 503, { 'Retry-After': '0' });
    respond(answer('hello'));
    await expect(complete()).resolves.toBe('hello');
  });

  it('gives up after three rate-limited attempts', async () => {
    for (let i = 0; i < 4; i++) {
      respond(error(429), 429, { 'Retry-After': '0' });
    }
    await expect(complete()).rejects.toMatchObject({ reason: 'RATE_LIMITED' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does not wait for a retry beyond the timeout', async () => {
    respond(error(429), 429, { 'Retry-After': '3600' });
    await expect(complete()).rejects.toMatchObject({
      reason: 'RATE_LIMITED',
      retryAfter: 3600,
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('recognises errors sent with status 200', async () => {
    respond(event(error(401)));
    await expect(complete()).rejects.toMatchObject({ reason: 'UNAVAILABLE' });
    respond(event({ choices: [{ ...error(400), delta: { content: 'x' } }] }));
    await expect(complete()).rejects.toMatchObject({
      reason: 'UNAVAILABLE',
      detail: 'status 400: why',
    });
    respond(answer('partial', 'error'));
    await expect(complete()).rejects.toMatchObject({ reason: 'UNAVAILABLE' });
  });

  it.each([
    ['text that is not JSON', 'oops'],
    ['no choices', event({ choices: [] })],
    ['no content', answer('')],
    ['an answer that breaks off', answer('{"success":', null)],
    ['a truncated answer', answer('{"success":', 'length')],
    ['a filtered answer', answer('x', 'content_filter')],
  ])('rejects %s', async (_name, body) => {
    respond(body);
    await expect(complete()).rejects.toMatchObject({
      reason: 'INVALID_RESPONSE',
    });
  });

  it('times out while waiting for the response', async () => {
    vi.stubEnv('OPENROUTER_TIMEOUT_SECONDS', '1');
    fetchMock.mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) =>
          init!.signal!.addEventListener('abort', () =>
            reject(init!.signal!.reason as Error),
          ),
        ),
    );
    await expect(complete()).rejects.toMatchObject({ reason: 'TIMEOUT' });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('lets a request set its own time limit', async () => {
    stream([0, event({ choices: [{ delta: { content: 'a' } }] })]);
    const startedAt = Date.now();
    await expect(
      new OpenRouterService().complete({ ...request, timeoutMs: 200 }),
    ).rejects.toMatchObject({
      reason: 'TIMEOUT',
      detail: 'no complete answer within 200ms',
    });
    expect(Date.now() - startedAt).toBeLessThan(1_000);
  });

  it('keeps its time limit when garbage is collected meanwhile', async () => {
    vi.stubEnv('OPENROUTER_TIMEOUT_SECONDS', '1');
    // A real connection, because the signal must reach it.
    const closed = vi.fn();
    const server = createServer((incoming, response) => {
      incoming.resume();
      const timer = setInterval(() => {
        response.write(event({ choices: [{ delta: { content: 'a' } }] }));
      }, 100);
      response.on('close', () => {
        clearInterval(timer);
        closed();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    vi.unstubAllGlobals();
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) =>
      realFetch(`http://127.0.0.1:${port}`, init),
    );
    setFlagsFromString('--expose-gc');
    const collect = setInterval(runInNewContext('gc') as () => void, 50);
    try {
      const startedAt = Date.now();
      await expect(complete()).rejects.toMatchObject({ reason: 'TIMEOUT' });
      expect(Date.now() - startedAt).toBeLessThan(2_000);
      await vi.waitFor(() => expect(closed).toHaveBeenCalled());
    } finally {
      clearInterval(collect);
      server.closeAllConnections();
      server.close();
    }
  });

  it('never reveals the API key in errors or logs', async () => {
    const leak = `bad key ${KEY}\nforged log line`;
    fetchMock.mockRejectedValueOnce(
      new TypeError('fetch failed', { cause: new Error(leak) }),
    );
    await expect(complete()).rejects.toMatchObject({
      reason: 'UNAVAILABLE',
      message: 'The AI service is unavailable',
      detail: 'bad key *** forged log line',
    });

    respond(error(503, leak), 503, { 'Retry-After': '0' });
    respond(error(401, leak), 401);
    await expect(complete()).rejects.toMatchObject({
      detail: 'status 401: bad key *** forged log line',
    });
    expect(warn).toHaveBeenCalledOnce();
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(KEY);
  });
});
