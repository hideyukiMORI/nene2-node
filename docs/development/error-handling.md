# Error handling (`resolveHttpError`)

`createApp()` installs `resolveHttpError()` as Hono's `onError`: it maps every thrown error to an RFC 9457 response.

## Dispatch order

| Order | Type                           | Status      | Problem `type`                     |
| ----- | ------------------------------ | ----------- | ---------------------------------- |
| 1     | `JsonBodyParseException`       | 400         | `invalid-json`                     |
| 2     | `ValidationException`          | 422         | `validation-failed` (+ `errors[]`) |
| 3     | DB unique constraint           | 409         | `conflict`                         |
| 4     | DB foreign-key constraint      | 422         | `validation-failed`                |
| 5     | `DomainExceptionHandler` chain | per handler | e.g. `not-found`                   |
| 6     | Fallback                       | 500         | `internal-server-error`            |

## Malformed JSON in your routes

Read request bodies with `parseJsonObjectBody(c.req.raw)`. When the body is empty, is not valid JSON, or is not a JSON object, it throws `JsonBodyParseException`, which row 1 maps to **400** `invalid-json`. Nothing needs to be registered.

`await c.req.json()` is different: on a malformed body Hono throws a `SyntaxError`, which falls through to row 6, so the client gets **500**, not 400.

```typescript
import { createApp, parseJsonObjectBody } from '@hideyukimori/nene2-framework';

const { app } = await createApp();

app.post('/orders', async (c) => {
  const body = await parseJsonObjectBody(c.req.raw); // Record<string, unknown>
  // validate body ...
  return c.json({ received: body }, 201);
});
```

## Your own error classes

An error class of your own (for example `InsufficientStockError`) becomes a 500 unless a handler for it is in `domainHandlers`. Register one with `createSimpleDomainHandler()`:

```typescript
import {
  createApp,
  createProblemDetailsFactory,
  createSimpleDomainHandler,
  DomainError,
  loadAppSettings,
} from '@hideyukimori/nene2-framework';

class InsufficientStockError extends DomainError {}

const settings = loadAppSettings();
const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);

const { app } = await createApp({
  settings,
  domainHandlers: [
    createSimpleDomainHandler(problems, {
      ExceptionClass: InsufficientStockError,
      problemType: 'conflict',
      title: 'Conflict',
      status: 409,
      detailFromError: (error) => error.message,
    }),
  ],
});

app.post('/orders', () => {
  throw new InsufficientStockError('Not enough stock for this order.');
});
```

For "not found" you can instead throw the built-in `ResourceNotFoundError(label, id)`, which is handled by default.

## Domain handlers

Register with `createApp({ domainHandlers: [...] })` to append handlers after the **default** set:

| Error                       | Status | Problem `type`        |
| --------------------------- | ------ | --------------------- |
| `TransactionAbortedError`   | 422    | `transaction-aborted` |
| `VersionConflictError`      | 409    | `conflict`            |
| `ResourceAccessDeniedError` | 403    | `forbidden`           |
| `ResourceNotFoundError`     | 404    | `not-found`           |

When examples are enabled, handlers for the example note/tag not-found errors come next, then yours. Handlers run in array order; the first whose `supports(error)` returns true wins. Because the defaults come first, a handler of yours cannot override how these four errors are rendered.

`createSimpleDomainHandler(problems, options)` builds a handler from `{ ExceptionClass, problemType, title, status }` plus an optional fixed `detail`, `detailFromError(error)`, or `extensionsFromError(error)`. Build `problems` with `createProblemDetailsFactory(settings.problemDetailsBaseUrl)` before calling `createApp()`, as above, so the `type` URIs match the rest of the app.

## Debug mode

When `NENE2_NODE_APP_DEBUG=true` (the default outside production), unexpected errors are printed to stderr and the 500 `detail` includes `Error.message`. Debug mode also prints the `cause` of a `TransactionAbortedError`, which is where `runTransaction()` keeps the original error (see [Transactions](transactions.md)). Production must keep debug **false** to avoid leaking internals. With debug false, the framework does not log the exception at all; only the request log line (status 500, request id) remains.

## 404 routing

`app.notFound` runs for unknown paths — this is **not** the same as a domain not-found error:

| Source         | Trigger                                                                                  | `type`      | Typical detail                          |
| -------------- | ---------------------------------------------------------------------------------------- | ----------- | --------------------------------------- |
| `app.notFound` | No route matched (including one of your own paths requested with an unregistered method) | `not-found` | `The requested resource was not found.` |
| Domain handler | `ResourceNotFoundError` or your own handler                                              | `not-found` | generic or entity-specific, per handler |

## References

- [api-error-responses.md](api-error-responses.md)
- [database-constraint-errors.md](database-constraint-errors.md)
- [http-status-patterns.md](http-status-patterns.md)
