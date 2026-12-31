import { sql, type SQL } from 'drizzle-orm';

// The database clock read in the business's own time zone, so "today" never follows the server's zone.
export function businessToday(businessId: string): SQL<string> {
  return sql<string>`(select (now() at time zone b.timezone)::date from businesses b where b.id = ${businessId})`;
}
