import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { Injectable } from '@nestjs/common';
import { intFromEnv } from '../common/env.js';
import {
  CONFIG_FILES,
  FRAMEWORKS,
  IGNORED_DIRECTORIES,
  isSensitiveFile,
  LANGUAGES,
  MANIFESTS,
  PACKAGE_MANAGERS,
  SOURCE_DIRECTORIES,
  TEST_DIRECTORIES,
} from './scan-rules.js';

const MAX_DEPTH = 40;
const MAX_MANIFESTS_READ = 200;
/** Keeps the stored result small for repositories with many packages. */
const MAX_LIST_LENGTH = 200;

/** Paths are relative to the repository and use forward slashes. */
export interface RepositoryScan {
  /** Most bytes first. */
  languages: { name: string; files: number; bytes: number }[];
  frameworks: string[];
  packageManagers: string[];
  configFiles: string[];
  sourceDirectories: string[];
  testDirectories: string[];
  dependencyManifests: string[];
  filesScanned: number;
  skipped: { oversized: number; sensitive: number };
  /** True if a limit was reached, so that parts are missing. */
  truncated: boolean;
}

@Injectable()
export class RepositoryScanner {
  private readonly maxFiles = intFromEnv('MAX_REPOSITORY_FILES', 50_000);
  private readonly maxFileBytes = intFromEnv('MAX_SCAN_FILE_KB', 1024) * 1024;

  async scan(root: string): Promise<RepositoryScan> {
    const languages = new Map<string, { files: number; bytes: number }>();
    const frameworks = new Set<string>();
    const packageManagers = new Set<string>();
    const configFiles = new Set<string>();
    const sourceDirectories = new Set<string>();
    const testDirectories = new Set<string>();
    const manifests = new Set<string>();
    const skipped = { oversized: 0, sensitive: 0 };
    let filesScanned = 0;
    let truncated = false;

    const visit = async (directory: string, segments: string[]) => {
      const entries = await readdir(directory, { withFileTypes: true });
      entries.sort((a, b) => (a.name < b.name ? -1 : 1));
      for (const entry of entries) {
        const { name } = entry;
        const absolute = join(directory, name);
        if (entry.isDirectory()) {
          if (IGNORED_DIRECTORIES.has(name)) continue;
          if (segments.length >= MAX_DEPTH) truncated = true;
          else await visit(absolute, [...segments, name]);
          if (filesScanned >= this.maxFiles) return;
          continue;
        }
        // Symlinks are neither, so they are never followed.
        if (!entry.isFile()) continue;
        if (filesScanned >= this.maxFiles) {
          truncated = true;
          return;
        }
        filesScanned++;
        if (isSensitiveFile(name)) {
          skipped.sensitive++;
          continue;
        }

        const path = [...segments, name].join('/');
        const { size } = await lstat(absolute);
        for (const [pattern, manager] of PACKAGE_MANAGERS) {
          if (pattern.test(name)) packageManagers.add(manager);
        }
        if (CONFIG_FILES.some((pattern) => pattern.test(name))) {
          configFiles.add(path);
        }
        const manifest = MANIFESTS.find(({ pattern }) => pattern.test(name));
        if (manifest) manifests.add(path);
        // Large files are usually generated or data; they would distort the
        // language totals and are not worth reading.
        if (size > this.maxFileBytes) {
          skipped.oversized++;
          continue;
        }

        const language = LANGUAGES[extname(name).toLowerCase()];
        if (language) {
          const total = languages.get(language) ?? { files: 0, bytes: 0 };
          total.files++;
          total.bytes += size;
          languages.set(language, total);
          classifyDirectory(segments, sourceDirectories, testDirectories);
        }
        if (manifest && manifests.size <= MAX_MANIFESTS_READ) {
          const content = await readRegularFile(absolute, this.maxFileBytes);
          const known = FRAMEWORKS[manifest.ecosystem] ?? {};
          const dependsOn = dependencyTest(name, content);
          for (const [dependency, framework] of Object.entries(known)) {
            if (dependsOn(dependency)) frameworks.add(framework);
          }
        }
      }
    };
    await visit(root, []);

    const list = (values: Set<string>): string[] => {
      if (values.size > MAX_LIST_LENGTH) truncated = true;
      return [...values].sort().slice(0, MAX_LIST_LENGTH);
    };
    return {
      languages: [...languages]
        .map(([name, total]) => ({ name, ...total }))
        .sort((a, b) => b.bytes - a.bytes),
      frameworks: list(frameworks),
      packageManagers: list(packageManagers),
      configFiles: list(configFiles),
      sourceDirectories: list(sourceDirectories),
      testDirectories: list(testDirectories),
      dependencyManifests: list(manifests),
      filesScanned,
      skipped,
      truncated,
    };
  }
}

/**
 * Files a code file's directory as a test directory if any part of its path is
 * one, otherwise as a source directory: up to a name like "src", or else the
 * top-level directory.
 */
function classifyDirectory(
  segments: string[],
  sources: Set<string>,
  tests: Set<string>,
): void {
  const testIndex = segments.findIndex((s) => TEST_DIRECTORIES.has(s));
  if (testIndex >= 0) {
    tests.add(segments.slice(0, testIndex + 1).join('/'));
    return;
  }
  const sourceIndex = segments.findIndex((s) => SOURCE_DIRECTORIES.has(s));
  sources.add(segments.slice(0, Math.max(sourceIndex, 0) + 1).join('/') || '.');
}

/** Reads at most `limit` bytes, refusing to open a symlink. */
async function readRegularFile(path: string, limit: number): Promise<string> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(limit), 0);
    return buffer.toString('utf8', 0, bytesRead);
  } finally {
    await file.close();
  }
}

/** Manifests are only ever parsed as data, never executed. */
function dependencyTest(
  fileName: string,
  content: string,
): (dependency: string) => boolean {
  if (fileName.endsWith('.json')) {
    const names = new Set<string>();
    try {
      const manifest = JSON.parse(content) as Record<string, unknown> | null;
      for (const key of [
        'dependencies',
        'devDependencies',
        'peerDependencies',
        'require',
        'require-dev',
      ]) {
        const section = manifest?.[key];
        if (section && typeof section === 'object') {
          for (const name of Object.keys(section)) names.add(name);
        }
      }
    } catch {
      // Not valid JSON, so nothing can be said about its dependencies.
    }
    return (dependency) => names.has(dependency);
  }
  // The other formats would each need their own parser. Looking for the name as
  // a whole word outside comments is accurate enough for a summary.
  const text = content.replace(/^\s*(#|\/\/).*$/gm, '').toLowerCase();
  return (dependency) => {
    const name = dependency
      .toLowerCase()
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^\\w-])${name}($|[^\\w-])`).test(text);
  };
}
