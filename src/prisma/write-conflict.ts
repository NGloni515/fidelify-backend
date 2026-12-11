import { Prisma } from '../generated/prisma/client.js';

// Postgres aborted a Serializable transaction to keep it serializable, and
// running it again is safe. Prisma reports it as P2034 when a query fails, but
// a conflict found at COMMIT comes straight from the pg adapter.
export function isWriteConflict(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError)
    return error.code === 'P2034';
  return (
    error instanceof Error &&
    error.name === 'DriverAdapterError' &&
    (error.cause as { kind?: unknown } | undefined)?.kind ===
      'TransactionWriteConflict'
  );
}
