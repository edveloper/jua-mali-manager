import { openDb, PENDING_STORE } from '@/lib/localCache';

/**
 * Work done with no signal, held until there is some.
 *
 * Reading offline was the easy half. This is the half that decides whether the
 * app survives a market with patchy coverage, because a shopkeeper who cannot
 * record a sale stops reaching for their phone and goes back to the exercise
 * book, and they do not come back.
 *
 * It began with sales and now carries spending and deliveries too, through
 * the same queue rather than three of them. Three ways of surviving a dropped
 * connection would be two too many, and the extra ones are always where the
 * bug lives.
 *
 * The rule agreed before any of this was written: if two phones are offline and
 * both sell the last crate, both sales go through and the stock goes negative.
 * The goods left the shop twice. A negative figure is an honest record that
 * surfaces at the next count as shrinkage. Refusing the second sale would mean
 * the app deleting something its owner watched happen, and nothing recovers
 * from that.
 */

export type QueuedKind = 'sale' | 'expense' | 'restock';

export interface QueuedOp {
  /** Named on the phone before the first attempt, reused for every retry. */
  opId: string;
  shopId: string;
  kind: QueuedKind;
  /** Whatever that kind of operation needs. Shape is the caller's business. */
  payload: Record<string, unknown>;
  queuedAt: number;
  attempts: number;
}

/*
 * What a queued sale looked like before anything else could be queued.
 *
 * A phone can be holding one of these right now, written by the version
 * installed on it, and that sale is somebody's takings. Reading it back has to
 * keep working, so rows with no `kind` are read as sales and their fields
 * lifted into a payload.
 */
interface LegacyQueuedSale {
  opId: string;
  shopId: string;
  kind?: undefined;
  lines: unknown;
  payments: unknown;
  customerId: string | null;
  creditAmount: number;
  queuedAt: number;
  attempts: number;
}

const isLegacy = (row: QueuedOp | LegacyQueuedSale): row is LegacyQueuedSale =>
  (row as QueuedOp).kind === undefined;

const normalise = (row: QueuedOp | LegacyQueuedSale): QueuedOp => {
  if (!isLegacy(row)) return row;
  return {
    opId: row.opId,
    shopId: row.shopId,
    kind: 'sale',
    payload: {
      lines: row.lines,
      payments: row.payments,
      customerId: row.customerId,
      creditAmount: row.creditAmount,
    },
    queuedAt: row.queuedAt,
    attempts: row.attempts,
  };
};

/**
 * Is this worth retrying, or is it a refusal that will never change?
 *
 * "Not enough stock" or "you are not allowed to do that" will fail identically
 * forever, and queueing one would mean a sale sitting on the phone pretending
 * to be pending while it silently retries into the same wall. Only a transport
 * failure earns a place in the queue.
 *
 * PostgREST hands back a `code` for anything Postgres refused. A dropped
 * connection has no code and usually arrives as a TypeError from fetch.
 */
export const looksLikeNoSignal = (error: unknown): boolean => {
  // The one certain answer. Everything below it is inference.
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;

  const candidate = error as { code?: string; message?: string } | null;

  // Postgres refused it. That will refuse identically forever.
  if (candidate?.code) return false;

  /*
   * A bare `error instanceof TypeError` used to count as no signal, and it hid
   * a real bug for a whole round of testing: a mis-bound method threw a
   * TypeError, every sale was quietly filed as "no network", and the app looked
   * like it was working offline when it was simply broken.
   *
   * A dropped connection says so in the message. A programming mistake does
   * not, and should be allowed to fail loudly.
   */
  const message = (candidate?.message ?? '').toLowerCase();
  return (
    message.includes('failed to fetch') ||
    message.includes('networkerror') ||
    message.includes('network request failed') ||
    message.includes('load failed') ||
    message.includes('timeout')
  );
};

export const enqueueOp = async (op: QueuedOp): Promise<void> => {
  const db = await openDb();
  if (!db) return;
  try {
    db.transaction(PENDING_STORE, 'readwrite').objectStore(PENDING_STORE).put(op);
  } catch {
    // Nothing useful to do. The caller has already been told it did not send.
  }
};

export const pendingOps = async (shopId: string): Promise<QueuedOp[]> => {
  const db = await openDb();
  if (!db || !shopId) return [];

  return new Promise((resolve) => {
    try {
      const request = db.transaction(PENDING_STORE, 'readonly').objectStore(PENDING_STORE).getAll();
      request.onsuccess = () => {
        const all = (request.result ?? []) as (QueuedOp | LegacyQueuedSale)[];
        /*
         * Oldest first, so a queue drains in the order things actually
         * happened. That matters more now than it did with sales alone: a
         * delivery and the sales out of it have to land in that order, or the
         * stock dips negative on the way through for no reason anybody could
         * explain afterwards.
         */
        resolve(
          all
            .map(normalise)
            .filter((op) => op.shopId === shopId)
            .sort((a, b) => a.queuedAt - b.queuedAt)
        );
      };
      request.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
};

export const removeOp = async (opId: string): Promise<void> => {
  const db = await openDb();
  if (!db) return;
  try {
    db.transaction(PENDING_STORE, 'readwrite').objectStore(PENDING_STORE).delete(opId);
  } catch {
    // Leaving it queued is safe: the server refuses a second recording of the
    // same named sale, so a stuck row costs a wasted request and nothing more.
  }
};
