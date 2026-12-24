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
