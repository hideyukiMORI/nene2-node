# Authentication

By the end of this page, creating and deleting books will require a Bearer JWT, while listing and reading stay public. Requests without a valid token get a `401` Problem Details response.

This page continues from [Database](database.md).

## The pieces

| Export                     | Role                                                                         |
| -------------------------- | ---------------------------------------------------------------------------- |
| `bearerTokenMiddleware`    | Reads `Authorization: Bearer …`, verifies it, returns `401` on failure       |
| `TokenVerifier`            | Interface with one method: `verify(token) → Promise<claims>`                 |
| `LocalBearerTokenVerifier` | HS256 verifier and issuer with a shared secret, for development and tests    |
| `createJoseJwtVerifier`    | Verifies tokens from an identity provider against its JWKS (RS256, ES256, …) |

On success the middleware stores the token's claims on the request context as `authClaims`. On failure it answers `401` with a `WWW-Authenticate: Bearer realm="api"` header, and your handler never runs.

## Choosing a verifier

Add `src/token-verifier.ts`:

```typescript
import {
  createJoseJwtVerifier,
  LocalBearerTokenVerifier,
  type AppSettings,
  type TokenVerifier,
} from '@hideyukimori/nene2-framework';

export async function buildTokenVerifier(
  settings: AppSettings,
  env: NodeJS.ProcessEnv = process.env,
): Promise<TokenVerifier | undefined> {
  const jwksUri = env['AUTH_JWKS_URI'];
  if (jwksUri !== undefined && jwksUri !== '') {
    return createJoseJwtVerifier({
      jwksUri,
      issuer: env['AUTH_ISSUER'],
      audience: env['AUTH_AUDIENCE'],
    });
  }
  if (settings.appEnv !== 'production' && settings.localJwtSecret !== undefined) {
    return new LocalBearerTokenVerifier(settings.localJwtSecret);
  }
  return undefined;
}
```

- In development, `NENE2_LOCAL_JWT_SECRET` (read by `loadAppSettings()` as `localJwtSecret`) enables the local HS256 verifier.
- In production, point `AUTH_JWKS_URI` at your identity provider's JWKS endpoint, and set `AUTH_ISSUER` and `AUTH_AUDIENCE` so tokens issued for other services are rejected. `AUTH_*` are this project's own variable names, not framework settings.
- With neither, the function returns `undefined`, and the middleware rejects every protected request. The API fails closed instead of running unprotected.

`createJoseJwtVerifier()` needs the `jose` package. Install it when you start using JWKS:

```bash
npm install jose
```

## Protecting the write routes

The framework's `createApp({ bearerIncludePaths: ['/books'] })` option protects every method under a path prefix. Here only writes should be protected, so build the middleware yourself and attach it to individual routes.

In `src/book/register-book-routes.ts`, accept the middleware as a dependency and put it in front of the `POST` and `DELETE` handlers. The full file now reads:

```typescript
import {
  bearerTokenMiddleware,
  parsePaginationQuery,
  ResourceNotFoundError,
  type Nene2App,
} from '@hideyukimori/nene2-framework';

import { readJsonObject } from '../http/read-json-object.js';
import { bookToJSON } from './book.js';
import type { BookRepository } from './book-repository.js';
import {
  CreateBookUseCase,
  DeleteBookUseCase,
  GetBookUseCase,
  ListBooksUseCase,
} from './book-use-cases.js';
import { validateCreateBookBody } from './validate-book-body.js';

export interface BookRoutesDeps {
  readonly repository: BookRepository;
  readonly requireAuth: ReturnType<typeof bearerTokenMiddleware>;
}

function parseBookId(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) {
    throw new ResourceNotFoundError('book', raw);
  }
  return id;
}

export function registerBookRoutes(app: Nene2App['app'], deps: BookRoutesDeps): void {
  const listBooks = new ListBooksUseCase(deps.repository);
  const createBook = new CreateBookUseCase(deps.repository);
  const getBook = new GetBookUseCase(deps.repository);
  const deleteBook = new DeleteBookUseCase(deps.repository);

  app.get('/books', async (c) => {
    const page = parsePaginationQuery(new URL(c.req.url).searchParams);
    const books = await listBooks.execute(page);
    return c.json({ items: books.map(bookToJSON), limit: page.limit, offset: page.offset });
  });

  app.post('/books', deps.requireAuth, async (c) => {
    const input = validateCreateBookBody(await readJsonObject(c.req.raw));
    const book = await createBook.execute(input);
    return c.json(bookToJSON(book), 201, { Location: `/books/${String(book.id)}` });
  });

  app.get('/books/:id', async (c) => {
    const book = await getBook.execute(parseBookId(c.req.param('id')));
    return c.json(bookToJSON(book));
  });

  app.delete('/books/:id', deps.requireAuth, async (c) => {
    await deleteBook.execute(parseBookId(c.req.param('id')));
    return c.body(null, 204);
  });
}
```

