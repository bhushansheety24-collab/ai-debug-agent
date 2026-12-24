import { execFileSync } from 'node:child_process';
import type { createGitRepository } from './git-fixture.js';

/**
 * Answers the requests to GitHub's API that DebugPilot makes, from a real Git
 * repository. `requests` lists the writes.
 */
export function fakeGitHub(
  directory: string,
  { git }: Pick<ReturnType<typeof createGitRepository>, 'git'>,
) {
  const requests: string[] = [];
  const pulls: { head: string; base: string; title: string; body: string }[] =
    [];
  const denied = new Map<string, number>();
  const run = (args: string[], input?: string, env = {}) =>
    execFileSync('git', args, {
      cwd: directory,
      input,
      env: { PATH: process.env['PATH'], ...IDENTITY, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  const text = (args: string[], input?: string, env = {}) =>
    run(args, input, env).toString().trim();

  const respond = (method: string, path: string, body: any): unknown => {
    const [route, query = ''] = path.split('?');
    const [, ...parts] = route!.split('/');
    const rest = decodeURIComponent(parts.slice(2).join('/'));
    if (method === 'GET') {
      if (route === '') {
        return {
          id: 7,
          name: 'demo',
          owner: { login: 'octo' },
          default_branch: 'main',
          private: false,
          visibility: 'public',
        };
      }
      if (route!.startsWith('/compare/')) {
        const [base, head] = decodeURIComponent(parts[1]!).split('...');
        return {
          ahead_by: Number(git('rev-list', '--count', `${base}..${head}`)),
        };
      }
      if (route!.startsWith('/git/ref/')) {
        return {
          object: { sha: git('rev-parse', '--verify', `refs/${rest}`) },
        };
      }
      if (route!.startsWith('/git/commits/')) {
        const [tree, ...parents] = git('show', '-s', '--format=%T %P', rest)
          .trim()
          .split(' ');
        return {
          tree: { sha: tree },
          parents: parents.map((sha) => ({ sha })),
        };
      }
      if (route!.startsWith('/git/trees/')) {
        const lines = git('ls-tree', rest).split('\n');
        return {
          tree: lines.map((line) => {
            const [info, name] = line.split('\t');
            const [mode, type, sha] = info!.split(' ');
            return { path: name, mode, type, sha };
          }),
        };
      }
      if (route!.startsWith('/git/blobs/')) {
        const content = run(['cat-file', 'blob', rest]).toString('base64');
        // GitHub wraps the lines.
        return { content: content.replace(/.{60}/g, '$&\n') };
      }
      if (route === '/pulls') {
        const head = new URLSearchParams(query).get('head');
        return pulls.filter((pull) => `octo:${pull.head}` === head);
      }
    } else {
      requests.push(route!);
      if (route === '/git/trees') {
        const env = { GIT_INDEX_FILE: `${directory}/.git/fake-index` };
        run(['read-tree', body.base_tree], undefined, env);
        for (const { path: file, mode, content } of body.tree) {
          const sha = text(['hash-object', '-w', '--stdin'], content);
          run(
            ['update-index', '--add', '--cacheinfo', `${mode},${sha},${file}`],
            undefined,
            env,
          );
        }
        return { sha: text(['write-tree'], undefined, env) };
      }
      if (route === '/git/commits') {
        const parents = body.parents.flatMap((sha: string) => ['-p', sha]);
        return {
          sha: text(['commit-tree', body.tree, ...parents], body.message),
        };
      }
      if (route === '/git/refs') {
        try {
          // Zeros: must not exist yet.
          run(['update-ref', body.ref, body.sha, '0'.repeat(40)]);
          return {};
        } catch {
          return 422;
        }
      }
      if (route === '/pulls') {
        if (pulls.some((pull) => pull.head === body.head)) return 422;
        const number = pulls.length + 1;
        const pull = {
          ...body,
          number,
          html_url: `https://github.com/octo/demo/pull/${number}`,
        };
        pulls.push(pull);
        return pull;
      }
    }
    return 404;
  };

  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const path = url.replace('https://api.github.com/repos/octo/demo', '');
    const method = init.method ?? 'GET';
    const status = denied.get(`${method} ${path.split('?')[0]}`);
    const body = init.body ? JSON.parse(init.body as string) : undefined;
    const result = status ?? respond(method, path, body);
    return typeof result === 'number'
      ? new Response('{}', { status: result })
      : new Response(JSON.stringify(result));
  };
  return { fetch, requests, pulls, denied };
}

const IDENTITY = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'Fake',
  GIT_AUTHOR_EMAIL: 'fake@example.com',
  GIT_COMMITTER_NAME: 'Fake',
  GIT_COMMITTER_EMAIL: 'fake@example.com',
};
