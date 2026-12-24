export function isUniqueViolation(error: unknown): boolean {
  return (error as { sqlState?: string } | null)?.sqlState === '23505';
}
