# Database transactions

Use `database.transactionManager.transactional()` for atomic writes, or **`runTransaction()`** when rollback reasons should surface as Problem Details.

Both take a callback that receives a transaction-bound `DatabaseQueryExecutor`. Run every statement of the transaction through that executor, not through `database.queryExecutor`: on MySQL and PostgreSQL the outer executor uses other pool connections and is outside the transaction.

## `transactional`

```ts
import { createApp } from '@hideyukimori/nene2-framework';

const { database } = await createApp();
const transactionManager = database!.transactionManager!; // set whenever a DB URL is configured

const orderId = await transactionManager.transactional(async (tx) => {
  const id = await tx.insert('INSERT INTO orders (label) VALUES (?)', ['first']);
  await tx.execute('UPDATE stock SET quantity = quantity - 1 WHERE sku = ?', ['A-1']);
  return id;
});
```

If the callback throws, the transaction is rolled back and the error is rethrown unchanged. If it propagates out of a route, it is mapped like any other error: `DomainError`s with a handler and unique / foreign-key violations get their usual responses; anything else is a generic **500**.

## `runTransaction`

```ts
import { createApp, runTransaction, TransactionAbortedError } from '@hideyukimori/nene2-framework';

const { database } = await createApp();

await runTransaction(database!.transactionManager!, async (tx) => {
  await tx.execute('UPDATE accounts SET balance = balance - ? WHERE id = ?', [100, 1]);
  const row = await tx.fetchOne('SELECT balance FROM accounts WHERE id = ?', [1]);
  if (row === undefined || Number(row['balance']) < 0) {
    throw new TransactionAbortedError('Insufficient balance.'); // → HTTP 422, reason "Insufficient balance."
  }
});
```

`runTransaction()` rolls back the same way, then decides what to rethrow:

- A `DomainError` (including a `TransactionAbortedError` you throw yourself), a `ValidationException` or a `JsonBodyParseException` is rethrown unchanged, so it keeps its own status and message.
- Any other error (a driver error, a bug) is wrapped in a `TransactionAbortedError` whose message and `reason` are the fixed text `The transaction was rolled back.`. The original error is kept in `cause`.

`createApp()` registers `createTransactionAbortedHandler` by default, so clients receive **422** with `type: transaction-aborted` instead of **500**:

```json
{
  "type": "https://nene2.dev/problems/transaction-aborted",
  "title": "Transaction Aborted",
  "status": 422,
  "detail": "The transaction was rolled back.",
  "instance": "/transfers",
  "reason": "The transaction was rolled back."
}
```

The driver's message (for example `no such table: orders`) never reaches the client. With `NENE2_NODE_APP_DEBUG=true` the original error in `cause` is printed to stderr; log `cause` yourself if you need it in production. To give the client a specific reason, throw a `TransactionAbortedError` (or another `DomainError` with a handler) with a client-safe message, as above.

Unique and foreign-key violations still produce the generic **409** / **422** responses described in [database-constraint-errors.md](database-constraint-errors.md), because the original error is kept as `cause`.
