# Production error disclosure

This page describes what clients see when `NENE2_NODE_APP_ENV=production` and `NENE2_NODE_APP_DEBUG=false`.

## Problem Details

| Field      | Production behavior                                                      |
| ---------- | ------------------------------------------------------------------------ |
| `type`     | Stable URI — always present                                              |
| `title`    | English summary                                                          |
| `status`   | HTTP code                                                                |
| `detail`   | Generic for 500 (`An unexpected error occurred.`) — no exception message |
| `errors[]` | Validation only — the messages you put in `ValidationError`              |

## What the framework keeps out of JSON

For errors it handles itself (500 fallback, database constraint mapping, errors wrapped by `runTransaction()`, auth, throttle, 404/405), the response never contains:

- Stack traces
- SQL fragments or driver messages
- File paths from Node internals
- JWT segments or API keys

## Where error text does reach the client

- **`TransactionAbortedError` you throw yourself** — the default handler copies its message into the 422 response as both `detail` and `reason`, so write it for clients. Errors that `runTransaction()` wraps (driver errors, bugs) carry only the fixed text `The transaction was rolled back.`; the original error is kept in `cause` and printed only when debug is on. See [transactions.md](transactions.md).
- **Your own domain handlers** decide their `detail`: with `createSimpleDomainHandler`, `detailFromError` sends the error message as-is, so only use it for messages written for clients.
- `VersionConflictError` and `ResourceAccessDeniedError` responses include the resource label and id you passed (`resource`, `resourceId`).

## Debug mode

`NENE2_NODE_APP_DEBUG=true` includes `Error.message` in the 500 `detail` and logs the error to stderr — **forbidden in production** deployments. With debug off, the framework does not log unhandled errors at all; see [error-handling.md](error-handling.md#debug-mode).

## References

- [error-handling.md](error-handling.md)
- [api-error-responses.md](api-error-responses.md)
- [production-deployment.md](production-deployment.md)
