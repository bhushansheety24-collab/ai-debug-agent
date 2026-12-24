export interface CodeLocation {
  filePath: string;
  lineNumber: number | null;
}

/**
 * Checks a location named by the model against the code it was shown, whose
 * lines start with their numbers. Returns null for an unknown file, and drops a
 * line number that was not shown.
 */
export function groundLocation(
  location: CodeLocation,
  files: { path: string; code: string }[],
): CodeLocation | null {
  const filePath = location.filePath.replace(/^\.\//, '');
  const file = files.find(({ path }) => path === filePath);
  if (!file) return null;
  const { lineNumber } = location;
  const seen =
    lineNumber !== null && `\n${file.code}`.includes(`\n${lineNumber}: `);
  return { filePath, lineNumber: seen ? lineNumber : null };
}

/**
 * Lists files to show to a model, with the lines that matter: the files of the
 * locations first, then the other paths.
 */
export function filesToRead(
  locations: CodeLocation[],
  otherPaths: string[],
): { path: string; focus: number[] }[] {
  const focus = new Map<string, number[]>();
  for (const { filePath, lineNumber } of locations) {
    focus.set(filePath, [
      ...(focus.get(filePath) ?? []),
      ...(lineNumber === null ? [] : [lineNumber]),
    ]);
  }
  for (const path of otherPaths) {
    if (!focus.has(path)) focus.set(path, []);
  }
  return [...focus].map(([path, lines]) => ({ path, focus: lines }));
}
