---
category: product
---

# Points / Loyalty System

Earn, spend, and adjust points with idempotent transactions, multi-layer balance protection, and admin-only adjustment. Balance is derived solely from the transaction ledger.

## Endpoints

| Method | Path                            | Auth          |
| ------ | ------------------------------- | ------------- |
| `GET`  | `/users/:userId/points`         | Self or admin |
| `GET`  | `/users/:userId/points/history` | Self or admin |
| `POST` | `/users/:userId/points/earn`    | Self or admin |
| `POST` | `/users/:userId/points/spend`   | Self or admin |
| `POST` | `/users/:userId/points/adjust`  | Admin only    |

## Schema

```sql
CREATE TABLE point_transactions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       TEXT    NOT NULL,  -- JWT sub
  type          TEXT    NOT NULL CHECK (type IN ('earn', 'spend', 'adjust', 'expire')),
  amount        INTEGER NOT NULL CHECK (amount > 0),
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  seq           INTEGER NOT NULL,  -- 1, 2, 3, ... per user
  description   TEXT    NOT NULL,
  reference_id  TEXT    UNIQUE,  -- idempotency key (nullable)
  created_at    TEXT    NOT NULL,
  UNIQUE (user_id, seq)
);
```

`CHECK (amount > 0)` prevents zero/negative amounts at the DB level.  
`CHECK (balance_after >= 0)` stops a single row from recording a negative balance.  
`UNIQUE (user_id, seq)` is what makes concurrent writes safe: every write reads the latest row, computes the next balance, and inserts with `seq + 1`. If two requests read the same latest row, only one INSERT succeeds; the other violates the UNIQUE constraint and the framework responds with `409 Conflict`, so the client can retry against the new balance. The CHECK constraint alone does **not** prevent a double spend: two spends that both read a balance of 100 and each spend 80 would both write `balance_after = 20`.

## Balance from ledger (no separate balance column)

```ts
import type { DatabaseQueryExecutor } from '@hideyukimori/nene2-framework';

async function getLatest(
  db: DatabaseQueryExecutor,
  userId: string,
): Promise<{ balance: number; seq: number }> {
  const row = await db.fetchOne(
    'SELECT balance_after, seq FROM point_transactions WHERE user_id = ? ORDER BY seq DESC LIMIT 1',
    [userId],
  );
  return row
    ? { balance: Number(row['balance_after']), seq: Number(row['seq']) }
    : { balance: 0, seq: 0 };
}
```

The latest `balance_after` is the current balance — no separate `users.balance` column to keep in sync.

## Idempotent transactions via `reference_id`

```ts
import { runTransaction, utcNowIso } from '@hideyukimori/nene2-framework';

async function earn(userId: string, amount: number, description: string, referenceId?: string) {
  // Check for existing transaction with same reference
  if (referenceId) {
    const existing = await executor.fetchOne(
      'SELECT id, balance_after FROM point_transactions WHERE reference_id = ?',
      [referenceId],
    );
    if (existing) {
      // idempotent — return original result
      return { id: Number(existing['id']), balanceAfter: Number(existing['balance_after']) };
    }
  }

  return runTransaction(transactionManager, async (tx) => {
    const latest = await getLatest(tx, userId);
    const balanceAfter = latest.balance + amount;
    const id = await tx.insert(
      'INSERT INTO point_transactions (user_id, type, amount, balance_after, seq, description, reference_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [
        userId,
        'earn',
        amount,
        balanceAfter,
        latest.seq + 1,
        description,
        referenceId ?? null,
        utcNowIso(),
      ],
    );
    return { id, balanceAfter };
  });
}
```

`UNIQUE reference_id` is the DB-level idempotency key. If two requests with the same reference race past the SELECT, the second INSERT violates the constraint and the framework responds with `409 Conflict` (`runTransaction` keeps the driver error as `cause`, and the error handler checks it).

## Multi-layer balance protection

```ts
import { DomainError, runTransaction, utcNowIso } from '@hideyukimori/nene2-framework';

export class InsufficientPointsError extends DomainError {
  constructor(
    readonly balance: number,
    readonly requested: number,
  ) {
    super(`Insufficient points: balance ${balance}, requested ${requested}`);
    this.name = 'InsufficientPointsError';
  }
}

async function spend(userId: string, amount: number, description: string) {
  return runTransaction(transactionManager, async (tx) => {
    const latest = await getLatest(tx, userId);

    // Layer 1 — application check (user-friendly error)
    if (latest.balance < amount) throw new InsufficientPointsError(latest.balance, amount);

    // Layer 2 — UNIQUE (user_id, seq): a concurrent write that read the same
    // balance makes this INSERT fail → 409, nothing is double-spent.
    // Layer 3 — CHECK (balance_after >= 0) as a last guard.
    const balanceAfter = latest.balance - amount;
    const id = await tx.insert(
      'INSERT INTO point_transactions (user_id, type, amount, balance_after, seq, description, reference_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [userId, 'spend', amount, balanceAfter, latest.seq + 1, description, null, utcNowIso()],
    );
    return { id, balanceAfter };
  });
}
```

`InsufficientPointsError` extends `DomainError`, so `runTransaction` rethrows it unchanged. Register a handler for it (for example `createSimpleDomainHandler(problems, { ExceptionClass: InsufficientPointsError, problemType: 'insufficient-points', title: 'Insufficient Points', status: 409 })` in `createApp({ domainHandlers })`, see [Errors](../reference/errors.md)); otherwise it becomes a `500`.

`classifyDatabaseError()` only recognises UNIQUE and FOREIGN KEY violations. A CHECK violation inside `runTransaction` results in `422 transaction-aborted` with the generic detail `The transaction was rolled back.`, which tells the client nothing useful, so do not rely on the CHECK constraint for the normal error path.

## Per-transaction earn cap

Prevent bulk fraud by capping the number of points that can be earned in a single transaction:

```ts
import { ValidationError, ValidationException } from '@hideyukimori/nene2-framework';

const MAX_EARN_PER_TX = 10_000;
if (amount > MAX_EARN_PER_TX) {
  throw new ValidationException([
    new ValidationError('amount', `max ${MAX_EARN_PER_TX} per transaction`, 'max_value'),
  ]);
}
```

`ValidationException` takes `ValidationError` instances; plain `{ field, message }` objects make the error handler itself throw, and the client gets a `500`.

## Framework features used

| Feature           | Import                                     |
| ----------------- | ------------------------------------------ |
| JWT sub           | `authSubFromContext`                       |
| Admin role check  | `c.get('authClaims')`                      |
| Atomic earn/spend | `runTransaction`                           |
| Idempotency key   | `UNIQUE reference_id` → 409                |
| Concurrent writes | `UNIQUE (user_id, seq)` → 409              |
| App errors        | `DomainError`, `createSimpleDomainHandler` |
| UTC timestamps    | `utcNowIso`                                |
| Validation        | `ValidationException`, `ValidationError`   |
