import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { RepositoryScanner } from './repository-scanner.js';
import { isSensitiveFile } from './scan-rules.js';

describe('RepositoryScanner', () => {
  let root: string;
  const write = (files: Record<string, string>) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
  };
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'debugpilot-scan-'));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it('describes a repository with several projects', async () => {
    write({
      'web/package.json': JSON.stringify({
        dependencies: { react: '^19' },
        devDependencies: { vite: '^8' },
      }),
      'web/package-lock.json': '{}',
      'web/tsconfig.json': '{}',
      'web/vite.config.e2e.ts': 'export default {}',
      'web/src/pages/App.tsx': 'x'.repeat(500),
      'web/src/__tests__/App.test.tsx': 'x',
      'api/requirements.txt': '# flask\nDjango==5.0\npytest-cov\n',
      'api/shop/views.py': 'x'.repeat(100),
      'api/tests/test_views.py': 'x',
      'manage.py': 'x',
      'README.md': '# Demo',
    });
    await expect(new RepositoryScanner().scan(root)).resolves.toEqual({
      languages: [
        { name: 'TypeScript', files: 3, bytes: 518 },
        { name: 'Python', files: 3, bytes: 102 },
      ],
      frameworks: ['Django', 'React', 'Vite'],
      packageManagers: ['npm', 'pip'],
      configFiles: ['web/tsconfig.json', 'web/vite.config.e2e.ts'],
      sourceDirectories: ['.', 'api', 'web', 'web/src'],
      testDirectories: ['api/tests', 'web/src/__tests__'],
      dependencyManifests: ['api/requirements.txt', 'web/package.json'],
      filesScanned: 11,
      skipped: { oversized: 0, sensitive: 0 },
      truncated: false,
    });
  });

  it('ignores generated directories at any depth', async () => {
    const ignored = ['node_modules', '.git', 'dist', 'build', 'coverage'];
    for (const name of [...ignored, '.next']) {
      write({ [`${name}/a.js`]: 'x', [`packages/p/${name}/a.js`]: 'x' });
    }
    write({ 'src/index.js': 'x' });
    const scan = await new RepositoryScanner().scan(root);
    expect(scan.filesScanned).toBe(1);
    expect(scan.sourceDirectories).toEqual(['src']);
  });

  it('counts sensitive files without naming them', async () => {
    write({
      '.env': 'KEY=hunter2',
      'certs/a.pem': 'x',
      '.env.example': 'KEY=',
    });
    const scan = await new RepositoryScanner().scan(root);
    expect(scan.skipped.sensitive).toBe(2);
    expect(scan.configFiles).toEqual(['.env.example']);
    expect(JSON.stringify(scan)).not.toMatch(/hunter2|a\.pem|"\.env"/);
  });

  it.each(['.env', '.env.production', 'prod.env', 'id_rsa', '.npmrc', 'x.KEY'])(
    'treats %s as sensitive',
    (name) => expect(isSensitiveFile(name)).toBe(true),
  );

  it('does not follow symlinks', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'debugpilot-outside-'));
    writeFileSync(
      join(outside, 'package.json'),
      '{"dependencies":{"vue":"3"}}',
    );
    symlinkSync(outside, join(root, 'dir'));
    symlinkSync(join(outside, 'package.json'), join(root, 'package.json'));
    symlinkSync('.', join(root, 'loop'));
    const scan = await new RepositoryScanner().scan(root);
    rmSync(outside, { recursive: true });
    expect(scan.filesScanned).toBe(0);
    expect(scan.frameworks).toEqual([]);
  });

  it('respects the file size and file count limits', async () => {
    vi.stubEnv('MAX_SCAN_FILE_KB', '1');
    vi.stubEnv('MAX_REPOSITORY_FILES', '3');
    write({ 'a.js': 'x'.repeat(2000), 'b.js': 'x', 'c.js': 'x', 'd.js': 'x' });
    const scan = await new RepositoryScanner().scan(root);
    expect(scan.languages).toEqual([
      { name: 'JavaScript', files: 2, bytes: 2 },
    ]);
    expect(scan.skipped.oversized).toBe(1);
    expect(scan.filesScanned).toBe(3);
    expect(scan.truncated).toBe(true);
  });

  it('survives malformed manifests and empty repositories', async () => {
    await expect(new RepositoryScanner().scan(root)).resolves.toMatchObject({
      filesScanned: 0,
      languages: [],
    });
    write({
      'package.json': '{ nope',
      'a/package.json': 'null',
      'b/package.json': '{"dependencies":"react"}',
    });
    const scan = await new RepositoryScanner().scan(root);
    expect(scan.frameworks).toEqual([]);
    expect(scan.dependencyManifests).toHaveLength(3);
  });
});
