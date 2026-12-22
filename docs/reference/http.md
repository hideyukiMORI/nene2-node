# HTTP helpers

Helpers for RFC 9457 Problem Details responses, JSON request bodies, list query parsing (offset,
cursor, sort), conditional requests with ETags, and JSON Merge Patch.

Query parsers throw [`ValidationException`](validation.md#validationexception) on bad input. Inside an
app built with `createApp()`, that becomes a `422` Problem Details response with an `errors` array;
see [Errors](errors.md#resolvehttperror).

## Problem Details

See [API error responses](../development/api-error-responses.md) for the response format.

### `ProblemDetailsBody`

```ts
interface ProblemDetailsBody {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly detail?: string;
  readonly instance?: string;
  readonly errors?: readonly ValidationErrorItem[];
  readonly [key: string]: unknown;
}
```

### `ValidationErrorItem`

```ts
interface ValidationErrorItem {
  readonly field: string;
  readonly message: string;
  readonly code: string;
}
```

The shape of one entry in `errors`. It matches
[`ValidationErrorJSON`](validation.md#validationerrorjson).

### `ProblemDetailsFactory`

```ts
interface ProblemDetailsFactory {
  readonly baseUrl: string;
  build(
    problemType: string,
    title: string,
    status: number,
    options?: {
      readonly detail?: string;
      readonly instance?: string;
      readonly extensions?: Readonly<Record<string, unknown>>;
    },
  ): ProblemDetailsBody;
  jsonResponse(c: Context, body: ProblemDetailsBody): Response;
}
```

- `build()` sets `type` to `baseUrl + problemType`. `detail` and `instance` are added only when given.
  Each `extensions` entry becomes a top-level field.
- `build()` throws an `Error` when an extension key is one of `type`, `title`, `status`, `detail` or
  `instance`.
- `jsonResponse()` returns a JSON response with status `body.status` and
  `Content-Type: application/problem+json; charset=utf-8`.

### `createProblemDetailsFactory`

```ts
function createProblemDetailsFactory(baseUrl: string): ProblemDetailsFactory;
```

Creates a factory. A trailing `/` is added to `baseUrl` when missing. Inside an app, use the
`problems` factory returned by `createApp()` instead of creating a second one.

### `problemDetailsFromContext`

```ts
function problemDetailsFromContext(
  factory: ProblemDetailsFactory,
  c: Context,
  problemType: string,
  title: string,
  status: number,
  detail?: string,
  extensions?: Readonly<Record<string, unknown>>,
): Response;
```

Builds a body with `instance` set to the request path (`/` when empty) and returns the response.
Throws like `build()` when an extension key is reserved.

```ts
import { createApp, problemDetailsFromContext } from '@hideyukimori/nene2-framework';

const { app, problems } = await createApp();

app.get('/reports/:id', (c) =>
  problemDetailsFromContext(problems, c, 'report-not-ready', 'Report Not Ready', 409, undefined, {
    retryAfterSeconds: 30,
  }),
);
```

## Request body

### `parseJsonObjectBody`

```ts
function parseJsonObjectBody(request: Request): Promise<Record<string, unknown>>;
```

Reads the request body as text and parses it as a JSON object. Throws
[`JsonBodyParseException`](#jsonbodyparseexception) when the body is empty, is not valid JSON, or
is a JSON value other than an object (an array, a string, a number, `null`). Inside an app built
with `createApp()`, that becomes a `400` Problem Details response of type `invalid-json`. Pass the
raw request, `c.req.raw`. The body can be read only once, so do not call it after `c.req.json()` or
`c.req.text()` on the same request.

Use it instead of `c.req.json()`: on malformed JSON, Hono throws a `SyntaxError`, which the error
boundary turns into a `500`.

```ts
import { createApp, parseJsonObjectBody } from '@hideyukimori/nene2-framework';

const { app } = await createApp();

app.post('/notes', async (c) => {
  const body = await parseJsonObjectBody(c.req.raw);
  return c.json({ title: body['title'] }, 201);
});
```

| Body              | `detail` of the `400` response                      |
| ----------------- | --------------------------------------------------- |
| empty             | `Request body is empty. A JSON object is required.` |
| not valid JSON    | `Request body contains invalid JSON.`               |
| not a JSON object | `Request body must be a JSON object.`               |

This function is **Experimental**: its API may change in a patch release.

### `JsonBodyParseException`

```ts
class JsonBodyParseException extends Error {
  constructor(message: string);
}
```

Thrown by [`parseJsonObjectBody()`](#parsejsonobjectbody). [`resolveHttpError()`](errors.md#resolvehttperror)
maps it to `400 invalid-json` with the message as `detail`, before any domain handler runs. It is
not a `DomainError`; [`runTransaction()`](database.md#runtransaction) rethrows it unchanged. You
can also throw it yourself, for example from your own body reader.

This class is **Experimental**: its API may change in a patch release.

## Offset pagination

### `PaginationQuery`

```ts
interface PaginationQuery {
  readonly limit: number;
  readonly offset: number;
}
```

### `parsePaginationQuery`

```ts
function parsePaginationQuery(
  searchParams: URLSearchParams,
  defaults?: { readonly defaultLimit?: number; readonly maxLimit?: number },
): PaginationQuery;
```

Reads `limit` and `offset`.

| Parameter | Absent or empty       | Accepted                                                   |
| --------- | --------------------- | ---------------------------------------------------------- |
| `limit`   | `defaultLimit` (`20`) | digits only, at most 18 characters, `1`…`maxLimit` (`100`) |
| `offset`  | `0`                   | digits only, at most 18 characters                         |

Anything else (signs, decimals, spaces, hex, exponents) is rejected. Both parameters are checked
before throwing, so one `ValidationException` can carry two errors.

Throws `ValidationException` with:

- `invalid_type` — `limit` or `offset` is not a digit string (or is longer than 18 characters).
- `out_of_range` — `limit` is outside `1`…`maxLimit`.

```ts
import { parsePaginationQuery } from '@hideyukimori/nene2-framework';

const { limit, offset } = parsePaginationQuery(new URLSearchParams('limit=50&offset=100'), {
  maxLimit: 200,
});
```

See [Pagination boundary attacks](../how-to/pagination-boundary-attack.md).

## Cursor pagination

### `CursorQuery`

```ts
interface CursorQuery {
  readonly cursor: number | undefined;
  readonly limit: number;
}
```

`cursor` is `undefined` for the first page.

### `parseCursorQuery`

```ts
function parseCursorQuery(
  searchParams: URLSearchParams,
  defaults?: { readonly defaultLimit?: number; readonly maxLimit?: number },
): CursorQuery;
```

- `cursor`: a positive integer (digits only, at most 18 characters). Any other value — including
  `0` and negative or non-numeric values — is ignored and yields `undefined` (first page). An invalid cursor never causes an error.
- `limit`: default `defaultLimit` (`10`), allowed `1`…`maxLimit` (`100`). Throws
  `ValidationException` with `invalid_type` for a non-digit value or `out_of_range` outside the range.

```ts
import { parseCursorQuery } from '@hideyukimori/nene2-framework';

const { cursor, limit } = parseCursorQuery(new URLSearchParams('cursor=120&limit=20'));
const sql =
  cursor === undefined
    ? 'SELECT * FROM events ORDER BY id DESC LIMIT ?'
    : 'SELECT * FROM events WHERE id < ? ORDER BY id DESC LIMIT ?';
const params = cursor === undefined ? [limit] : [cursor, limit];
```

See [Cursor pagination](../how-to/cursor-pagination.md).

## Sorting

### `SortOrder`, `SortQuery`

```ts
type SortOrder = 'asc' | 'desc';

interface SortQuery {
  readonly column: string;
  readonly order: SortOrder;
}
```

### `SortQueryOptions`

| Option          | Type                | Default                                                               |
| --------------- | ------------------- | --------------------------------------------------------------------- |
| `columns`       | `readonly string[]` | required. Allowed column names, matched exactly and case-sensitively. |
| `defaultColumn` | `string`            | required. Used when `sort` is absent or empty. Must be in `columns`.  |
| `defaultOrder`  | `SortOrder`         | `'desc'`                                                              |

### `parseSortQuery`

```ts
function parseSortQuery(searchParams: URLSearchParams, options: SortQueryOptions): SortQuery;
```

Reads `sort` and `order`. The returned `column` is always one of `columns`, so it is safe to put into
an `ORDER BY` clause, which cannot use bind parameters. Only trusted identifiers belong in `columns`.

Throws:

- `Error` when `defaultColumn` is not in `columns` (a programming error, checked on every call).
- `ValidationException` with code `invalid_value` for a `sort` not in `columns` or an `order` other
  than `asc`/`desc`. Both are checked before throwing.

```ts
import { parseSortQuery } from '@hideyukimori/nene2-framework';

const { column, order } = parseSortQuery(new URLSearchParams('sort=title&order=asc'), {
  columns: ['id', 'title', 'created_at'],
  defaultColumn: 'created_at',
});
const sql = `SELECT * FROM articles ORDER BY ${column} ${order} LIMIT ?`;
```

See [Dynamic sort without SQL injection](../how-to/dynamic-sort-injection.md).

## Conditional requests

See [ETag conditional requests](../how-to/etag-conditional-requests.md).

### `computeETag`

```ts
function computeETag(content: string): string;
```

Returns a strong ETag: the SHA-256 hex digest of `content` in double quotes.

### `checkNotModified`

```ts
function checkNotModified(c: Context, etag: string, lastModified?: string): Response | null;
```

For conditional `GET`. Returns a `304` response (no body, `ETag` header set) when the client's copy is
current, or `null` when you should send the full response.

- When `If-None-Match` is present, only it is used: a match with `etag` or `*` gives `304`. Weak
  (`W/`) and strong forms compare equal; the header may list several tags.
- Otherwise, when both `If-Modified-Since` and `lastModified` are present, `304` is returned if
  `If-Modified-Since >= lastModified` by **string** comparison. Use ISO 8601 UTC values
  (`2026-05-21T12:00:00Z`) so the comparison is correct; dates in HTTP format do not sort chronologically as text.

### `PreconditionOptions`

| Option    | Type      | Default                                                |
| --------- | --------- | ------------------------------------------------------ |
| `require` | `boolean` | `true`. When `true`, a missing `If-Match` is rejected. |

### `checkPreconditions`

```ts
function checkPreconditions(
  c: Context,
  problems: ProblemDetailsFactory,
  currentEtag: string,
  options?: PreconditionOptions,
): Response | null;
```

For writes. Call it before changing anything. Returns a Problem Details response, or `null` when the
write may go ahead.

| `If-Match` header          | Result                                                    |
| -------------------------- | --------------------------------------------------------- |
| absent, `require: true`    | `428`, type `precondition-required`                       |
| absent, `require: false`   | `null`                                                    |
| `*`                        | `null` (you still need to return `404` for a missing row) |
| matches `currentEtag`      | `null`                                                    |
| present but does not match | `412`, type `precondition-failed`                         |

```ts
import {
  checkNotModified,
  checkPreconditions,
  computeETag,
  createApp,
  parseJsonObjectBody,
} from '@hideyukimori/nene2-framework';

const { app, problems } = await createApp();
let article = { id: 1, title: 'Hello', updatedAt: '2026-05-21T12:00:00Z' };

app.get('/articles/1', (c) => {
  const etag = computeETag(JSON.stringify(article));
  const notModified = checkNotModified(c, etag, article.updatedAt);
  if (notModified !== null) return notModified;
  c.header('ETag', etag);
  return c.json(article);
});

app.put('/articles/1', async (c) => {
  const failed = checkPreconditions(c, problems, computeETag(JSON.stringify(article)));
  if (failed !== null) return failed;
  const body = (await parseJsonObjectBody(c.req.raw)) as { title: string };
  article = { ...article, title: body.title, updatedAt: new Date().toISOString() };
  return c.json(article);
});
```

For numeric version columns instead of content hashes, see
[`parseIfMatchVersion`](errors.md#parseifmatchversion).

## JSON Merge Patch

### `MergePatchOptions`

| Option      | Type                                | Effect                                                                            |
| ----------- | ----------------------------------- | --------------------------------------------------------------------------------- |
| `immutable` | `readonly string[]`                 | Top-level keys that may not appear in the patch (code `immutable`).               |
| `allowed`   | `readonly string[]`                 | When set, only these top-level keys may appear (code `unknown_field` for others). |
| `defaults`  | `Readonly<Record<string, unknown>>` | A top-level key set to `null` resets to this value instead of being removed.      |

### `applyMergePatch`

```ts
function applyMergePatch<T extends Record<string, unknown>>(
  target: T,
  patch: unknown,
  options?: MergePatchOptions,
): T;
```

Applies an RFC 7396 merge patch and returns a new object; `target` is not changed.

- Only keys in `patch` change. `{}` returns a copy.
- `null` removes the key, unless `defaults` has that key (top level only).
- Nested plain objects merge recursively. Arrays and other values replace the old value.
- `immutable`, `allowed` and `defaults` apply to top-level keys only.

Throws `ValidationException`:

- `invalid_type` on field `patch` when `patch` is not a plain object (for example an array or `null`).
- `immutable` / `unknown_field` for each offending key, all in one exception.

The return type is `T`, but the result can lack keys that the patch removed; validate the result if
you rely on required fields.

```ts
import { applyMergePatch } from '@hideyukimori/nene2-framework';

const doc = { id: 7, title: 'Draft', status: 'published', meta: { lang: 'en', tags: ['a'] } };
const updated = applyMergePatch(
  doc,
  { title: 'Final', status: null, meta: { lang: 'ja' } },
  { immutable: ['id'], defaults: { status: 'draft' } },
);
// { id: 7, title: 'Final', status: 'draft', meta: { lang: 'ja', tags: ['a'] } }
```

See [PATCH partial update](../how-to/patch-partial-update.md).
