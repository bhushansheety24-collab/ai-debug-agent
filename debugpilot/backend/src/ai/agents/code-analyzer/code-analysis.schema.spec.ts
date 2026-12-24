import {
  codeFindingsJsonSchema,
  parseCodeFindings,
} from './code-analysis.schema.js';

const files = [{ path: 'src/user.ts', code: '1: a\n2: b\n...\n9: c\n...' }];
const finding = {
  filePath: 'src/user.ts',
  lineNumber: 2,
  issue: 'Missing null check',
  description: 'user may be undefined.',
  severity: 'HIGH',
  confidence: 0.9,
};
const answer = (...findings: object[]) =>
  JSON.stringify({ summary: 'One issue.', findings });

describe('parseCodeFindings', () => {
  it('accepts valid findings, with or without a line number', () => {
    const { lineNumber: _, ...withoutLine } = finding;
    expect(parseCodeFindings(answer(finding, withoutLine), files)).toEqual({
      summary: 'One issue.',
      findings: [finding, { ...finding, lineNumber: null }],
    });
    expect(parseCodeFindings(answer(), files).findings).toEqual([]);
  });

  it('removes line numbers that the model was not shown', () => {
    const lines = [9, 5, 99].map(
      (lineNumber) =>
        parseCodeFindings(answer({ ...finding, lineNumber }), files)
          .findings[0]!.lineNumber,
    );
    expect(lines).toEqual([9, null, null]);
  });

  it('drops findings about files that the model was not shown', () => {
    const other = { ...finding, filePath: '../../etc/passwd' };
    expect(parseCodeFindings(answer(other, finding), files).findings).toEqual([
      finding,
    ]);
    expect(() => parseCodeFindings(answer(other), files)).toThrow(
      expect.objectContaining({ reason: 'INVALID_RESPONSE' }),
    );
  });

  it.each([
    ['text', 'The code looks fine.'],
    ['a missing summary', '{"findings":[]}'],
    ['a missing field', answer({ ...finding, issue: undefined })],
    ['an unknown severity', answer({ ...finding, severity: 'BAD' })],
    ['confidence above 1', answer({ ...finding, confidence: 90 })],
    ['a fractional line', answer({ ...finding, lineNumber: 1.5 })],
    ['an unknown field', answer({ ...finding, patch: 'rm -rf /' })],
    ['too many findings', answer(...Array<object>(21).fill(finding))],
  ])('rejects %s', (_name, raw) => {
    expect(() => parseCodeFindings(raw, files)).toThrow(
      expect.objectContaining({ reason: 'INVALID_RESPONSE' }),
    );
  });

  it('requires every field of the model, as strict mode demands', () => {
    const { items } = (
      codeFindingsJsonSchema['properties'] as {
        findings: { items: { required: string[] } };
      }
    ).findings;
    expect(items.required.sort()).toEqual(Object.keys(finding).sort());
  });
});
