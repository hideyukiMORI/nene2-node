# Error handling (`resolveHttpError`)

`createApp()` installs `resolveHttpError()` as Hono's `onError`: it maps every thrown error to an RFC 9457 response.

## Dispatch order

| Order | Type                                        | Status      | Problem `type`                     |
| ----- | ------------------------------------------- | ----------- | ---------------------------------- |
| 1     | Invalid JSON in the built-in example routes | 400         | `invalid-json`                     |
| 2     | `ValidationException`                       | 422         | `validation-failed` (+ `errors[]`) |
| 3     | DB unique constraint                        | 409         | `conflict`                         |
| 4     | DB foreign-key constraint                   | 422         | `validation-failed`                |
| 5     | `DomainExceptionHandler` chain              | per handler | e.g. `not-found`                   |
| 6     | Fallback                                    | 500         | `internal-server-error`            |

## Malformed JSON in your routes

The 400 `invalid-json` mapping (row 1) applies only to the framework's internal body parser, which is not exported. In your own routes, `await c.req.json()` on a malformed body throws a `SyntaxError`, which falls through to row 6: the client gets **500**, not 400.

Map it yourself — throw a dedicated error and register a handler for it:

```typescript
import type { Context } from 'hono';
import {
  createApp,
  createProblemDetailsFactory,
  createSimpleDomainHandler,
  DomainError,
  loadAppSettings,
} from '@hideyukimori/nene2-framework';

class InvalidJsonError extends DomainError {}

async function readJson(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new InvalidJsonError('Request body contains invalid JSON.');
  }
}

const settings = loadAppSettings();
const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);

const { app } = await createApp({
  settings,
  domainHandlers: [
    createSimpleDomainHandler(problems, {
      ExceptionClass: InvalidJsonError,
      problemType: 'invalid-json',
      title: 'Invalid JSON',
      status: 400,
      detail: 'Request body contains invalid JSON.',
    }),
  ],
});

app.post('/orders', async (c) => {
  const body = await readJson(c);
  // validate body ...
  return c.json({ received: body }, 201);
});
```

The same registration is needed for **any** error class of your own (for example an `OrderNotFoundError`): without a handler in `domainHandlers` it becomes a 500. For "not found" you can instead throw the built-in `ResourceNotFoundError(label, id)`, which is handled by default.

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

When `NENE2_NODE_APP_DEBUG=true` (the default outside production), unexpected errors are printed to stderr and the 500 `detail` includes `Error.message`. Production must keep debug **false** to avoid leaking internals. With debug false, the framework does not log the exception at all; only the request log line (status 500, request id) remains.

## 404 routing

`app.notFound` runs for unknown paths — **not** the same as domain not-found:

| Source         | Trigger                                                                              | `type`      | Typical detail                          |
| -------------- | ------------------------------------------------------------------------------------ | ----------- | --------------------------------------- |
| `app.notFound` | No route matched (including a known path with an unregistered method on your routes) | `not-found` | `The requested resource was not found.` |
| Domain handler | `ResourceNotFoundError` or your own handler                                          | `not-found` | generic or entity-specific, per handler |

## References

- [api-error-responses.md](api-error-responses.md)
- [database-constraint-errors.md](database-constraint-errors.md)
- [http-status-patterns.md](http-status-patterns.md)
