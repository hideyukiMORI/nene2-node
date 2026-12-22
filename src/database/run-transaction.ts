import type { DatabaseQueryExecutor } from './database-query-executor.js';
import type { DatabaseTransactionManager } from './database-transaction-manager.js';
import { TransactionAbortedError } from '../error/transaction-aborted-error.js';
import { DomainError } from '../error/domain-error.js';
import { JsonBodyParseException } from '../http/json-body-parse-exception.js';
import { ValidationException } from '../validation/validation-exception.js';

const GENERIC_REASON = 'The transaction was rolled back.';

/**
 * Runs `transactional()` and maps failures to `TransactionAbortedError` for HTTP mapping.
 * Preserves existing `DomainError` subclasses (including `TransactionAbortedError`),
 * `ValidationException` and `JsonBodyParseException`, so errors you throw on purpose keep their
 * status and message.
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
    // Errors meant for the client keep their own status and message.
    if (
      error instanceof DomainError ||
      error instanceof ValidationException ||
      error instanceof JsonBodyParseException
    ) {
      throw error;
    }
    throw new TransactionAbortedError(GENERIC_REASON, error);
  }
}
