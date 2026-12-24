import { Injectable } from '@nestjs/common';
import { findErrorClues, type ErrorClues } from './error-clues.js';
import { redactSecrets } from './redact-secrets.js';
import {
  findDefinitions,
  findImports,
  resolveImport,
  withoutExtension,
  type Definition,
} from './source-code.js';
import { WorkspaceReader } from './workspace-reader.js';

const MAX_RELEVANT_FILES = 8;
/** Files searched for names from the error, the most promising first. */
const MAX_SEARCHED_FILES = 3_000;
/** Bounds the size of the prompt, roughly 15,000 tokens. */
const MAX_CODE_CHARS = 50_000;
const MAX_FILE_CHARS = 15_000;
const MAX_LINE_CHARS = 300;
const MAX_WHOLE_FILE_LINES = 200;
const CONTEXT_LINES = 30;
const MAX_FOCUS_LINES = 6;
const MAX_OUTLINE = 60;
const ENTRY_POINT = /^(index|main|app|server|cli|program)$/i;

/** The parts of the repository scanner's result that are used. */
export interface RepositoryMetadata {
  languages: string[];
  frameworks: string[];
  sourceDirectories: string[];
  testDirectories: string[];
}

/** What the model gets to see of one file. */
export interface RelevantFile {
  path: string;
  lineCount: number;
  imports: string[];
  functions: Definition[];
  /** Each line starts with its number. Gaps are marked with "...". */
  code: string;
}

interface Candidate {
  path: string;
  score: number;
  /** Lines to show, the most important first. */
  focus: number[];
}

/** Finds the source files that most likely matter for an error. */
@Injectable()
export class RelevantFilesService {
  constructor(private readonly reader: WorkspaceReader) {}

  /** Returns the most relevant first; empty if there is nothing to analyse. */
  async find(
    workspace: string,
    errorMessage: string,
    metadata: RepositoryMetadata,
  ): Promise<RelevantFile[]> {
    const paths = await this.reader.listSourceFiles(workspace);
    const clues = findErrorClues(errorMessage);
    const isTest = (path: string) => isInside(path, metadata.testDirectories);
    const isSource = (path: string) =>
      isInside(path, metadata.sourceDirectories);

    const candidates = new Map<string, Candidate>();
    const raise = (path: string, score: number, focus: number[] = []) => {
      const candidate = candidates.get(path) ?? { path, score: 0, focus: [] };
      candidate.score += score;
      candidate.focus.push(...focus);
      candidates.set(path, candidate);
    };

    matchReferences(paths, clues, raise);
    const priority = (path: string) =>
      candidates.has(path) ? 0 : isTest(path) ? 3 : isSource(path) ? 1 : 2;
    const searched = [...paths]
      .sort((a, b) => priority(a) - priority(b))
      .slice(0, MAX_SEARCHED_FILES);
    await this.search(workspace, searched, clues, (path, score, focus) =>
      // Code under test is more likely at fault than its tests.
      raise(path, isTest(path) ? score * 0.3 : score, focus),
    );
    await this.followImports(workspace, paths, candidates, raise);

    if (candidates.size === 0) {
      for (const path of searched) {
        if (ENTRY_POINT.test(stemOf(path)) && !isTest(path)) {
          raise(path, 1 / path.split('/').length);
        }
      }
    }
    return this.excerpts(workspace, ranked(candidates));
  }

  /** Looks for names and phrases of the error; rare ones count the most. */
  private async search(
    workspace: string,
    paths: string[],
    { identifiers, phrases }: ErrorClues,
    raise: (path: string, score: number, focus: number[]) => void,
  ): Promise<void> {
    const matches = new Map<
      string,
      { path: string; lines: number[]; score: number }[]
    >();
    const terms = [
      ...identifiers.map((text) => ({ text, isName: true })),
      ...phrases.map((text) => ({ text, isName: false })),
    ];
    if (terms.length === 0) return;
    for (const path of paths) {
      const content = await this.reader.read(workspace, path);
      if (content === null) continue;
      const present = terms.filter(({ text }) => content.includes(text));
      const named = identifiers.filter((name) => isNamedAfter(path, name));
      if (present.length === 0 && named.length === 0) continue;
      const lines = content.split('\n');
      const definitions = findDefinitions(lines);
      for (const { text, isName } of terms) {
        const defined = isName
          ? definitions.filter((d) => d.name === text).map((d) => d.line)
          : [];
        const used = present.some((term) => term.text === text)
          ? linesWith(lines, text, isName)
          : [];
        const score =
          (defined.length > 0 ? 30 : 0) +
          (used.length > 0 ? (isName ? 8 : 50) : 0) +
          (isName && named.includes(text) ? 25 : 0);
        if (score === 0) continue;
        const found = matches.get(text) ?? [];
        found.push({ path, lines: [...defined, ...used], score });
        matches.set(text, found);
      }
    }
    for (const found of matches.values()) {
      const rarity = Math.min(1, 5 / found.length);
      for (const { path, lines, score } of found) {
        raise(path, score * rarity, lines.slice(0, 3));
      }
    }
  }

  /** The cause is often in a module that the failing code imports. */
  private async followImports(
    workspace: string,
    paths: string[],
    candidates: Map<string, Candidate>,
    raise: (path: string, score: number) => void,
  ): Promise<void> {
    const known = new Set(paths);
    for (const { path, score } of ranked(candidates).slice(0, 3)) {
      const content = await this.reader.read(workspace, path);
      const imported = new Set(
        findImports(content ?? '').flatMap((specifier) =>
          resolveImport(path, specifier, known),
        ),
      );
      imported.delete(path);
      for (const target of imported) raise(target, Math.min(10, score / 4));
    }
  }

