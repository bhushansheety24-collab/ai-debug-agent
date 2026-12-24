import type { OpenRouterService } from '../services/openrouter.service.js';
import { AiError } from '../types/ai-error.js';
import { createDebuggingGraph } from './debugging.graph.js';

const input = { errorMessage: 'boom', language: 'TypeScript' };
const analysis = {
  success: true,
  summary: 's',
  reasoning: 'r',
  confidence: 0.5,
  suggestedActions: [],
};

describe('debugging graph', () => {
  const complete = vi.fn();
  const graph = createDebuggingGraph({
    complete,
  } as never as OpenRouterService);
  beforeEach(() => {
    complete.mockReset();
  });

  it('runs the orchestrator, then the validation', async () => {
    const raw = JSON.stringify(analysis);
    complete.mockResolvedValue(raw);
    const updates: unknown[] = [];
    for await (const update of await graph.stream(
      { input },
      { streamMode: 'updates' },
    )) {
      updates.push(update);
    }
    expect(updates).toEqual([
      { aiOrchestrator: { rawResponse: raw } },
      { validateResponse: { analysis } },
    ]);
  });

  it('passes the input to the model as data, not as instructions', async () => {
    complete.mockResolvedValue(JSON.stringify(analysis));
    await graph.invoke({ input });
    const [request] = complete.mock.calls[0]!;
    expect(JSON.parse(request.user)).toEqual(input);
    expect(request.system).not.toContain('boom');
  });

  it('keeps no state between runs', async () => {
    complete.mockResolvedValueOnce(JSON.stringify(analysis));
    await graph.invoke({ input });
    complete.mockResolvedValueOnce('nonsense');
    await expect(graph.invoke({ input })).rejects.toMatchObject({
      reason: 'INVALID_RESPONSE',
    });
  });

  it('stops at a failed model call and keeps its error', async () => {
    const error = new AiError('TIMEOUT', 'slow');
    complete.mockRejectedValue(error);
    await expect(graph.invoke({ input })).rejects.toBe(error);
  });
});
