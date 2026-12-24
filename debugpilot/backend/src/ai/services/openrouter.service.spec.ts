import { Logger } from '@nestjs/common';
import { OpenRouterService } from './openrouter.service.js';

const KEY = 'sk-or-test-key';
const request = {
  system: 'system prompt',
  user: 'user input',
  responseSchema: { name: 'demo', schema: { type: 'object' } },
};
const answer = (content: unknown, finish_reason = 'stop') => ({
  choices: [{ finish_reason, message: { content } }],
  usage: { prompt_tokens: 1, completion_tokens: 2 },
});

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

  it.each(['OPENROUTER_API_KEY', 'OPENROUTER_MODEL'])(
    'reports a missing %s without sending anything',
    async (name) => {
      vi.stubEnv(name, ' ');
      await expect(complete()).rejects.toMatchObject({
        reason: 'NOT_CONFIGURED',
        detail: `${name} is not set`,
      });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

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
    respond(error(401));
    await expect(complete()).rejects.toMatchObject({ reason: 'UNAVAILABLE' });
    respond({ choices: [{ ...error(400), message: { content: 'partial' } }] });
    await expect(complete()).rejects.toMatchObject({
      reason: 'UNAVAILABLE',
      detail: 'status 400: why',
    });
    respond(answer('partial', 'error'));
    await expect(complete()).rejects.toMatchObject({ reason: 'UNAVAILABLE' });
  });

  it.each([
    ['text that is not JSON', 'oops'],
    ['no choices', { choices: [] }],
    ['no content', answer(null)],
    ['content of a wrong type', answer({ a: 1 })],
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