  private async excerpts(
    workspace: string,
    candidates: Candidate[],
  ): Promise<RelevantFile[]> {
    const files: RelevantFile[] = [];
    let remaining = MAX_CODE_CHARS;
    for (const { path, focus } of candidates) {
      if (files.length === MAX_RELEVANT_FILES || remaining < 1_000) break;
      const content = await this.reader.read(workspace, path);
      if (!content?.trim()) continue;
      const lines = redactSecrets(content).split(/\r?\n/);
      const functions = findDefinitions(lines);
      const code = excerpt(
        lines,
        functions,
        focus,
        Math.min(remaining, MAX_FILE_CHARS),
      );
      remaining -= code.length;
      files.push({
        path,
        lineCount: lines.length,
        imports: findImports(content).slice(0, MAX_OUTLINE).map(redactSecrets),
        functions: functions.slice(0, MAX_OUTLINE),
        code,
      });
    }
    return files;
  }
}

/** Raises the files that the error names, for example in a stack trace. */
function matchReferences(
  paths: string[],
  { files }: ErrorClues,
  raise: (path: string, score: number, focus?: number[]) => void,
): void {
  for (const { path: reference, line } of files) {
    const focus = line ? [line] : [];
    // The error may have an absolute path, or one relative to a package.
    const same = paths.filter(
      (path) =>
        path === reference ||
        reference.endsWith(`/${path}`) ||
        path.endsWith(`/${reference}`),
    );
    if (same.length > 0) {
      // "/app/src/index.js" also ends with a root "index.js": prefer longer.
      const longest = Math.max(...same.map((path) => path.length));
      const best = reference.includes('/')
        ? same.filter((path) => path.length === longest)
        : same;
      for (const path of best) raise(path, 100 / best.length, focus);
      continue;
    }
    // Compiled output such as dist/user.js; its line numbers do not apply.
    const compiled = paths.filter((path) => stemOf(path) === stemOf(reference));
    for (const path of compiled) raise(path, 40 / compiled.length);
  }
}

function ranked(candidates: Map<string, Candidate>): Candidate[] {
  return [...candidates.values()].sort(
    (a, b) => b.score - a.score || (a.path < b.path ? -1 : 1),
  );
}

function isInside(path: string, directories: string[]): boolean {
  return directories.some((d) => d === '.' || path.startsWith(`${d}/`));
}

function stemOf(path: string): string {
  return withoutExtension(path.split('/').at(-1)!);
}

/** UserList matches UserList.tsx, user-list.ts and user_list.py. */
function isNamedAfter(path: string, identifier: string): boolean {
  const normalize = (name: string) =>
    name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return normalize(stemOf(path)) === normalize(identifier);
}

function linesWith(
  lines: string[],
  text: string,
  wholeWord: boolean,
): number[] {
  const isWordCharacter = (c: string | undefined) => !!c && /[\w$]/.test(c);
  const found: number[] = [];
  lines.forEach((line, index) => {
    for (
      let at = line.indexOf(text);
      at >= 0;
      at = line.indexOf(text, at + 1)
    ) {
      if (
        !wholeWord ||
        (!isWordCharacter(line[at - 1]) &&
          !isWordCharacter(line[at + text.length]))
      ) {
        found.push(index + 1);
        return;
      }
    }
  });
  return found;
}

/**
 * Numbers the lines of a file. Of a long one, only the start of the file and
 * the surroundings of the focus lines, from the start of their function, are
 * included.
 */
function excerpt(
  lines: string[],
  functions: Definition[],
  focus: number[],
  maxChars: number,
): string {
  const windows: [number, number][] = [];
  if (lines.length <= MAX_WHOLE_FILE_LINES) {
    windows.push([1, lines.length]);
  } else {
    const valid = focus.filter((line) => line >= 1 && line <= lines.length);
    for (const line of [...new Set(valid)].slice(0, MAX_FOCUS_LINES)) {
      const start = functions.findLast((f) => f.line <= line)?.line ?? line;
      windows.push([
        Math.max(
          1,
          Math.max(
            Math.min(start, line - CONTEXT_LINES),
            line - 3 * CONTEXT_LINES,
          ),
        ),
        Math.min(lines.length, line + CONTEXT_LINES),
      ]);
    }
    windows.push([1, valid.length > 0 ? CONTEXT_LINES : MAX_WHOLE_FILE_LINES]);
  }

  // Added in order of importance until the limit is reached.
  const chosen = new Map<number, string>();
  let size = 0;
  fill: for (const [from, to] of windows) {
    for (let number = from; number <= to; number++) {
      if (chosen.has(number)) continue;
      const line = `${number}: ${lines[number - 1]!.slice(0, MAX_LINE_CHARS)}`;
      if (size + line.length > maxChars) break fill;
      chosen.set(number, line);
      size += line.length + 1;
    }
  }
  const numbers = [...chosen.keys()].sort((a, b) => a - b);
  return numbers
    .map((number, i) =>
      number === (numbers[i - 1] ?? 0) + 1
        ? chosen.get(number)
        : `...\n${chosen.get(number)}`,
    )
    .concat(numbers.at(-1) === lines.length ? [] : ['...'])
    .join('\n');
}
