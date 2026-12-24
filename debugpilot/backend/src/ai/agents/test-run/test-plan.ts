import { readdir, readFile } from 'node:fs/promises';
import { extname, join, posix } from 'node:path';
import { isSensitiveFile, LANGUAGES } from '../../../checkout/scan-rules.js';
import { AnalysisError } from '../shared/analysis-agent.js';

export interface TestPlan {
  runtime: 'Node.js' | 'Python';
  image: string;
  /** Directory of the tested project, relative to the repository. */
  directory: string;
  /** Runs while the sandbox is online, so it must not run repository code. */
  install: { command: string[]; directory: string | null } | null;
  test: string[];
  /** Exit code of the test command if it found no tests. */
  noTestsExitCode: number | null;
  env: Record<string, string>;
}

const REQUIREMENTS = /^requirements[\w.-]*\.txt$/;
const PYTHON_PROJECT =
  /^(pyproject\.toml|setup\.(py|cfg)|pytest\.ini|tox\.ini)$/;
/** A package from PyPI. No options, paths or URLs, which could run code. */
const PLAIN_REQUIREMENT =
  /^[A-Za-z0-9][\w.-]*(\s*\[[\w.,\s-]*\])?\s*([(<>=!~][^;@/\\]*)?(;[^@/\\]*)?$/;
const NPM_PLACEHOLDER = /no test specified/;

/** Decides how to test the project that the changed files belong to. */
export async function planTests(
  workspace: string,
  changedFiles: string[],
): Promise<TestPlan> {
  const languageOf = (path: string) => LANGUAGES[extname(path).toLowerCase()];
  for (const path of changedFiles) {
    const language = languageOf(path);
    if (language === 'Python') return planPython(workspace, path);
    if (
      ['JavaScript', 'TypeScript', 'Svelte', 'Vue'].includes(language ?? '')
    ) {
      return planNode(workspace, path);
    }
  }
  throw new AnalysisError(
    'Only JavaScript, TypeScript and Python projects can be tested',
  );
}

async function planNode(workspace: string, path: string): Promise<TestPlan> {
  const directories = directoriesAbove(path);
  for (const directory of directories) {
    if (!(await hasTestScript(join(workspace, directory)))) continue;
    // In a monorepo, the lock file is in a directory above.
    for (const root of directories.slice(directories.indexOf(directory))) {
      if (
        (await namesIn(join(workspace, root))).includes('package-lock.json')
      ) {
        return nodePlan(directory, root, 'ci');
      }
    }
    return nodePlan(directory, directory, 'install');
  }
  throw noTests('its package.json has no test script');
}

function nodePlan(
  directory: string,
  installDirectory: string,
  command: 'ci' | 'install',
): TestPlan {
  return {
    runtime: 'Node.js',
    image: process.env['SANDBOX_NODE_IMAGE'] || 'node:22-slim',
    directory,
    install: {
      command: [
        'npm',
        command,
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        ...(command === 'install' ? ['--no-package-lock'] : []),
      ],
      directory: installDirectory,
    },
    test: ['npm', 'test'],
    noTestsExitCode: null,
    env: { npm_config_update_notifier: 'false' },
  };
}

async function planPython(workspace: string, path: string): Promise<TestPlan> {
  let directory = '.';
  for (const candidate of directoriesAbove(path)) {
    const names = await namesIn(join(workspace, candidate));
    if (names.some((n) => REQUIREMENTS.test(n) || PYTHON_PROJECT.test(n))) {
      directory = candidate;
      break;
    }
  }
  const requirements = await readRequirements(join(workspace, directory));
  return {
    runtime: 'Python',
    image: process.env['SANDBOX_PYTHON_IMAGE'] || 'python:3.12-slim',
    directory,
    install: {
      command: [
        'pip',
        'install',
        '--user',
        '--no-cache-dir',
        '--disable-pip-version-check',
        // Packages without a wheel would run their setup.py.
        '--only-binary=:all:',
        '--',
        // It also runs the tests of unittest.
        ...(requirements.some((r) => /^pytest\s*([[<>=!~;(]|$)/i.test(r))
          ? []
          : ['pytest']),
        ...requirements,
      ],
      // Outside the project, whose files Python could import.
      directory: null,
    },
    test: ['python', '-m', 'pytest', '-q'],
    noTestsExitCode: 5,
    env: { PYTHONDONTWRITEBYTECODE: '1' },
  };
}

/** Reads the requirements*.txt files, which are parsed here, never by pip. */
async function readRequirements(directory: string): Promise<string[]> {
  const requirements = new Set<string>();
  for (const name of await namesIn(directory)) {
    if (!REQUIREMENTS.test(name)) continue;
    const text = await readFile(join(directory, name), 'utf8');
    for (const line of text.replace(/\\\r?\n/g, ' ').split(/\r?\n/)) {
      const requirement = line
        .replace(/(^|\s)#.*$/, '')
        .replace(/\s--hash[= ]\S+/g, '')
        .trim();
      // Files that another file includes are read anyway.
      if (
        !requirement ||
        /^(-r|-c|--requirement|--constraint)\b/.test(requirement)
      ) {
        continue;
      }
      if (!PLAIN_REQUIREMENT.test(requirement)) {
        throw new AnalysisError(
          `${name} has an entry that is not a plain package from PyPI, which cannot be installed safely`,
        );
      }
      requirements.add(requirement);
    }
  }
  return [...requirements];
}

/** Lists what to copy: everything but Git's data and files with secrets. */
export async function projectFiles(workspace: string): Promise<string[]> {
  const files: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    for (const entry of await readdir(join(workspace, directory), {
      withFileTypes: true,
    })) {
      const path = posix.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!['.git', 'node_modules'].includes(entry.name)) await visit(path);
      } else if (entry.isFile() && !isSensitiveFile(entry.name)) {
        files.push(path);
      }
    }
  };
  await visit('.');
  return files;
}

export function noTests(reason: string): AnalysisError {
  return new AnalysisError(`The project has no tests to run: ${reason}`);
}

/** "a/b/c.js" is in "a/b", "a" and ".". */
function directoriesAbove(path: string): string[] {
  const directories: string[] = [];
  let directory = posix.dirname(path);
  while (directory !== '.') {
    directories.push(directory);
    directory = posix.dirname(directory);
  }
  return [...directories, '.'];
}

/** Regular files only. */
async function namesIn(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
}

async function hasTestScript(directory: string): Promise<boolean> {
  if (!(await namesIn(directory)).includes('package.json')) return false;
  try {
    const manifest = JSON.parse(
      await readFile(join(directory, 'package.json'), 'utf8'),
    ) as { scripts?: { test?: unknown } } | null;
    const script = manifest?.scripts?.test;
    return typeof script === 'string' && !NPM_PLACEHOLDER.test(script);
  } catch {
    return false;
  }
}
