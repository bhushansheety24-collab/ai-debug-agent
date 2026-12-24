import { constants } from 'node:fs';
import { open, readdir, realpath } from 'node:fs/promises';
import { extname, isAbsolute, join, sep } from 'node:path';
import { Injectable } from '@nestjs/common';
import {
  IGNORED_DIRECTORIES,
  isSensitiveFile,
  LANGUAGES,
} from '../../../checkout/scan-rules.js';
import { intFromEnv } from '../../../common/env.js';

const MAX_DEPTH = 40;
/** Third-party or generated code, besides what the scanner ignores. */
const GENERATED_DIRECTORIES = new Set([
  'vendor',
  'venv',
  '.venv',
  '__pycache__',
  'generated',
  '__generated__',
]);
const GENERATED_FILES =
  /(\.min\.\w+|\.bundle\.js|[._]generated\.\w+|\.g\.dart|\.pb\.go|_pb2(_grpc)?\.py|\.designer\.cs)$/i;
const GENERATED_MARKER =
  /@generated\b|\bgenerated\b.{0,80}\bdo not (edit|modify)\b/i;

/** Read-only access to the source files of one workspace. */
@Injectable()
export class WorkspaceReader {
  private readonly maxFiles = intFromEnv('MAX_REPOSITORY_FILES', 50_000);
  private readonly maxFileBytes = intFromEnv('MAX_SCAN_FILE_KB', 1024) * 1024;

  /** Lists readable source files, relative to the root, with "/" separators. */
  async listSourceFiles(root: string): Promise<string[]> {
    const paths: string[] = [];
    let visited = 0;
    const visit = async (segments: string[]): Promise<void> => {
      const entries = await readdir(join(root, ...segments), {
        withFileTypes: true,
      });
      entries.sort((a, b) => (a.name < b.name ? -1 : 1));
      for (const entry of entries) {
        if (visited >= this.maxFiles) return;
        const path = [...segments, entry.name];
        // Symlinks are neither, so they are never followed.
        if (entry.isDirectory()) {
          if (path.length <= MAX_DEPTH && !isIgnoredDirectory(entry.name)) {
            await visit(path);
          }
        } else if (entry.isFile()) {
          visited++;
          if (isSourceFile(entry.name)) paths.push(path.join('/'));
        }
      }
    };
    await visit([]);
    return paths;
  }

  /**
   * Returns the text of a source file, or null if it may not or cannot be
   * analysed: outside the workspace, ignored, sensitive, generated, not source
   * code, too large or binary.
   */
  async read(root: string, path: string): Promise<string | null> {
    const segments = path.split(/[\\/]/);
    if (
      isAbsolute(path) ||
      path.includes('\0') ||
      segments.some((s) => s === '' || s === '.' || s === '..') ||
      segments.slice(0, -1).some(isIgnoredDirectory) ||
      !isSourceFile(segments.at(-1)!)
    ) {
      return null;
    }
    try {
      const realRoot = await realpath(root);
      const expected = join(realRoot, ...segments);
      // Any symlink on the way would make these differ.
      if (
        !expected.startsWith(realRoot + sep) ||
        (await realpath(expected)) !== expected
      ) {
        return null;
      }
      const file = await open(
        expected,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      try {
        const stats = await file.stat();
        if (!stats.isFile() || stats.size > this.maxFileBytes) return null;
        const text = await file.readFile('utf8');
        const binary = text.includes('\0');
        return binary || GENERATED_MARKER.test(text.slice(0, 1_000))
          ? null
          : text;
      } finally {
        await file.close();
      }
    } catch {
      // Unreadable files are left out like unsupported ones.
      return null;
    }
  }
}

function isIgnoredDirectory(name: string): boolean {
  return IGNORED_DIRECTORIES.has(name) || GENERATED_DIRECTORIES.has(name);
}

function isSourceFile(name: string): boolean {
  return (
    Object.hasOwn(LANGUAGES, extname(name).toLowerCase()) &&
    !isSensitiveFile(name) &&
    !GENERATED_FILES.test(name)
  );
}
