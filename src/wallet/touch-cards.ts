import type { Prisma } from '../generated/prisma/client.js';

// A saved Apple card is fetched again only if its updatedAt moved.
export function touchActiveCards(
  db: Prisma.TransactionClient,
  businessId: string,
  now: Date,
) {
  return db.pass.updateMany({
    where: { status: 'ACTIVE', program: { businessId } },
    data: { updatedAt: now },
  });
}
