import { gitHubUrl, parseGitHubUrl } from './github-url.js';

describe('parseGitHubUrl', () => {
  it.each([
    ['https://github.com/nestjs/nest', 'nestjs', 'nest'],
    ['https://github.com/nestjs/nest/', 'nestjs', 'nest'],
    ['https://github.com/nestjs/nest.git', 'nestjs', 'nest'],
    ['https://GitHub.com/Some-Org/my_repo.js', 'Some-Org', 'my_repo.js'],
    ['https://github.com/a/.github', 'a', '.github'],
  ])('accepts %s', (url, owner, name) => {
    expect(parseGitHubUrl(url)).toEqual({ owner, name });
    expect(gitHubUrl({ owner, name })).toBe(
      `https://github.com/${owner}/${name}`,
    );
  });

  it.each([
    '',
    'nestjs/nest',
    'http://github.com/a/b',
    'git@github.com:a/b.git',
    'ssh://git@github.com/a/b',
    'file:///etc/passwd',
    'ext::sh -c id',
    'https://gitlab.com/a/b',
    'https://github.com.evil.com/a/b',
    'https://evil.com/github.com/a/b',
    'https://www.github.com/a/b',
    'https://user:token@github.com/a/b',
    'https://github.com@evil.com/a/b',
    'https://github.com:8443/a/b',
    'https://github.com/a',
    'https://github.com/a/b/tree/main',
    'https://github.com/a/b?x=1',
    'https://github.com/a/b#x',
    'https://github.com/a/..',
    'https://github.com/a/b.git.git',
    'https://github.com/-a/b',
    'https://github.com/a/b%2f..',
    'https://github.com/a/b\n',
    ' https://github.com/a/b',
    'https://github.com/a/$(id)',
    `https://github.com/a/${'b'.repeat(101)}`,
  ])('rejects %j', (url) => {
    expect(parseGitHubUrl(url)).toBeNull();
  });
});
