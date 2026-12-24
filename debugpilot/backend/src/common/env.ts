/** Reads a whole number from the environment, rejecting unusable values. */
export function intFromEnv(
  name: string,
  defaultValue: number,
  minimum = 1,
): number {
  const raw = process.env[name];
  if (!raw) return defaultValue;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new Error(`${name} must be a whole number of at least ${minimum}`);
  }
  return value;
}
