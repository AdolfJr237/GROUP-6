import { PgDialect } from 'drizzle-orm/pg-core';
import { businessToday } from './business-today.js';

describe('businessToday', () => {
  it("reads today's date in the business's time zone, binding the business id", () => {
    const businessId = '0190f1a2-7b3c-7d4e-8f50-123456789abc';

    expect(new PgDialect().sqlToQuery(businessToday(businessId))).toMatchObject({
      sql: '(select (now() at time zone b.timezone)::date from businesses b where b.id = $1)',
      params: [businessId],
    });
  });
});
