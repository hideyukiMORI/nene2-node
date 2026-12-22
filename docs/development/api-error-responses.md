# API Error Response Policy

Public JSON API errors use **RFC 9457 Problem Details**, with the same shapes and problem types as the PHP [NENE2](https://github.com/hideyukiMORI/NENE2) framework.

## Position

API errors are **contracts**. They must be stable, documented in OpenAPI, and safe for clients, MCP tools, and tests.

## Response format

- `Content-Type: application/problem+json`
- Single factory: `createProblemDetailsFactory()` (exported) — do not build Problem Details JSON by hand in handlers.

### Base shape

```json
{
  "type": "https://nene2.dev/problems/not-found",
  "title": "Not Found",
  "status": 404,
  "detail": "The requested resource was not found.",
  "instance": "/examples/notes/1"
}
```

### Required fields

| Field    | Rule                                    |
| -------- | --------------------------------------- |
| `type`   | Stable URI, not an exception class name |
| `title`  | Short English summary                   |
| `status` | HTTP status code                        |

### Optional fields

| Field      | Rule                                 |
| ---------- | ------------------------------------ |
| `detail`   | Safe English detail; no internals    |
| `instance` | Request path or correlation id       |
| `errors`   | Validation failures only (see below) |

### `errors[]` item shape (validation)

Each entry matches `ValidationError.toJSON()`:

```json
{ "field": "title", "message": "Title is required.", "code": "required" }
```

- `field` — dot-path or simple name
- `message` — English, safe for clients
- `code` — stable snake_case machine code (`required`, `out_of_range`, …)

## Problem `type` URIs

Canonical pattern (the default base URL, overridable with `PROBLEM_DETAILS_BASE_URL`):

```text
https://nene2.dev/problems/{problem-name}
```

Examples:

- `https://nene2.dev/problems/not-found`
- `https://nene2.dev/problems/validation-failed`
- `https://nene2.dev/problems/unauthorized`
- `https://nene2.dev/problems/forbidden`
- `https://nene2.dev/problems/internal-server-error`

Treat these URIs as part of your API contract: once clients depend on a `type`, change it only in a versioned, announced release.

## Validation failures

Status **422** (or the status defined in OpenAPI for the operation). Type `validation-failed`.

```json
{
  "type": "https://nene2.dev/problems/validation-failed",
  "title": "Validation Failed",
  "status": 422,
  "detail": "The request contains invalid values.",
  "errors": [
    {
      "field": "title",
      "message": "Title must not be empty.",
      "code": "required"
    }
  ]
}
```

Each item requires `field`, `message`, and `code` (stable machine-readable English snake_case).

## Exception boundary

| Source                      | Public mapping                               |
| --------------------------- | -------------------------------------------- |
| Domain / application errors | Stable `type` + safe `detail`                |
| Routing                     | `not-found`, `method-not-allowed`            |
| Validation                  | `validation-failed` + `errors`               |
| Unexpected errors           | `internal-server-error` — **no stack trace** |

## Prohibited in public responses

- Stack traces
- SQL or query text
- File system paths
- Secrets, tokens, API keys
- Raw internal exception messages

The framework's own fallback follows this rule when `NENE2_NODE_APP_DEBUG` is false: an unhandled error becomes a 500 with the generic detail `An unexpected error occurred.`. With `NENE2_NODE_APP_DEBUG=true` (the default outside production), the 500 `detail` carries `Error.message`.

`runTransaction()` follows the rule too: an unexpected error inside the transaction (for example a driver error such as `no such table: orders`) becomes a 422 `transaction-aborted` whose `detail` and `reason` are the fixed text `The transaction was rolled back.`. The original error stays in `cause` for logging. See [transactions.md](transactions.md).

## Logging

- `requestLoggingMiddleware` (installed by `createApp()`) writes one JSON line per request with the request id and the final status, so a 500 shows up there.
- The error itself is printed to stderr only when `NENE2_NODE_APP_DEBUG` is true. With debug off (the production default), the framework does not log the exception or its stack, so log it in your own code, where the context is available.
- Never log secrets, passwords, or full auth headers.

## Building Problem Details in handlers

Prefer throwing and letting `createApp()`'s error hook build the response. For validation failures, throw `ValidationException` with `ValidationError` items — the hook returns **422** with `errors[]`:

```typescript
import { ValidationError, ValidationException } from '@hideyukimori/nene2-framework';

throw new ValidationException([
  new ValidationError('title', 'Title must not be empty.', 'required'),
]);
// or, for one field:
throw ValidationException.single('title', 'Title must not be empty.', 'required');
```

When a handler must return a Problem Details response directly, use the `problems` factory returned by `createApp()` with `problemDetailsFromContext()`:

```typescript
import { createApp, problemDetailsFromContext } from '@hideyukimori/nene2-framework';

const { app, problems } = await createApp();

app.post('/orders/:id/cancel', async (c) => {
  const order = await orders.findById(c.req.param('id'));
  if (order?.status === 'shipped') {
    return problemDetailsFromContext(
      problems,
      c,
      'order-already-shipped',
      'Order Already Shipped',
      409,
      'A shipped order cannot be cancelled.',
    );
  }
  // ...
  return c.json({ status: 'cancelled' });
});
```

For a missing row, throw `ResourceNotFoundError(label, id)` instead: `createApp()` maps it to the standard 404 by default.

`createApp()` installs `resolveHttpError()` as `app.onError` and `problemDetailsFromContext()` as `app.notFound`, so uncaught errors and unknown routes already produce Problem Details responses.

## Testing

Every error-path test should assert:

- HTTP status
- `Content-Type` includes `application/problem+json`
- `type` URI
- `title` present
- `errors` structure when applicable

## References

- [error-handling.md](error-handling.md) — how thrown errors map to responses
- [production-errors.md](production-errors.md) — what clients see in production
- PHP NENE2: [api-error-responses.md](https://github.com/hideyukiMORI/NENE2/blob/main/docs/development/api-error-responses.md)
