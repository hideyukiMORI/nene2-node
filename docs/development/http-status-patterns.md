# HTTP status patterns (framework defaults)

Statuses that `createApp()`, its middleware, and its default error handlers produce.

| Status | Problem `type`          | When                                                                                                                                                                                     |
| ------ | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `invalid-json`          | Empty, malformed or non-object JSON body read with `parseJsonObjectBody()` (`c.req.json()` gives 500 instead) — see [error-handling.md](error-handling.md#malformed-json-in-your-routes) |
| 401    | `unauthorized`          | Missing/invalid Bearer token (with `WWW-Authenticate`) or API key                                                                                                                        |
| 403    | `forbidden`             | `ResourceAccessDeniedError` (e.g. from `assertResourceOwner`)                                                                                                                            |
| 404    | `not-found`             | Unknown route, or `ResourceNotFoundError`                                                                                                                                                |
| 405    | `method-not-allowed`    | `POST /` and `POST /health` (includes `Allow: GET`)                                                                                                                                      |
| 409    | `conflict`              | DB unique violation, or `VersionConflictError`                                                                                                                                           |
| 413    | `payload-too-large`     | Body (by `Content-Length`, or counted bytes when chunked) above `NENE2_NODE_REQUEST_MAX_BODY_BYTES`                                                                                      |
| 422    | `validation-failed`     | `ValidationException` (with `errors[]`), or DB foreign-key violation                                                                                                                     |
| 422    | `transaction-aborted`   | `TransactionAbortedError` (e.g. from `runTransaction()`)                                                                                                                                 |
| 429    | `too-many-requests`     | Throttle limit hit (includes `Retry-After` and `X-RateLimit-*` headers)                                                                                                                  |
| 500    | `internal-server-error` | Unhandled exception (generic detail when debug is off)                                                                                                                                   |
| 503    | — (health JSON)         | Degraded `/health` when a dependency check fails                                                                                                                                         |

## 405 pattern

Only the system routes `/` and `/health` register `POST` handlers that return 405 with `Allow: GET`. For your own routes, Hono matches path and method together: a request with an unregistered method on a known path falls through to `app.notFound` and answers **404**. Register explicit handlers if you want 405 there:

```typescript
import { createApp, problemDetailsFromContext } from '@hideyukimori/nene2-framework';

const { app, problems } = await createApp();

app.get('/orders', (c) => c.json({ items: [] }));
app.on(['PUT', 'PATCH', 'DELETE'], '/orders', (c) => {
  const response = problemDetailsFromContext(
    problems,
    c,
    'method-not-allowed',
    'Method Not Allowed',
    405,
    `The ${c.req.method} method is not allowed for this resource.`,
  );
  response.headers.set('Allow', 'GET');
  return response;
});
```

## References

- [api-error-responses.md](api-error-responses.md)
- [error-handling.md](error-handling.md)