Then build the middleware in `src/app.ts`. `includePaths: ['/']` makes it apply to every request that reaches it; which requests reach it is decided by the routes you attach it to.

```typescript
import {
  bearerTokenMiddleware,
  createApp,
  createProblemDetailsFactory,
  loadAppSettings,
  type AppSettings,
  type Nene2App,
  type TokenVerifier,
} from '@hideyukimori/nene2-framework';

import type { BookRepository } from './book/book-repository.js';
import { InMemoryBookRepository } from './book/in-memory-book-repository.js';
import { registerBookRoutes } from './book/register-book-routes.js';
import { SqlBookRepository } from './book/sql-book-repository.js';
import { createInvalidJsonHandler } from './http/read-json-object.js';
import { buildTokenVerifier } from './token-verifier.js';

export interface BuildAppOptions {
  readonly tokenVerifier?: TokenVerifier;
}

export async function buildApp(
  settings: AppSettings = loadAppSettings(),
  options: BuildAppOptions = {},
): Promise<Nene2App> {
  const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);
  const nene2 = await createApp({
    settings,
    includeExamples: false,
    domainHandlers: [createInvalidJsonHandler(problems)],
  });

  const repository: BookRepository =
    nene2.database !== undefined
      ? new SqlBookRepository(nene2.database.queryExecutor)
      : new InMemoryBookRepository();

  const verifier = options.tokenVerifier ?? (await buildTokenVerifier(settings));
  const requireAuth = bearerTokenMiddleware(nene2.problems, { verifier, includePaths: ['/'] });

  registerBookRoutes(nene2.app, { repository, requireAuth });

  return nene2;
}
```

`options.tokenVerifier` lets a test inject its own verifier without touching the environment.

## Try it without a secret

Start the server with the `.env` from the previous page (no secret yet) and try to create a book:

```bash
curl -i -X POST http://localhost:3000/books \
  -H 'Content-Type: application/json' \
  -d '{"title":"Emma","author":"Jane Austen"}'
```

```text
HTTP/1.1 401 Unauthorized
www-authenticate: Bearer realm="api"
content-type: application/problem+json; charset=utf-8

{"type":"https://nene2.dev/problems/unauthorized","title":"Unauthorized","status":401,"detail":"Bearer token authentication is required but not configured.","instance":"/books"}
```

No verifier is configured, so the route refuses everyone.

## Issue a development token

Add the secret to `.env` (use a long random string, and never reuse it in production):

```bash
NENE2_LOCAL_JWT_SECRET=change-me-to-a-long-random-string
```

Add `scripts/issue-token.ts`, which signs a token with the same secret. Add `scripts` to `"include"` in `tsconfig.json`.

```typescript
import { loadAppSettings, LocalBearerTokenVerifier } from '@hideyukimori/nene2-framework';

const secret = loadAppSettings().localJwtSecret;
if (secret === undefined) {
  throw new Error('Set NENE2_LOCAL_JWT_SECRET first.');
}

const sub = process.argv[2] ?? 'alice';
const exp = Math.floor(Date.now() / 1000) + 60 * 60;
console.log(new LocalBearerTokenVerifier(secret).issue({ sub, exp }));
```

