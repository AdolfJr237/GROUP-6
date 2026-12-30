import { and, asc, eq, or } from 'drizzle-orm';
import { AppException } from '../common/errors/index.js';
import type { Transaction } from '../database/database.types.js';
import { users } from '../database/schema/index.js';

// The target and the active Owners are locked by one statement in id order, so writers that
// call this first take those row locks in the same order.
export async function assertOtherActiveOwner(
  tx: Transaction,
  businessId: string,
  userId: string,
): Promise<void> {
  const rows = await tx
    .select({ id: users.id, role: users.role, isActive: users.isActive })
    .from(users)
    .where(
      and(
        eq(users.businessId, businessId),
        or(and(eq(users.role, 'owner'), eq(users.isActive, true)), eq(users.id, userId)),
      ),
    )
    .orderBy(asc(users.id))
    .for('no key update');
  // A user outside the business is left to the caller's own write, which answers 404.
  if (!rows.some(({ id }) => id === userId)) {
    return;
  }
  const otherOwner = rows.some(
    ({ id, role, isActive }) => id !== userId && role === 'owner' && isActive,
  );
  if (!otherOwner) {
    throw new AppException('E_LAST_OWNER');
  }
}
