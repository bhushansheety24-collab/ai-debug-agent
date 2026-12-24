import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Total size of the files below a directory, without following symlinks. Files
 * that disappear meanwhile are ignored, so it can run while Git is working.
 */
export async function directorySize(directory: string): Promise<number> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(
    ignoreMissing(() => []),
  );
  let total = 0;
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      total += await directorySize(path);
    } else {
      total += await lstat(path).then(
        (stats) => stats.size,
        ignoreMissing(() => 0),
      );
    }
  }
  return total;
}

function ignoreMissing<T>(fallback: () => T) {
  return (error: NodeJS.ErrnoException): T => {
    if (error.code === 'ENOENT') return fallback();
    throw error;
  };
}
