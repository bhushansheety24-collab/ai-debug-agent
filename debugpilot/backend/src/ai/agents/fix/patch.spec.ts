import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempWorkspace } from '../../../../test/temp-workspace.js';
import { applyEdits, createDiff } from './patch.js';

const edit = (startLine: number, oldText: string, newText: string) => ({
  filePath: 'a.js',
  startLine,
  oldText,
  newText,
});
const numbered = (count: number) =>
  Array.from({ length: count }, (_, i) => `line ${i + 1}\n`).join('');

/** Applies the diff with Git, the reference for the format. */
function apply(content: string, diff: string, path = 'a.js'): string {
  const root = tempWorkspace({ [path]: content });
  execFileSync('git', ['apply', '--whitespace=nowarn', '-'], {
    cwd: root,
    input: diff,
  });
  return readFileSync(join(root, path), 'utf8');
}

describe('createDiff', () => {
  it('writes a minimal unified diff', () => {
    const content = numbered(20);
    const diff = createDiff('a.js', content, [
      edit(15, 'line 15\nline 16\nline 17', 'line 15\nnew\nline 17'),
      edit(2, 'line 2', 'line 2\ninserted'),
    ]);
    expect(diff).toBe(`--- a/a.js
+++ b/a.js
@@ -1,5 +1,6 @@
 line 1
 line 2
+inserted
 line 3
 line 4
 line 5
@@ -13,7 +14,7 @@
 line 13
 line 14
 line 15
-line 16
+new
 line 17
 line 18
 line 19
`);
    expect(apply(content, diff)).toBe(
      content
        .replace('line 2\n', 'line 2\ninserted\n')
        .replace('line 16', 'new'),
    );
  });

  it.each([
    ['a deletion', 'a\nb\nc\n', edit(2, 'b', ''), 'a\nc\n'],
    ['a blank line', 'a\nb\n', edit(2, 'b', '\n'), 'a\n\n'],
    ['everything', 'a\nb\n', edit(1, 'a\nb', 'x'), 'x\n'],
    ['no line break at the end', 'a\nb', edit(2, 'b', 'c'), 'a\nc'],
    ['a line after it', 'a\nb', edit(2, 'b', 'b\nc'), 'a\nb\nc'],
    ['the deleted last line', 'a\nb', edit(2, 'b', ''), 'a\n'],
    [
      'Windows line breaks',
      'a\r\nb\r\n',
      edit(2, 'b', 'c\nd'),
      'a\r\nc\r\nd\r\n',
    ],
    [
      'spaces that were left out',
      'a\nb  \nc\n',
      edit(2, 'b\nc', 'b\nd'),
      'a\nb  \nd\n',
    ],
    ['a trailing line break', 'a\nb\n', edit(1, 'a\n', 'c\n'), 'c\nb\n'],
  ])('handles %s', (_name, before, change, after) => {
    expect(apply(before, createDiff('a.js', before, [change]))).toBe(after);
  });

  it('handles spaces in the file name', () => {
    const diff = createDiff('my dir/a b.js', 'a\n', [edit(1, 'a', 'b')]);
    expect(apply('a\n', diff, 'my dir/a b.js')).toBe('b\n');
  });

  it('matches random edits as Git applies them', () => {
    let seed = 7;
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
    const words = (count: number) =>
      Array.from({ length: count }, () => `w${random(4)}`);
    for (let round = 0; round < 40; round++) {
      const lines = words(1 + random(25));
      const end = random(2) ? '\n' : '';
      const start = random(lines.length);
      const length = 1 + random(lines.length - start);
      const added = words(1 + random(6));
      const content = lines.join('\n') + end;
      const edits = [
        edit(
          start + 1,
          lines.slice(start, start + length).join('\n'),
          added.join('\n'),
        ),
      ];
      const diff = createDiff('a.js', content, edits);
      const expected =
        lines.toSpliced(start, length, ...added).join('\n') + end;
      expect(diff ? apply(content, diff) : content).toBe(expected);
      expect(applyEdits(content, edits)).toBe(expected);
    }
  });

  it('finds a wrong line number, but not one of several places', () => {
    expect(createDiff('a.js', 'a\nb\n', [edit(9, 'b', 'c')])).toContain('+c');
    const content = 'x\na\nx\n';
    expect(
      apply(content, createDiff('a.js', content, [edit(3, 'x', 'y')])),
    ).toBe('x\na\ny\n');
    expect(() => createDiff('a.js', content, [edit(2, 'x', 'y')])).toThrow(
      expect.objectContaining({ detail: 'an edit fits several places' }),
    );
  });

  it.each([
    ['lines that do not exist', [edit(1, 'imagined', 'x')]],
    ['part of a line', [edit(1, 'cons', 'x')]],
    ['overlapping lines', [edit(1, 'const a;\nb', 'x'), edit(2, 'b', 'y')]],
    ['a hidden direction change', [edit(2, 'b', 'c \u202e')]],
    ['a masked line', [edit(3, "password = '[REDACTED]'", 'x')]],
    ['a mask as code', [edit(2, 'b', "key = '[REDACTED]'")]],
  ])('refuses %s', (_name, edits) => {
    expect(() =>
      createDiff('a.js', "const a;\nb\npassword = 'hunter2'\n", edits),
    ).toThrow(expect.objectContaining({ reason: 'INVALID_RESPONSE' }));
  });

  it('refuses a file name that could forge a diff', () => {
    expect(() =>
      createDiff('a\n+++ b/x.js', 'a\n', [edit(1, 'a', 'b')]),
    ).toThrow();
  });

  it('masks secrets next to a change', () => {
    const diff = createDiff('a.js', "password = 'hunter2'\nb\n", [
      edit(2, 'b', 'c'),
    ]);
    expect(diff).toContain(" password = '[REDACTED]'\n-b\n+c\n");
  });

  it('keeps secrets in the file, also between edited lines', () => {
    const content = "a\r\npassword = 'hunter2'\r\nb\r\nend";
    expect(
      applyEdits(content, [
        edit(
          1,
          "a\npassword = '[REDACTED]'\nb",
          "x\npassword = '[REDACTED]'\ny",
        ),
      ]),
    ).toBe("x\r\npassword = 'hunter2'\r\ny\r\nend");
  });

  it('is empty if nothing changes', () => {
    expect(createDiff('a.js', 'a\n', [edit(1, 'a', 'a')])).toBe('');
  });
});
