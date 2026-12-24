import { findErrorClues } from './error-clues.js';

describe('findErrorClues', () => {
  it('reads a Node.js stack trace, without third-party frames', () => {
    const clues =
      findErrorClues(`TypeError: Cannot read properties of undefined (reading 'email')
    at UserService.sendWelcome (/app/src/users/user.service.ts:42:18)
    at Layer.handle (/app/node_modules/express/lib/router/layer.js:95:5)
    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)`);
    expect(clues.files).toEqual([
      { path: '/app/src/users/user.service.ts', line: 42 },
    ]);
    expect(clues.identifiers).toEqual(
      expect.arrayContaining(['email', 'UserService', 'sendWelcome']),
    );
    expect(clues.identifiers).not.toContain('Layer');
    expect(clues.identifiers).not.toContain('undefined');
  });

  it.each([
    ['File "/srv/app/views.py", line 12, in show', '/srv/app/views.py', 12],
    ['src/a.ts(7,3): error TS2322: nope', 'src/a.ts', 7],
    ['at com.x.Main.run(Main.java:31)', 'Main.java', 31],
    ['C:\\work\\src\\a.cs:line 9', 'C:/work/src/a.cs', 9],
    ['./cmd/main.go:5:2: undefined: foo', 'cmd/main.go', 5],
    ['PHP Fatal error in /www/index.php on line 8', '/www/index.php', 8],
  ])('reads %s', (error, path, line) => {
    const files = findErrorClues(error).files;
    expect(files).toHaveLength(1);
    expect(files[0]!.line).toBe(line);
    expect(path.endsWith(files[0]!.path.replace(/^\//, ''))).toBe(true);
  });

  it('keeps messages the code may contain', () => {
    expect(findErrorClues('Error: Invoice total mismatch').phrases).toEqual([
      'Invoice total mismatch',
    ]);
  });

  it('handles a hostile message quickly', () => {
    const startedAt = Date.now();
    for (const text of ['a.', 'a/', "'a", 'at a.', 'aB_', 'Error ', '(']) {
      findErrorClues(text.repeat(20_000 / text.length));
    }
    expect(Date.now() - startedAt).toBeLessThan(2_000);
  });
});
