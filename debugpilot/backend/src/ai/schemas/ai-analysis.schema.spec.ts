import { aiAnalysisJsonSchema, parseAiAnalysis } from './ai-analysis.schema.js';

const valid = {
  success: true,
  summary: 'user is undefined',
  reasoning: 'The property is read before the request finishes.',
  confidence: 0.8,
  suggestedActions: ['Check that user is loaded'],
};

describe('parseAiAnalysis', () => {
  it('accepts a valid answer, also inside a code fence', () => {
    const json = JSON.stringify(valid, null, 2);
    expect(parseAiAnalysis(json)).toEqual(valid);
    expect(parseAiAnalysis(`\`\`\`json\n${json}\n\`\`\`\n`)).toEqual(valid);
  });

  it.each([
    ['empty text', ''],
    ['prose', 'The bug is on line 3.'],
    ['prose around JSON', `Sure! ${JSON.stringify(valid)}`],
    ['truncated JSON', JSON.stringify(valid).slice(0, -5)],
    ['null', 'null'],
    ['an array', JSON.stringify([valid])],
    ['a missing field', JSON.stringify({ ...valid, reasoning: undefined })],
    ['a wrong type', JSON.stringify({ ...valid, confidence: '0.8' })],
    ['confidence above 1', JSON.stringify({ ...valid, confidence: 80 })],
    ['a blank summary', JSON.stringify({ ...valid, summary: ' ' })],
    ['an unknown field', JSON.stringify({ ...valid, command: 'rm -rf /' })],
    [
      'a non-string action',
      JSON.stringify({ ...valid, suggestedActions: [1] }),
    ],
    [
      'too many actions',
      JSON.stringify({ ...valid, suggestedActions: Array(11).fill('x') }),
    ],
  ])('rejects %s', (_name, raw) => {
    expect(() => parseAiAnalysis(raw)).toThrow(
      expect.objectContaining({ reason: 'INVALID_RESPONSE' }),
    );
  });

  it('names the broken fields but not their values', () => {
    expect(() =>
      parseAiAnalysis(JSON.stringify({ ...valid, confidence: 'hunter2' })),
    ).toThrow(expect.objectContaining({ detail: 'confidence (invalid_type)' }));
  });
});

it('gives providers a JSON Schema without unsupported limits', () => {
  expect(aiAnalysisJsonSchema).toMatchObject({
    type: 'object',
    additionalProperties: false,
    required: Object.keys(valid),
  });
  expect(JSON.stringify(aiAnalysisJsonSchema)).not.toMatch(
    /\$schema|"(min|max)/,
  );
});
