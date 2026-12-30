// Backslash is the default LIKE escape character in Postgres, so it is escaped too.
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}
