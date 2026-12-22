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

If the callback throws, the transaction is rolled back and the error is rethrown unchanged. Thrown out of a route, it is then mapped like any other error: `DomainError`s with a handler and unique / foreign-key violations get their usual responses; anything else is a generic **500**.

## `runTransaction`

```ts
import { createApp, runTransaction } from '@hideyukimori/nene2-framework';

const { database } = await createApp();

await runTransaction(database!.transactionManager!, async (tx) => {
  await tx.execute('UPDATE accounts SET balance = balance - ? WHERE id = ?', [100, 1]);
  // throw new Error('business rule failed') → TransactionAbortedError → HTTP 422
});
```

`runTransaction()` rolls back the same way, then rethrows `DomainError`s unchanged and wraps every other error in `TransactionAbortedError`. `createApp()` registers `createTransactionAbortedHandler` by default, so clients receive **422** with `type: transaction-aborted` instead of **500**.

The 422 body carries the original error's message as `detail` and `reason`, in production too. For an unexpected driver error that is the raw database message (for example `no such table: orders`). Throw errors with client-safe messages inside the callback, or use `transactional()` when unexpected failures should stay a generic 500. Unique and foreign-key violations are still answered with the generic **409** / **422** of [database-constraint-errors.md](database-constraint-errors.md), because the original error is kept as `cause`.
