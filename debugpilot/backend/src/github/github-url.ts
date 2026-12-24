export interface GitHubRepositoryRef {
  owner: string;
  name: string;
}

// Matched against the raw string, so there is no parser to disagree with: only
// https, only github.com, no credentials, port, query, fragment or extra path.
const GITHUB_URL =
  /^https:\/\/github\.com\/([a-z0-9][a-z0-9_-]{0,38})\/([a-z0-9._-]{1,100}?)(?:\.git)?\/?$/i;

/** Returns null unless the URL is exactly a GitHub repository's HTTPS URL. */
export function parseGitHubUrl(url: string): GitHubRepositoryRef | null {
  const [, owner, name] = GITHUB_URL.exec(url) ?? [];
  if (!owner || !name) return null;
  if (name === '.' || name === '..' || /\.git$/i.test(name)) return null;
  return { owner, name };
}

export function gitHubUrl({ owner, name }: GitHubRepositoryRef): string {
  return `https://github.com/${owner}/${name}`;
}
