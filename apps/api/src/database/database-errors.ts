const UNIQUE_VIOLATION = '23505';
const MAX_CAUSE_DEPTH = 5;

// Drizzle wraps the driver error, so the Postgres code and constraint sit on a cause.
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  let current: unknown = error;
  for (let depth = 0; current instanceof Error && depth < MAX_CAUSE_DEPTH; depth++) {
    if (
      'code' in current &&
      current.code === UNIQUE_VIOLATION &&
      'constraint' in current &&
      current.constraint === constraint
    ) {
      return true;
    }
    current = current.cause;
  }
  return false;
}
