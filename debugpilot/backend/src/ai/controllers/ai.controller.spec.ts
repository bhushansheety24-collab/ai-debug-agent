import { Logger, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { configureApp } from '../../app.setup.js';
import { AiModule } from '../ai.module.js';
import { AiAnalysisService } from '../services/ai-analysis.service.js';

const KEY = 'sk-or-test-key';
const analysis = {
  success: true,
  summary: 'user is undefined',
  reasoning: 'It is read before it is loaded.',
  confidence: 0.9,
  suggestedActions: ['Load the user first'],
};

// The whole AI module over HTTP. Only the request to OpenRouter is mocked.
describe('POST /api/v1/ai/analyze', () => {
  let app: INestApplication<App>;
  const fetchMock = vi.fn<typeof fetch>();
  const errorLog = vi.spyOn(Logger.prototype, 'error');
  const infoLog = vi.spyOn(Logger.prototype, 'log');
  const analyze = (body: object) =>
    request(app.getHttpServer()).post('/api/v1/ai/analyze').send(body);
  const reply = (content: string) =>
    fetchMock.mockResolvedValue(
      new Response(
        `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\n`,
      ),
    );

  beforeAll(async () => {
    Logger.overrideLogger(false);
    const moduleRef = await Test.createTestingModule({
      imports: [AiModule],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  });
  beforeEach(() => {
    fetchMock.mockReset();
    errorLog.mockClear();
    infoLog.mockClear();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('OPENROUTER_API_KEY', KEY);
    vi.stubEnv('OPENROUTER_MODEL', 'vendor/model');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  afterAll(() => app.close());

  it('returns the validated analysis and logs the duration', async () => {
    reply(JSON.stringify(analysis));
    await analyze({
      errorMessage: 'TypeError: private detail',
      codeSnippet: 'user.name',
      language: 'TypeScript',
    })
      .expect(200)
      .expect(analysis);
    const logged = JSON.stringify(infoLog.mock.calls);
    expect(logged).toMatch(/Analysis completed in \d+ms/);
    expect(logged).not.toMatch(/private detail|user\.name/);
  });

  it('needs only an error message', async () => {
    reply(JSON.stringify(analysis));
    await analyze({ errorMessage: 'boom' }).expect(200);
  });

  it.each([
    ['an empty body', {}],
    ['a blank errorMessage', { errorMessage: ' ' }],
    ['a non-string errorMessage', { errorMessage: 5 }],
    ['an oversized errorMessage', { errorMessage: 'x'.repeat(20_001) }],
    ['a null codeSnippet', { errorMessage: 'x', codeSnippet: null }],
    ['a non-string codeSnippet', { errorMessage: 'x', codeSnippet: {} }],
    [
      'an oversized codeSnippet',
      { errorMessage: 'x', codeSnippet: 'x'.repeat(50_001) },
    ],
    ['an oversized language', { errorMessage: 'x', language: 'x'.repeat(51) }],
    ['an unknown property', { errorMessage: 'x', model: 'expensive' }],
  ])('rejects %s without calling the model', async (_name, body) => {
    await analyze(body).expect(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 503 when no API key is set', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', '');
    await analyze({ errorMessage: 'boom' }).expect(503).expect({
      statusCode: 503,
      error: 'NOT_CONFIGURED',
      message: 'The AI service is not configured',
    });
    expect(errorLog.mock.calls[0]?.[0]).toMatch(
      /failed after \d+ms, NOT_CONFIGURED: OPENROUTER_API_KEY is not set/,
    );
  });

  it('answers 502 without repeating a malformed AI response', async () => {
    reply('{"summary":"hunter2"}');
    await analyze({ errorMessage: 'boom' }).expect(502).expect({
      statusCode: 502,
      error: 'INVALID_RESPONSE',
      message: 'The AI service returned an unusable answer',
    });
    expect(JSON.stringify(errorLog.mock.calls)).not.toMatch('hunter2');
  });

  it('answers 503 with Retry-After when rate limited', async () => {
    fetchMock.mockResolvedValue(
      new Response('{}', { status: 429, headers: { 'Retry-After': '120' } }),
    );
    const response = await analyze({ errorMessage: 'boom' }).expect(503);
    expect(response.headers['retry-after']).toBe('120');
    expect(response.body.error).toBe('RATE_LIMITED');
  });

  it('answers 504 when the model takes too long', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 504 }));
    await analyze({ errorMessage: 'boom' }).expect(504);
  });

  it('hides unexpected errors', async () => {
    vi.spyOn(app.get(AiAnalysisService), 'analyze').mockRejectedValueOnce(
      new Error('secret at /srv/app.js:1'),
    );
    await analyze({ errorMessage: 'boom' })
      .expect(500)
      .expect({ statusCode: 500, message: 'Internal server error' });
  });
});
