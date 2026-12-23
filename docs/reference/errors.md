# Errors and domain guards

Domain error classes, the handlers that turn them into Problem Details, the central error resolver,
and the guard functions that throw these errors (ownership, tenant scope, optimistic concurrency).

See [Error handling](../development/error-handling.md) and
[HTTP status patterns](../development/http-status-patterns.md).

## How a thrown error becomes a response

`createApp()` sends every error thrown from a route to [`resolveHttpError()`](#resolvehttperror),
which checks in this order and uses the first match:

| Order | Error                                                      | Status      | Problem type                            |
| ----- | ---------------------------------------------------------- | ----------- | --------------------------------------- |
| 1     | [`JsonBodyParseException`](http.md#jsonbodyparseexception) | 400         | `invalid-json`                          |
| 2     | [`ValidationException`](validation.md#validationexception) | 422         | `validation-failed`, with `errors`      |
| 3     | database unique-constraint violation                       | 409         | `conflict`                              |
| 4     | database foreign-key violation                             | 422         | `validation-failed` (no `errors` array) |
| 5     | first domain handler whose `supports()` returns `true`     | per handler | per handler                             |
| 6     | anything else                                              | 500         | `internal-server-error`                 |

Constraint violations are detected with [`classifyDatabaseError()`](#classifydatabaseerror).

### Handlers registered by `createApp()`

These four are always registered, in this order, before any handler you pass in `domainHandlers`:

| Error                       | Status | Problem type          | `detail`                                              | Extension fields                                       |
| --------------------------- | ------ | --------------------- | ----------------------------------------------------- | ------------------------------------------------------ |
| `TransactionAbortedError`   | 422    | `transaction-aborted` | the error message                                     | `reason`                                               |
| `VersionConflictError`      | 409    | `conflict`            | the error message                                     | `resource`, `resourceId`, `expectedVersion` (when set) |
| `ResourceAccessDeniedError` | 403    | `forbidden`           | `You do not have permission to access this resource.` | `resource`, `resourceId`                               |
| `ResourceNotFoundError`     | 404    | `not-found`           | `The requested resource was not found.`               | none                                                   |

The `404` body does not include the resource label or id, so a row in another scope looks the same
as a row that does not exist.

## Error classes

### `DomainError`

```ts
class DomainError extends Error {
  constructor(message?: string); // default 'Domain error'
}
```

Base class for domain failures. Extend it for your own errors and register a handler with
[`createSimpleDomainHandler()`](#createsimpledomainhandler). A `DomainError` without a matching
handler becomes a `500`.

[`runTransaction()`](database.md#runtransaction) rethrows `DomainError` subclasses unchanged instead
of wrapping them.

### `ResourceNotFoundError`

```ts
class ResourceNotFoundError extends DomainError {
  constructor(readonly resourceLabel: string, readonly resourceId: string | number);
}
```

Message: `` `${resourceLabel} ${resourceId} not found` ``. Maps to `404`. Also thrown by
[`assertTenantScope()`](#asserttenantscope).

### `ResourceAccessDeniedError`

```ts
class ResourceAccessDeniedError extends DomainError {
  constructor(readonly resourceLabel: string, readonly resourceId: string | number);
}
```

Message: `` `Access denied for ${resourceLabel} ${resourceId}` ``. Maps to `403`. Thrown by
[`assertResourceOwner()`](#assertresourceowner).

### `VersionConflictError`

```ts
class VersionConflictError extends DomainError {
  constructor(
    readonly resourceLabel: string,
    readonly resourceId: string | number,
    readonly expectedVersion?: number,
  );
}
```

Message: `` `Version conflict for ${resourceLabel} ${resourceId}` ``, followed by
`` ` (expected version N)` `` when `expectedVersion` is given. Maps to `409`.

### `TransactionAbortedError`

```ts
class TransactionAbortedError extends DomainError {
  constructor(readonly reason: string, readonly cause?: unknown);
}
```

The message is `reason`. Maps to `422` with `reason` in the body. Throw it yourself inside a
transaction to roll back when a business rule is violated; the `reason` is sent to the client, so do not put
internal details in it. When [`runTransaction()`](database.md#runtransaction) creates it from an
unexpected error, `reason` is the fixed text `The transaction was rolled back.` and the original
error is in `cause`.

## Handler factories

Each factory takes the app's `ProblemDetailsFactory` and returns a `DomainExceptionHandler` with the
mapping shown in [the table above](#handlers-registered-by-createapp). `createApp()` already
registers all four; call them yourself only when you build error handling without `createApp()`.

```ts
function createTransactionAbortedHandler(problems: ProblemDetailsFactory): DomainExceptionHandler;
function createVersionConflictHandler(problems: ProblemDetailsFactory): DomainExceptionHandler;
function createResourceAccessDeniedHandler(problems: ProblemDetailsFactory): DomainExceptionHandler;
function createResourceNotFoundHandler(problems: ProblemDetailsFactory): DomainExceptionHandler;
```

### `createTransactionAbortedHandler`

`TransactionAbortedError` → `422 transaction-aborted`.

### `createVersionConflictHandler`

`VersionConflictError` → `409 conflict`.

### `createResourceAccessDeniedHandler`

`ResourceAccessDeniedError` → `403 forbidden`.

### `createResourceNotFoundHandler`

`ResourceNotFoundError` → `404 not-found`.

## Custom handlers

### `DomainExceptionHandler`

```ts
interface DomainExceptionHandler {
  supports(error: unknown): boolean;
  handle(error: unknown, c: Context): Response;
}
```

### `SimpleDomainHandlerOptions`

| Option                | Type                                                  | Meaning                                                                   |
| --------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------- |
| `ExceptionClass`      | `abstract new (...args: never[]) => Error`            | Errors that are `instanceof` this class are handled.                      |
| `problemType`         | `string`                                              | Appended to the factory base URL to form `type`.                          |
| `title`               | `string`                                              | `title`                                                                   |
| `status`              | `number`                                              | HTTP status                                                               |
| `detail`              | `string`                                              | Fixed `detail`. Optional.                                                 |
| `detailFromError`     | `(error: Error) => string`                            | Builds `detail` from the error; takes precedence over `detail`. Optional. |
| `extensionsFromError` | `(error: Error) => Readonly<Record<string, unknown>>` | Extra top-level body fields. Optional.                                    |

### `createSimpleDomainHandler`

```ts
function createSimpleDomainHandler(
  problems: ProblemDetailsFactory,
  options: SimpleDomainHandlerOptions,
): DomainExceptionHandler;
```

Returns a handler that matches with `instanceof options.ExceptionClass` and responds through
[`problemDetailsFromContext()`](http.md#problemdetailsfromcontext), so `instance` is the request path.
An extension key that is a reserved field (`type`, `title`, `status`, `detail`, `instance`) makes the
handler throw.

```ts
import {
  DomainError,
  createApp,
  createProblemDetailsFactory,
  createSimpleDomainHandler,
  loadAppSettings,
} from '@hideyukimori/nene2-framework';

class InsufficientStockError extends DomainError {
  constructor(readonly sku: string) {
    super(`Not enough stock for ${sku}`);
    this.name = 'InsufficientStockError';
  }
}

const settings = loadAppSettings();
const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);

const { app } = await createApp({
  settings,
  domainHandlers: [
    createSimpleDomainHandler(problems, {
      ExceptionClass: InsufficientStockError,
      problemType: 'insufficient-stock',
      title: 'Insufficient Stock',
      status: 409,
      detailFromError: (error) => error.message,
      extensionsFromError: (error) => ({ sku: (error as InsufficientStockError).sku }),
    }),
  ],
});
```

The handlers are needed before `createApp()` returns its own `problems`, so the example builds a
factory from the same settings; both produce the same `type` URLs.

## `resolveHttpError`

```ts
function resolveHttpError(options: ResolveHttpErrorOptions): Response;
```

Maps an error to a Problem Details response using the [order above](#how-a-thrown-error-becomes-a-response).
`createApp()` installs it as the Hono `onError` handler; call it directly only for a custom error
handler.

For the `500` fallback:

- When `appDebug` is `true`, the error is written with `console.error` and `detail` is the error
  message (for `Error` instances).
- When `appDebug` is `false`, `detail` is `An unexpected error occurred.` and nothing is logged.

When `appDebug` is `true` and the error is a `TransactionAbortedError` with a `cause`, the `cause` is
also written with `console.error` before the `422` response is built.

See [Production errors](../development/production-errors.md).

### `ResolveHttpErrorOptions`

```ts
interface ResolveHttpErrorOptions {
  readonly problems: ProblemDetailsFactory;
  readonly c: Context;
  readonly error: unknown;
  readonly appDebug: boolean;
  readonly domainHandlers: readonly DomainExceptionHandler[];
}
```

## `classifyDatabaseError`

```ts
function classifyDatabaseError(error: unknown): DatabaseConstraintKind | undefined;
```

Recognizes constraint violations from the three supported drivers. It checks `error` and then
`error.cause`.

| Driver          | `unique`                                                                         | `foreign_key`                                                                             |
| --------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| MySQL (mysql2)  | `errno` 1062 or `code` `ER_DUP_ENTRY`                                            | `errno` 1452 or `code` `ER_NO_REFERENCED_ROW_2`                                           |
| PostgreSQL (pg) | `code` `23505`                                                                   | `code` `23503`                                                                            |
| SQLite          | `code` `SQLITE_CONSTRAINT_UNIQUE` or message contains `UNIQUE constraint failed` | `code` `SQLITE_CONSTRAINT_FOREIGNKEY` or message contains `FOREIGN KEY constraint failed` |

Returns `undefined` for anything else. See
[Database constraint errors](../development/database-constraint-errors.md).

Because `cause` is checked, a constraint error wrapped by `runTransaction()` in a
`TransactionAbortedError` is still mapped to `409` or `422` by `resolveHttpError()`, before the
domain handlers run.

### `DatabaseConstraintKind`

```ts
type DatabaseConstraintKind = 'unique' | 'foreign_key';
```

## Ownership and tenant guards

`bearerTokenMiddleware` stores the verified token claims in the Hono context as `authClaims`. Read
them with `c.get('authClaims')`. See [Resource ownership](../development/resource-ownership.md) and
[Tenant isolation](../how-to/tenant-isolation.md).

### `authSubFromContext`

```ts
function authSubFromContext(
  authClaims: Readonly<Record<string, unknown>> | undefined,
): string | undefined;
```

Returns the `sub` claim when it is a string; otherwise `undefined`.

### `assertResourceOwner`

```ts
function assertResourceOwner(
  recordOwnerId: string,
  authSub: string | undefined,
  resourceLabel: string,
  resourceId: string | number,
): void;
```

Throws `ResourceAccessDeniedError` (→ `403`) when `authSub` is `undefined`, empty, or not equal to
`recordOwnerId`.

```ts
import { assertResourceOwner, authSubFromContext, createApp } from '@hideyukimori/nene2-framework';

const { app } = await createApp({ bearerIncludePaths: ['/notes'] });
const notes = new Map([[1, { id: 1, ownerId: 'user-1', title: 'Hi' }]]);

app.get('/notes/:id', (c) => {
  const id = Number(c.req.param('id'));
  const note = notes.get(id);
  if (note === undefined) return c.notFound();
  assertResourceOwner(note.ownerId, authSubFromContext(c.get('authClaims')), 'note', id);
  return c.json(note);
});
```

### `tenantFromContext`

```ts
function tenantFromContext(
  authClaims: Readonly<Record<string, unknown>> | undefined,
  claim?: string, // default 'tenant_id'
): string | undefined;
```

Returns the named claim when it is a string; otherwise `undefined`.

### `assertTenantScope`

```ts
function assertTenantScope(
  recordTenantId: string,
  callerTenantId: string | undefined,
  resourceLabel: string,
  resourceId: string | number,
): void;
```

Throws `ResourceNotFoundError` (→ `404`, not `403`) when `callerTenantId` is `undefined`, empty, or
not equal to `recordTenantId`. Keep tenant filters in your queries as well; this guard covers lookups
by id.

## Optimistic concurrency

See [Optimistic concurrency](../development/optimistic-concurrency.md).

### `AssertRowsAffectedOptions`

```ts
interface AssertRowsAffectedOptions {
  readonly resourceLabel: string;
  readonly resourceId: string | number;
  readonly expectedVersion?: number;
}
```

### `assertRowsAffected`

```ts
function assertRowsAffected(rowsAffected: number, options: AssertRowsAffectedOptions): void;
```

Throws `VersionConflictError` (→ `409`) when `rowsAffected` is `0`. Call it after an
`UPDATE … WHERE id = ? AND version = ?`.

### `assertVersionMatch`

```ts
function assertVersionMatch(
  expected: number,
  actual: number,
  resourceLabel: string,
  resourceId: string | number,
): void;
```

Throws `VersionConflictError` with `expectedVersion: expected` when the two numbers differ.

### `parseIfMatchVersion`

```ts
function parseIfMatchVersion(header: string | undefined): number | undefined;
```

Reads a numeric version from an `If-Match` value. Strips a `W/` prefix and surrounding double quotes.
Returns `undefined` for a missing or empty header, `*`, or a value that is not a finite number.

```ts
import {
  assertRowsAffected,
  parseIfMatchVersion,
  type DatabaseQueryExecutor,
} from '@hideyukimori/nene2-framework';

async function renameNote(
  db: DatabaseQueryExecutor,
  id: number,
  title: string,
  ifMatch: string | undefined,
): Promise<void> {
  const version = parseIfMatchVersion(ifMatch);
  if (version === undefined) throw new Error('If-Match with a version is required');
  const changed = await db.execute(
    'UPDATE notes SET title = ?, version = version + 1 WHERE id = ? AND version = ?',
    [title, id, version],
  );
  assertRowsAffected(changed, { resourceLabel: 'note', resourceId: id, expectedVersion: version });
}
```
