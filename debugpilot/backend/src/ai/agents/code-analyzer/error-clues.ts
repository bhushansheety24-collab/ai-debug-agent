import { LANGUAGES } from '../../../checkout/scan-rules.js';

export interface FileReference {
  /** As in the error, with "/" separators. May be absolute. */
  path: string;
  line?: number;
}

/** What an error message says about where to look. */
export interface ErrorClues {
  files: FileReference[];
  identifiers: string[];
  /** Text that the code may contain literally, such as a thrown message. */
  phrases: string[];
}

const MAX_CLUES = 30;
const EXTENSIONS = Object.keys(LANGUAGES)
  .map((extension) => extension.slice(1))
  .sort((a, b) => b.length - a.length)
  .join('|');
const FILE_REFERENCE = new RegExp(
  // Then a line number: "a.ts:3", "a.ts(3,1)", 'File "a.py", line 3'
  `([^\\s"'\`()<>,:|]{1,300}\\.(?:${EXTENSIONS}))\\b(?:(?::(?:line\\s)?|\\(|["']?,?\\s{1,3}(?:on\\s)?line\\s)(\\d{1,7}))?`,
  'gi',
);
const THIRD_PARTY =
  /(^|\/)(node_modules|site-packages|dist-packages|vendor|\.cargo)\/|^node:|^internal\//;

/** Words of common error messages, which say nothing about the code. */
const COMMON_WORDS = new Set(
  `about after async await because before cannot class constructor const could
  does error exception expected failed false file from function given have index
  invalid line list main missing module most native node none null object
  process promise properties property read reading received recent required
  returned setting should string table that this traceback true type undefined
  unexpected unhandled unknown valid value when while with without anonymous
  array call last next number range eval`.split(/\s+/),
);

export function findErrorClues(errorMessage: string): ErrorClues {
  const text = errorMessage.replaceAll('\\', '/');
  const files = new Map<string, FileReference>();
  for (const [, path, line] of text.matchAll(FILE_REFERENCE)) {
    if (THIRD_PARTY.test(path!)) continue;
    const reference = {
      path: path!.replace(/^(\.\/)+/, ''),
      ...(line && { line: Number(line) }),
    };
    files.set(`${reference.path}:${line ?? ''}`, reference);
  }

  // Paths are matched above; their parts would only add noise here.
  const prose = text
    .split('\n')
    .filter((line) => !THIRD_PARTY.test(line))
    .join('\n')
    .replace(FILE_REFERENCE, ' ');
  const identifiers = new Set<string>();
  const add = (word: string) => {
    if (word.length >= 3 && !COMMON_WORDS.has(word.toLowerCase())) {
      identifiers.add(word);
    }
  };
  // Quoted names, functions in stack frames and calls, and compound names.
  for (const [, word] of prose.matchAll(/["'`]([A-Za-z_$][\w$]{1,80})["'`]/g)) {
    add(word!);
  }
  for (const [, names] of prose.matchAll(
    /(?:\bat (?:async |new )?|\bin )([\w$.<>]{1,200})/g,
  )) {
    names!.split(/[.<>]/).forEach(add);
  }
  for (const [word] of prose.matchAll(/[A-Za-z_$][\w$]{2,80}/g)) {
    const compound = /[a-z][A-Z]|\w_\w/.test(word);
    if (compound && !/(Error|Exception|Warning)$/.test(word)) add(word);
  }

  const phrases = new Set<string>();
  for (const line of errorMessage.split('\n')) {
    const message =
      /^\s*(?:\w+\s)*[\w.]*(?:Error|Exception)[^:\n]{0,80}:\s*(.+)$/.exec(
        line,
      )?.[1];
    if (message) phrases.add(message.trim());
  }
  for (const [, phrase] of errorMessage.matchAll(
    /["'`]([^"'`\n]{8,200})["'`]/g,
  )) {
    phrases.add(phrase!);
  }

  return {
    files: [...files.values()].slice(0, MAX_CLUES),
    identifiers: [...identifiers].slice(0, MAX_CLUES),
    phrases: [...phrases].filter((p) => p.length >= 8).slice(0, MAX_CLUES),
  };
}
