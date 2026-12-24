import { invalidResponse } from '../../schemas/model-json.js';
import { redactSecrets } from '../shared/redact-secrets.js';

export interface Edit {
  filePath: string;
  startLine: number;
  oldText: string;
  newText: string;
}

/** A line with its line break, which the last line of a file may lack. */
interface DiffLine {
  sign: ' ' | '-' | '+';
  text: string;
}
interface Replacement {
  /** Index of the first replaced line. */
  start: number;
  oldLines: string[];
  newLines: string[];
}

const CONTEXT_LINES = 3;
const MAX_EDIT_LINES = 500;
/** Could make code look different to a reviewer than to a compiler. */
const DECEPTIVE = /(?![\t\n\f\r])\p{Cc}|[\u202a-\u202e\u2066-\u2069]/u;

/**
 * Builds a unified diff for `git apply` from a model's edits of one file. The
 * replaced lines must exist, so an edit of imagined code throws an AiError.
 *
 * Secrets in the diff are masked, so where one is close to a change, the diff is
 * for reading only. An edit that would change such a line is refused.
 */
export function createDiff(
  filePath: string,
  content: string,
  edits: Edit[],
): string {
  // A line break in a file name could forge parts of the diff.
  if (DECEPTIVE.test(filePath) || /[\t\r\n]/.test(filePath)) {
    throw invalidResponse('unsupported file name');
  }
  const diff = compareFile(content, edits);
  return diff.every(({ sign }) => sign === ' ') ? '' : format(filePath, diff);
}

/** Returns the content with the edits. Secrets in it stay as they are. */
export function applyEdits(content: string, edits: Edit[]): string {
  const lines = splitContent(content);
  let index = 0;
  return compareFile(content, edits)
    .map(({ sign, text }) => {
      if (sign === '+') return text;
      const line = lines[index++]!;
      return sign === '-' ? '' : line;
    })
    .join('');
}

/** Returns all lines of a file, with secrets masked. */
function compareFile(content: string, edits: Edit[]): DiffLine[] {
  // Compares with what the model was shown.
  const lines = splitContent(redactSecrets(content));
  const replacements = edits
    .map((edit) => locate(edit, lines))
    .sort((a, b) => a.start - b.start);

  const diff: DiffLine[] = [];
  let next = 0;
  for (const { start, oldLines, newLines } of replacements) {
    if (start < next) throw invalidResponse('overlapping edits');
    diff.push(...unchanged(lines.slice(next, start)));
    diff.push(...compare(oldLines, newLines));
    next = start + oldLines.length;
  }
  diff.push(...unchanged(lines.slice(next)));

  const changes = diff.filter(({ sign }) => sign !== ' ');
  if (changes.some(({ text }) => text.includes('[REDACTED]'))) {
    throw invalidResponse('an edit changes a line with a secret');
  }
  if (changes.some(({ sign, text }) => sign === '+' && DECEPTIVE.test(text))) {
    throw invalidResponse('an edit adds invisible characters');
  }
  return diff;
}

/** Splits after each line break. */
function splitContent(content: string): string[] {
  return content.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function locate(edit: Edit, lines: string[]): Replacement {
  const wanted = splitLines(edit.oldText);
  const added = edit.newText === '' ? [] : splitLines(edit.newText);
  if (Math.max(wanted.length, added.length) > MAX_EDIT_LINES) {
    throw invalidResponse('an edit is too long');
  }
  const matches: number[] = [];
  for (let start = 0; start + wanted.length <= lines.length; start++) {
    if (wanted.every((line, i) => sameText(line, lines[start + i]!))) {
      matches.push(start);
    }
  }
  // Models count lines badly, so the number only decides between equal places.
  const start =
    matches.length === 1
      ? matches[0]
      : matches.find((match) => match === edit.startLine - 1);
  if (start === undefined) {
    throw invalidResponse(
      matches.length === 0
        ? 'an edit replaces lines that do not exist'
        : 'an edit fits several places',
    );
  }
  const oldLines = lines.slice(start, start + wanted.length);
  const lineBreak = lines[0]!.endsWith('\r\n') ? '\r\n' : '\n';
  const newLines = added.map((line) => line + lineBreak);
  if (newLines.length > 0 && !oldLines.at(-1)!.endsWith('\n')) {
    newLines[newLines.length - 1] = added.at(-1)!;
  }
  return { start, oldLines, newLines };
}

/** A line break at the end does not start another line. */
function splitLines(text: string): string[] {
  return text.replace(/\r?\n$/, '').split(/\r?\n/);
}

function sameText(a: string, b: string): boolean {
  return a.trimEnd() === b.trimEnd();
}

function unchanged(lines: string[]): DiffLine[] {
  return lines.map((text) => ({ sign: ' ', text }));
}

/** Keeps the longest common subsequence of lines unchanged. */
function compare(before: string[], after: string[]): DiffLine[] {
  const same = (i: number, j: number) =>
    sameText(before[i]!, after[j]!) &&
    before[i]!.endsWith('\n') === after[j]!.endsWith('\n');
  // common[i][j]: length for the lines from i and j on.
  const common = Array.from({ length: before.length + 1 }, () =>
    Array.from({ length: after.length + 1 }, () => 0),
  );
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      common[i]![j] = same(i, j)
        ? common[i + 1]![j + 1]! + 1
        : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }
  const diff: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && same(i, j)) {
      diff.push({ sign: ' ', text: before[i++]! });
      j++;
    } else if (
      j === after.length ||
      (i < before.length && common[i + 1]![j]! >= common[i]![j + 1]!)
    ) {
      diff.push({ sign: '-', text: before[i++]! });
    } else {
      diff.push({ sign: '+', text: after[j++]! });
    }
  }
  return diff;
}

function format(filePath: string, diff: DiffLine[]): string {
  const hunks: { start: number; end: number }[] = [];
  diff.forEach(({ sign }, index) => {
    if (sign === ' ') return;
    const start = Math.max(0, index - CONTEXT_LINES);
    const end = Math.min(diff.length, index + CONTEXT_LINES + 1);
    const last = hunks.at(-1);
    if (last && start <= last.end) last.end = end;
    else hunks.push({ start, end });
  });

  const count = (from: number, to: number, other: '-' | '+') =>
    diff.slice(from, to).filter(({ sign }) => sign !== other).length;
  const range = (start: number, end: number, other: '-' | '+') => {
    const length = count(start, end, other);
    const before = count(0, start, other);
    return `${length === 0 ? before : before + 1},${length}`;
  };
  // Like git, which marks the end of a name with spaces by a tab.
  const name = filePath.includes(' ') ? `${filePath}\t` : filePath;
  return [
    `--- a/${name}\n+++ b/${name}\n`,
    ...hunks.map(
      ({ start, end }) =>
        `@@ -${range(start, end, '+')} +${range(start, end, '-')} @@\n` +
        diff
          .slice(start, end)
          .map(
            ({ sign, text }) =>
              sign +
              text +
              (text.endsWith('\n') ? '' : '\n\\ No newline at end of file\n'),
          )
          .join(''),
    ),
  ].join('');
}
