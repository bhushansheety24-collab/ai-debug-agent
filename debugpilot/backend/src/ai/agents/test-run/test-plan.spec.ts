import { tempWorkspace } from '../../../../test/temp-workspace.js';
import { planTests, projectFiles } from './test-plan.js';

const manifest = (test?: string) => JSON.stringify({ scripts: { test } });

describe('planTests', () => {
  it('uses the closest package.json with a test script', async () => {
    const root = tempWorkspace({
      'package.json': manifest('root tests'),
      'api/package.json': manifest('vitest'),
      'api/src/package.json': '{"type":"module"}',
      'web/package.json': manifest('echo "Error: no test specified" && exit 1'),
    });
    const plan = await planTests(root, ['README.md', 'api/src/a.ts']);
    expect(plan).toMatchObject({
      runtime: 'Node.js',
      directory: 'api',
      test: ['npm', 'test'],
      install: { directory: 'api' },
    });
    expect(plan.install!.command.slice(0, 2)).toEqual(['npm', 'install']);
    expect((await planTests(root, ['web/a.js'])).directory).toBe('.');
  });

  it('installs from the lock file, also one above the project', async () => {
    const root = tempWorkspace({
      'package-lock.json': '{}',
      'packages/a/package.json': manifest('jest'),
    });
    const plan = await planTests(root, ['packages/a/x.js']);
    expect(plan).toMatchObject({
      directory: 'packages/a',
      install: { directory: '.' },
    });
    expect(plan.install!.command.slice(0, 2)).toEqual(['npm', 'ci']);
    // Scripts would run repository code while the sandbox is online.
    expect(plan.install!.command).toContain('--ignore-scripts');
  });

  it('collects the requirements of a Python project', async () => {
    const root = tempWorkspace({
      'srv/requirements.txt': `# web
Flask==3.0.0  # pinned
uvicorn[standard]>=0.20,<1 ; python_version >= "3.8"
idna==3.7 \\
    --hash=sha256:abc \\
    --hash=sha256:def
`,
      'srv/requirements-dev.txt': '-r requirements.txt\nPyTest~=8.0\n',
      'srv/app/a.py': '',
    });
    const plan = await planTests(root, ['srv/app/a.py']);
    expect(plan).toMatchObject({
      runtime: 'Python',
      directory: 'srv',
      // Not in the project, where Python could import its files.
      install: { directory: null },
    });
    const { command } = plan.install!;
    expect(command).toContain('--only-binary=:all:');
    expect(command.slice(command.indexOf('--') + 1)).toEqual([
      'PyTest~=8.0',
      'Flask==3.0.0',
      'uvicorn[standard]>=0.20,<1 ; python_version >= "3.8"',
      'idna==3.7',
    ]);
  });

  it('adds pytest to a project without it', async () => {
    const plan = await planTests(tempWorkspace({ 'a.py': '' }), ['a.py']);
    expect(plan.directory).toBe('.');
    expect(plan.install!.command.at(-1)).toBe('pytest');
  });

  it.each([
    '-e .',
    '.',
    './lib',
    'git+https://github.com/a/b',
    'https://example.com/a.whl',
    'a @ https://example.com/a.whl',
    'a @ file:///etc',
    '--index-url https://example.com',
    '--no-binary :all:',
    '../../etc/passwd',
  ])('refuses the requirement %s', async (line) => {
    const root = tempWorkspace({ 'requirements.txt': line, 'a.py': '' });
    await expect(planTests(root, ['a.py'])).rejects.toThrow(/safely/);
  });

  it('refuses projects that it cannot test', async () => {
    const root = tempWorkspace({ 'package.json': '{broken', 'a.go': '' });
    await expect(planTests(root, ['a.js'])).rejects.toThrow(/no test script/);
    await expect(planTests(root, ['a.go'])).rejects.toThrow(/Only JavaScript/);
  });
});

describe('projectFiles', () => {
  it('leaves out secrets and what is not part of the project', async () => {
    const root = tempWorkspace({
      'a.js': '',
      '-x/b c.js': '',
      '.env': '',
      '.env.example': '',
      'api/.npmrc': '',
      '.git/config': '',
      'node_modules/a/index.js': '',
    });
    expect((await projectFiles(root)).sort()).toEqual([
      '-x/b c.js',
      '.env.example',
      'a.js',
    ]);
  });
});
