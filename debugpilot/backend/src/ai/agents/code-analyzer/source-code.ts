import { posix } from 'node:path';

export interface Definition {
  name: string;
  line: number;
}

const DEFINITIONS = [
  // function foo, def foo, class Foo, func (r *T) foo, ...
  /^\s*(?:[\w@]+\s+)*?(?:function\*?|def|fn|func|fun|class|interface|struct|trait|module|enum)\s+(?:\([^)]*\)\s*)?([A-Za-z_$][\w$]*)/,
  // const foo = () =>, const foo = function
  /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)[^=]*=\s*(?:async\s*)?(?:function\b|\([^)]*\)[^=]*=>|[\w$]+\s*=>)/,
  // Methods: public String foo(int a) {
  /^\s+(?:[\w<>[\],.?]+\s+)*([A-Za-z_$#][\w$]*)\s*\([^;{]*\)[^;{]*\{\s*$/,
];
const NOT_DEFINITIONS = new Set([
  'catch',
  'else',
  'for',
  'foreach',
  'if',
  'return',
  'switch',
  'using',
  'while',
  'with',
]);
/** Bounds the work the patterns do on minified code. */
const MAX_MATCHED_LINE = 300;

/** Finds functions, methods and types by their usual notation. Approximate. */
export function findDefinitions(lines: string[]): Definition[] {
  const definitions: Definition[] = [];
  lines.forEach((text, index) => {
    if (text.length > MAX_MATCHED_LINE) return;
    for (const pattern of DEFINITIONS) {
      const name = pattern.exec(text)?.[1];
      if (name && !NOT_DEFINITIONS.has(name)) {
        definitions.push({ name, line: index + 1 });
        return;
      }
    }
  });
  return definitions;
}

const IMPORTS = [
  // JavaScript, TypeScript; also Go's single imports and Dart
  /\b(?:from|import|require)\s*\(?\s*['"]([^'"\n]{1,300})['"]/g,
  /^\s*require_relative\s+['"]([^'"\n]{1,300})['"]/gm,
  /^\s*#include\s+"([^"\n]{1,300})"/gm,
  // Python
  /^[ \t]*from[ \t]+([.\w]{1,300})[ \t]+import\b/gm,
  // Python, Java, Kotlin, C#, PHP, Rust
  /^[ \t]*(?:import|using|use)[ \t]+(?:static[ \t]+)?([A-Za-z_][\w.\\:]{0,300})/gm,
];

/** Returns what a file imports, as written, without duplicates. */
export function findImports(content: string): string[] {
  const imports = new Set<string>();
  for (const pattern of IMPORTS) {
    for (const match of content.matchAll(pattern)) imports.add(match[1]!);
  }
  return [...imports];
}

/** Finds the repository files that an import refers to. */
export function resolveImport(
  importer: string,
  specifier: string,
  paths: ReadonlySet<string>,
): string[] {
  const directory = posix.dirname(importer);
  if (/^\.\.?\//.test(specifier)) {
    return matchModule(posix.join(directory, specifier), paths, true);
  }
  const dots = /^\.+/.exec(specifier)?.[0].length ?? 0;
  if (dots > 0) {
    // Python: "." is the importer's package, each further dot one level up.
    const up = '../'.repeat(dots - 1);
    const module = specifier.slice(dots).replaceAll('.', '/');
    return matchModule(posix.join(directory, up, module), paths, true);
  }
  // A path alias, such as "@/services/user"
  const alias = /^[@~]\/(.+)$/.exec(specifier)?.[1];
  if (alias) return matchModule(alias, paths, false);
  // A path, a dotted name or a plain name
  const module = specifier.includes('/')
    ? specifier
    : specifier.replace(/[.\\]|::/g, '/');
  return module.includes('/')
    ? matchModule(module, paths, false)
    : matchModule(posix.join(directory, module), paths, true);
}

function matchModule(
  module: string,
  paths: ReadonlySet<string>,
  exact: boolean,
): string[] {
  // Compiled names count too: TypeScript imports "./user.js" for user.ts.
  const stem = withoutExtension(module);
  const wanted = new Set([module, stem]);
  return [...paths].filter((path) => {
    const candidate = withoutExtension(path);
    const names = [
      path,
      candidate,
      candidate.replace(/\/(index|__init__)$/, ''),
    ];
    return names.some(
      (name) =>
        wanted.has(name) ||
        (!exact && [...wanted].some((w) => name.endsWith(`/${w}`))),
    );
  });
}

export function withoutExtension(path: string): string {
  return path.replace(/\.[a-z]+$/i, '');
}
