import type { DatabaseQueryExecutor } from './database-query-executor.js';
import type { DatabaseTransactionManager } from './database-transaction-manager.js';
import { TransactionAbortedError } from '../error/transaction-aborted-error.js';
import { DomainError } from '../error/domain-error.js';

const GENERIC_REASON = 'The transaction was rolled back.';

/**
 * Runs `transactional()` and maps failures to `TransactionAbortedError` for HTTP mapping.
 * Preserves existing `DomainError` subclasses (including `TransactionAbortedError`), so a
 * message you throw on purpose still reaches the client.
 *
 * Any other error (driver errors, bugs) becomes a `TransactionAbortedError` with a fixed,
 * generic reason; the original error is kept only in `cause` for logging. Its message is
 * never sent to the client, because driver messages can reveal table names and SQL.
 */
export async function runTransaction<T>(
  manager: DatabaseTransactionManager,
  callback: (executor: DatabaseQueryExecutor) => Promise<T>,
): Promise<T> {
  try {
    return await manager.transactional(callback);
  } catch (error) {
    if (error instanceof DomainError) {
      throw error;
    }
    throw new TransactionAbortedError(GENERIC_REASON, error);
  }
}
