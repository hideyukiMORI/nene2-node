import { describe, expect, it } from 'vitest';

import { runTransaction } from '../../src/database/run-transaction.js';
import { openSqliteDatabase } from '../../src/database/open-sqlite-database.js';
import { SqliteTransactionManager } from '../../src/database/sqlite-transaction-manager.js';
import { TransactionAbortedError } from '../../src/error/transaction-aborted-error.js';
import { ValidationError } from '../../src/validation/validation-error.js';
import { ValidationException } from '../../src/validation/validation-exception.js';

describe('runTransaction', () => {
  it('wraps callback errors as TransactionAbortedError', async () => {
    const manager = new SqliteTransactionManager(openSqliteDatabase(':memory:'));
    await expect(
      runTransaction(manager, () => {
        throw new Error('insufficient stock');
      }),
    ).rejects.toThrow(TransactionAbortedError);
  });

  it('does not expose the original error message, but keeps it as cause (#199)', async () => {
    const manager = new SqliteTransactionManager(openSqliteDatabase(':memory:'));
    const original = new Error('no such table: secret_internal_table');
    const caught = await runTransaction(manager, () => {
      throw original;
    }).catch((error: unknown) => error);
    expect(caught).toBeInstanceOf(TransactionAbortedError);
    const aborted = caught as TransactionAbortedError;
    expect(aborted.reason).toBe('The transaction was rolled back.');
    expect(aborted.message).not.toContain('secret_internal_table');
    expect(aborted.cause).toBe(original);
  });

  it('passes a TransactionAbortedError thrown on purpose through unchanged', async () => {
    const manager = new SqliteTransactionManager(openSqliteDatabase(':memory:'));
    const own = new TransactionAbortedError('Insufficient stock.');
    await expect(
      runTransaction(manager, () => {
        throw own;
      }),
    ).rejects.toBe(own);
  });

  it('passes ValidationException through so the 422 field errors are kept', async () => {
    const manager = new SqliteTransactionManager(openSqliteDatabase(':memory:'));
    const invalid = new ValidationException([
      new ValidationError('qty', 'Must be positive.', 'min'),
    ]);
    await expect(
      runTransaction(manager, () => {
        throw invalid;
      }),
    ).rejects.toBe(invalid);
  });

  it('commits successful work', async () => {
    const db = openSqliteDatabase(':memory:');
    const manager = new SqliteTransactionManager(db);
    await runTransaction(manager, async (executor) => {
      await executor.execute('CREATE TABLE t (id INTEGER PRIMARY KEY, n TEXT)');
      await executor.insert('INSERT INTO t (n) VALUES (?)', ['ok']);
    });
    const manager2 = new SqliteTransactionManager(db);
    const row = await runTransaction(manager2, async (executor) =>
      executor.fetchOne('SELECT n FROM t'),
    );
    expect(row?.['n']).toBe('ok');
  });
});
