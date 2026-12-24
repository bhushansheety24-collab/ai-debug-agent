export interface StackFrame {
  /** As in the error, with "/" separators. May be absolute. */
  filePath: string;
  lineNumber: number;
  functionName: string | null;
  /** From a library or the language's runtime, not the project's own code. */
  isThirdParty: boolean;
}

const MAX_FRAMES = 50;
/** Bounds the work the patterns do. Stack frames are shorter. */
const MAX_LINE = 1_000;

const FRAMES = [
  // Python: File "app/views.py", line 12, in show
  /^\s*File "(?<file>[^"]{1,400})", line (?<line>\d{1,7})(?:, in (?<name>\S{1,200}))?/,
  // C#: at App.Users.Find(Int32 id) in C:\src\Users.cs:line 9
  /^\s*at (?<name>[^\s(]{1,200})\(.{0,400}\) in (?<file>.{1,400}):line (?<line>\d{1,7})/,
  // Java, Kotlin, Scala: at com.example.Main.run(Main.java:31)
  /^\s*at (?<name>[\w$.<>/@]{1,300})\((?<file>[\w$-]{1,200}\.\w{1,10}):(?<line>\d{1,7})\)/,
  // JavaScript: at async show (/app/src/user.js:3:18)
  /^\s*at (?:async |new )*(?<name>[^\s(]{1,200})(?: \[as [^\]]{1,200}\])? \((?<file>[^()]{1,400}?):(?<line>\d{1,7})(?::\d{1,7})?\)/,
  // JavaScript without a function: at /app/src/user.js:3:18; also Rust
  /^\s*at (?:async )?(?<file>[^\s()]{1,400}?):(?<line>\d{1,7})(?::\d{1,7})?\s*$/,
  // Ruby: app/user.rb:12:in 'User#show'
  /^\s*(?:from )?(?<file>[^\s:]{1,400}):(?<line>\d{1,7}):in [`'](?<name>[^']{1,200})'/,
  // PHP: #0 /www/user.php(12): show()
  /^\s*#\d{1,4} (?<file>[^\s(][^(]{0,400})\((?<line>\d{1,7})\): (?<name>[^\s(]{1,200})/,
  // Go: main.go:12 +0x1d, below the name of the function
  /^\s+(?<file>\S{1,400}\.go):(?<line>\d{1,7})(?: \+0x[\da-f]+)?\s*$/,
  // Compilers and linters: src/a.ts(7,3): error, src/a.go:5:2: undefined
  /^\s*(?<file>(?:[A-Za-z]:[\\/])?[^\s:()]{1,400}\.\w{1,10})(?::|\()(?<line>\d{1,7})(?:[:,]\d{1,7})?\)?:\s/,
  // PHP: ... in /www/index.php on line 8
  /\bin (?<file>\S{1,400}) on line (?<line>\d{1,7})/,
];
const FUNCTION_ABOVE = [
  // Go: main.(*Server).Start(0x1)
  /^(?!goroutine\b)(?<name>[\w./*()-]{1,200})\([^()]*\)\s*$/,
  // Rust: 4: app::run
  /^\s*\d{1,4}:\s+(?:0x[\da-f]+ - )?(?<name>[\w:<>{}#]{1,200})\s*$/,
];

const THIRD_PARTY_FILE =
  /(^|\/)(node_modules|site-packages|dist-packages|vendor|gems|\.cargo|\.rustup|pkg\/mod)\/|^node:|^internal\/|^<|\/lib\/python\d|\/usr\/(local\/)?(lib|go)\/|^\/rustc\//;
/** Java and C# frames have no library path, so common packages are listed. */
const LIBRARY_FUNCTION =
  /^((java|javax|jakarta|jdk|sun|kotlin|kotlinx|scala|reactor|System|Microsoft)[./]|java\.base|org\.(springframework|apache|hibernate|postgresql|junit|slf4j|eclipse|jboss)\.|com\.(fasterxml|google|mysql|sun|zaxxer)\.|io\.(netty|micrometer|quarkus)\.)/;

/**
 * Reads the stack frames of an error, in the order in which it lists them.
 * Supports the usual formats of JavaScript, Python, Java, C#, Go, Ruby, PHP and
 * Rust, and the "file:line" of compilers.
 */
export function parseStackTrace(error: string): StackFrame[] {
  const frames: StackFrame[] = [];
  let previous = '';
  for (const line of error.split(/\r?\n/)) {
    if (frames.length === MAX_FRAMES) break;
    if (line.length <= MAX_LINE) {
      const frame = parseFrame(line, previous);
      if (frame) frames.push(frame);
    }
    previous = line.length <= MAX_LINE ? line : '';
  }
  return frames;
}

function parseFrame(line: string, previous: string): StackFrame | null {
  for (const pattern of FRAMES) {
    const groups = pattern.exec(line)?.groups;
    if (!groups) continue;
    const { file, line: lineNumber, name } = groups;
    const filePath = file!
      .trim()
      .replace(/^file:\/\//, '')
      .replaceAll('\\', '/');
    const functionName = name ?? functionAbove(previous);
    return {
      filePath,
      lineNumber: Number(lineNumber),
      functionName,
      isThirdParty:
        THIRD_PARTY_FILE.test(filePath) ||
        LIBRARY_FUNCTION.test(functionName ?? ''),
    };
  }
  return null;
}

function functionAbove(line: string): string | null {
  for (const pattern of FUNCTION_ABOVE) {
    const name = pattern.exec(line)?.groups?.['name'];
    if (name) return name;
  }
  return null;
}