The token is valid for one hour. `LocalBearerTokenVerifier` checks the signature, rejects any algorithm other than HS256, and honours `exp` and `nbf`.

```bash
TOKEN=$(npx tsx --env-file=.env scripts/issue-token.ts alice)
echo "$TOKEN"
```

```text
eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhbGljZSIsImV4cCI6MTc5NzkyMjM4OH0.d0zVMHV6ta3fQBu29ElSMIz4B7RulXWCpKTKDk3UZNI
```

Restart the server so it reads the secret.

## Try it with a token

No `Authorization` header:

```bash
curl -X POST http://localhost:3000/books \
  -H 'Content-Type: application/json' \
  -d '{"title":"Emma","author":"Jane Austen"}'
```

```json
{
  "type": "https://nene2.dev/problems/unauthorized",
  "title": "Unauthorized",
  "status": 401,
  "detail": "A valid Bearer token is required.",
  "instance": "/books"
}
```

A token that does not verify:

```bash
curl -X POST http://localhost:3000/books \
  -H 'Authorization: Bearer not-a-token' \
  -H 'Content-Type: application/json' \
  -d '{"title":"Emma","author":"Jane Austen"}'
```

```json
{
  "type": "https://nene2.dev/problems/unauthorized",
  "title": "Unauthorized",
  "status": 401,
  "detail": "The provided Bearer token is invalid or expired.",
  "instance": "/books"
}
```

The real token:

```bash
curl -i -X POST http://localhost:3000/books \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"title":"Emma","author":"Jane Austen"}'
```

```text
HTTP/1.1 201 Created

{"id":2,"title":"Emma","author":"Jane Austen","created_at":"2026-12-22T05:53:11.171Z"}
```

Reading is still public:

```bash
curl http://localhost:3000/books
```

```json
{
  "items": [
    {
      "id": 1,
      "title": "Dune",
      "author": "Frank Herbert",
      "created_at": "2026-12-22T05:51:39.040Z"
    },
    { "id": 2, "title": "Emma", "author": "Jane Austen", "created_at": "2026-12-22T05:53:11.171Z" }
  ],
  "limit": 20,
  "offset": 0
}
```

Deleting needs the token too:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X DELETE http://localhost:3000/books/2
curl -s -o /dev/null -w '%{http_code}\n' -X DELETE http://localhost:3000/books/2 \
  -H "Authorization: Bearer $TOKEN"
```

```text
401
204
```

The middleware runs before the handler, so an unauthenticated request with a broken body gets `401`, not `400` or `422`.

## Production

Set the JWKS variables in the server's environment:

```bash
AUTH_JWKS_URI=https://idp.example/.well-known/jwks.json
AUTH_ISSUER=https://idp.example
AUTH_AUDIENCE=bookshelf
```

With `AUTH_JWKS_URI` set, `buildTokenVerifier()` returns the JWKS verifier and the local HS256 tokens from `issue-token.ts` are rejected with `401`. Do not set `NENE2_LOCAL_JWT_SECRET` in production; with the code above it is ignored when `NENE2_NODE_APP_ENV=production` anyway.

## Using the claims

Inside a protected handler, `c.get('authClaims')` returns the verified claims, and `authSubFromContext()` reads the `sub` claim from them:

```typescript
import { authSubFromContext } from '@hideyukimori/nene2-framework';

// inside a handler that runs after requireAuth
const sub = authSubFromContext(c.get('authClaims'));
```

To make each book belong to the user who created it, store `sub` in the row and check it in the use case with `assertResourceOwner()`. That is covered in [Resource ownership](../development/resource-ownership.md).

## Going further

- API keys for machine clients and combining schemes: [Composite authentication](../development/composite-auth.md)
- Defaults for CORS, security headers and body size: [Middleware pipeline](../development/middleware-pipeline.md) and [Environment variables](../development/environment-variables.md)
- Rate limits per user: [Throttle storage adapters](../development/throttle-storage-adapters.md)

## Next

[OpenAPI and tests](openapi-and-tests.md): describe the API in OpenAPI and keep the code and the document in step with tests.
