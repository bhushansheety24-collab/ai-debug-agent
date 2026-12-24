import { tempWorkspace } from '../../../../test/temp-workspace.js';
import { RelevantFilesService } from './relevant-files.service.js';
import { WorkspaceReader } from './workspace-reader.js';

const metadata = {
  languages: ['TypeScript'],
  frameworks: [],
  sourceDirectories: ['src'],
  testDirectories: ['test'],
};
const service = new RelevantFilesService(new WorkspaceReader());
const find = (files: Record<string, string>, error: string) =>
  service.find(tempWorkspace(files), error, metadata);
const pathsOf = async (files: Record<string, string>, error: string) =>
  (await find(files, error)).map((file) => file.path);

describe('RelevantFilesService', () => {
  it('puts the file of the stack trace first, then what it imports', async () => {
    const files = await find(
      {
        'src/user.ts':
          "import { db } from './db.js';\nexport function show() {\n  return db.user.name;\n}\n",
        'src/db.ts': 'export const db = {};',
        'src/unrelated.ts': 'export const x = 1;',
      },
      'TypeError: boom\n    at show (/app/src/user.ts:3:18)',
    );
    expect(files).toEqual([
      {
        path: 'src/user.ts',
        lineCount: 5,
        imports: ['./db.js'],
        functions: [{ name: 'show', line: 2 }],
        code: "1: import { db } from './db.js';\n2: export function show() {\n3:   return db.user.name;\n4: }\n5: ",
      },
      expect.objectContaining({ path: 'src/db.ts' }),
    ]);
  });

  it('finds files by a name or a message in the error', async () => {
    const files = {
      'src/cart.ts': 'export function applyDiscount() {}',
      'src/pay.ts': "throw new Error('Card was declined');",
      'src/other.ts': 'export const x = 1;',
      'src/user-list.ts': 'export default 1;',
    };
    expect(await pathsOf(files, 'applyDiscount is not a function')).toEqual([
      'src/cart.ts',
    ]);
    expect(await pathsOf(files, 'Error: Card was declined')).toEqual([
      'src/pay.ts',
    ]);
    expect(await pathsOf(files, 'UserList crashed')).toEqual([
      'src/user-list.ts',
    ]);
  });

  it('prefers source code to its tests', async () => {
    expect(
      await pathsOf(
        {
          'test/a.ts': 'function applyDiscount() {}',
          'src/z.ts': 'function applyDiscount() {}',
        },
        'applyDiscount failed',
      ),
    ).toEqual(['src/z.ts', 'test/a.ts']);
  });

  it('distinguishes files of the same name by their path', async () => {
    const files = {
      'index.js': 'a',
      'src/index.js': 'b',
      'src/api/index.js': 'c',
    };
    expect(await pathsOf(files, 'at /app/src/api/index.js:1:1')).toEqual([
      'src/api/index.js',
    ]);
  });

  it('traces compiled output back to its source', async () => {
    expect(
      await pathsOf({ 'src/user.ts': 'x' }, 'at show (/app/dist/user.js:9:1)'),
    ).toEqual(['src/user.ts']);
  });

  it('falls back to entry points for a vague error', async () => {
    const files = { 'src/main.ts': 'x', 'src/deep/util.ts': 'x' };
    expect(await pathsOf(files, 'it broke')).toEqual(['src/main.ts']);
  });

  it('never selects ignored, sensitive, unsupported or outside files', async () => {
    const error = `Error: hunter2 is bad
      at a (/app/node_modules/pkg/index.js:1:1)
      at b (/app/.env:1:1)
      at c (/app/README.md:1:1)
      at d (/app/dist/bundle.js:1:1)
      at e (../../../../etc/profile.sh:1:1)
      at f (/etc/profile.sh:1:1)`;
    expect(
      await pathsOf(
        {
          'node_modules/pkg/index.js': 'hunter2 is bad',
          '.env': 'hunter2 is bad',
          'README.md': 'hunter2 is bad',
          'dist/bundle.js': 'hunter2 is bad',
        },
        error,
      ),
    ).toEqual([]);
  });

  it('masks secrets in the code', async () => {
    const [file] = await find(
      { 'src/main.ts': 'const password = "hunter2hunter2";' },
      'broken',
    );
    expect(file!.code).toBe('1: const password = "[REDACTED]";');
  });

  it('shows only the relevant parts of a long file', async () => {
    const lines = Array.from({ length: 1_000 }, (_, i) => `// line ${i + 1}`);
    lines[479] = 'function broken() {';
    const [file] = await find(
      { 'src/long.ts': lines.join('\n') },
      'at broken (src/long.ts:500:1)',
    );
    expect(file!.lineCount).toBe(1_000);
    expect(file!.code).toMatch(/^1: \/\/ line 1\n/);
    expect(file!.code).toContain('\n...\n');
    expect(file!.code).toContain('\n480: function broken() {\n');
    expect(file!.code).toContain('\n500: ');
    expect(file!.code).not.toContain('\n600: ');
  });

  it('limits the number of files and the amount of code', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 20 }, (_, i) => [
        `src/f${i}.ts`,
        `applyDiscount();\n${`// ${'x'.repeat(200)}\n`.repeat(150)}`,
      ]),
    );
    const found = await find(files, 'applyDiscount failed');
    expect(found.length).toBeLessThanOrEqual(8);
    expect(found.reduce((sum, f) => sum + f.code.length, 0)).toBeLessThan(
      51_000,
    );
  });
});
