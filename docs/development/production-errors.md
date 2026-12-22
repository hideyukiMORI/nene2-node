# Production error disclosure

Controls what clients see when `NENE2_NODE_APP_ENV=production` and `NENE2_NODE_APP_DEBUG=false`.

## Problem Details

| Field      | Production behavior                                                      |
| ---------- | ------------------------------------------------------------------------ |
| `type`     | Stable URI — always present                                              |
| `title`    | English summary                                                          |
| `status`   | HTTP code                                                                |
| `detail`   | Generic for 500 (`An unexpected error occurred.`) — no exception message |
| `errors[]` | Validation only — the messages you put in `ValidationError`              |

## What the framework keeps out of JSON

For errors it handles itself (500 fallback, database constraint mapping, auth, throttle, 404/405), the response never contains:

- Stack traces
- SQL fragments or driver messages
- File paths from Node internals
- JWT segments or API keys

## Where error text does reach the client

- **`runTransaction()`** wraps any error that is not a `DomainError` in `TransactionAbortedError`, and the default handler copies its message into the 422 response as both `detail` and `reason` — **in production too**. A driver error inside the transaction therefore sends the raw database message (for example `no such table: orders`) to the client. Unique and foreign-key violations are the exception: they are still mapped to the generic 409/422. To avoid leaking, catch errors inside the callback and throw your own `DomainError` subclass with a safe message (`runTransaction()` rethrows `DomainError`s unchanged), or use `transactionManager.transactional()` directly so unexpected errors become a generic 500. See [transactions.md](transactions.md).
- **Your own domain handlers** decide their `detail`: with `createSimpleDomainHandler`, `detailFromError` sends the error message as-is, so only use it for messages written for clients.
- `VersionConflictError` and `ResourceAccessDeniedError` responses include the resource label and id you passed (`resource`, `resourceId`).

## Debug mode

`NENE2_NODE_APP_DEBUG=true` includes `Error.message` in 500 `detail` and logs to stderr — **forbidden in production** deployments. With debug off, the framework does not log unhandled errors at all; see [error-handling.md](error-handling.md#debug-mode).

## References

- [error-handling.md](error-handling.md)
- [api-error-responses.md](api-error-responses.md)
- [production-deployment.md](production-deployment.md)
