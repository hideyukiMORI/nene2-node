# Your first resource

By the end of this page the bookshelf API will have a `/books` resource you can list, create, read and delete. Data lives in memory for now. Invalid input and missing books come back as RFC 9457 Problem Details.

This page continues the project from [Getting started](getting-started.md).

## How the code is layered

The framework follows the same layering as NENE2 (see [Domain layer](../development/domain-layer.md)):

```text
HTTP handler (thin: parse → use case → map response)
  → Use case (business rules; no Hono, no SQL)
    → Repository interface (data contract)
      → Repository implementation (in memory now, SQL on the next page)
```

Files are grouped by domain concept, not by layer. At the end of this page the project looks like this:

```text
src/
  main.ts
  app.ts
  http/
    read-json-object.ts
  book/
    book.ts
    book-repository.ts
    in-memory-book-repository.ts
    book-use-cases.ts
    validate-book-body.ts
    register-book-routes.ts
```

## The entity

`src/book/book.ts` holds the domain type and its JSON form. The API uses `snake_case` field names, like the framework's own examples.

```typescript
export interface Book {
  readonly id: number;
  readonly title: string;
  readonly author: string;
  readonly createdAt: string;
}

export function bookToJSON(book: Book): {
  id: number;
  title: string;
  author: string;
  created_at: string;
} {
  return { id: book.id, title: book.title, author: book.author, created_at: book.createdAt };
}
```

## The repository

The interface describes what the use cases need, in domain language. `src/book/book-repository.ts`:

```typescript
import type { Book } from './book.js';

export interface BookRepository {
  findAll(limit: number, offset: number): Promise<Book[]>;
  findById(id: number): Promise<Book | undefined>;
  save(title: string, author: string): Promise<Book>;
  delete(id: number): Promise<boolean>;
}
```

The methods return promises even though the in-memory version does not need them, so that the SQL version on the next page fits the same interface.

`src/book/in-memory-book-repository.ts`:

```typescript
import { utcNowIso } from '@hideyukimori/nene2-framework';

import type { Book } from './book.js';
import type { BookRepository } from './book-repository.js';

export class InMemoryBookRepository implements BookRepository {
  private readonly store = new Map<number, Book>();
  private nextId = 1;

  findAll(limit: number, offset: number): Promise<Book[]> {
    const books = [...this.store.values()].sort((a, b) => a.id - b.id);
    return Promise.resolve(books.slice(offset, offset + limit));
  }

  findById(id: number): Promise<Book | undefined> {
    return Promise.resolve(this.store.get(id));
  }

  save(title: string, author: string): Promise<Book> {
    const book: Book = { id: this.nextId, title, author, createdAt: utcNowIso() };
    this.store.set(book.id, book);
    this.nextId += 1;
    return Promise.resolve(book);
  }

  delete(id: number): Promise<boolean> {
    return Promise.resolve(this.store.delete(id));
  }
}
```

`utcNowIso()` returns the current time as an ISO 8601 UTC string. See [Timestamps](../development/timestamps.md).

## The use cases

One class per use case, each with a single `execute()` method. A use case throws a domain error when something the caller asked for does not exist; it never builds an HTTP response.

`src/book/book-use-cases.ts`:

```typescript
import { ResourceNotFoundError } from '@hideyukimori/nene2-framework';

import type { Book } from './book.js';
import type { BookRepository } from './book-repository.js';

export interface ListBooksInput {
  readonly limit: number;
  readonly offset: number;
}

export class ListBooksUseCase {
  constructor(private readonly repository: BookRepository) {}

  execute(input: ListBooksInput): Promise<Book[]> {
    return this.repository.findAll(input.limit, input.offset);
  }
}

export interface CreateBookInput {
  readonly title: string;
  readonly author: string;
}

export class CreateBookUseCase {
  constructor(private readonly repository: BookRepository) {}

  execute(input: CreateBookInput): Promise<Book> {
    return this.repository.save(input.title, input.author);
  }
}

export class GetBookUseCase {
  constructor(private readonly repository: BookRepository) {}

  async execute(id: number): Promise<Book> {
    const book = await this.repository.findById(id);
    if (book === undefined) {
      throw new ResourceNotFoundError('book', id);
    }
    return book;
  }
}

export class DeleteBookUseCase {
  constructor(private readonly repository: BookRepository) {}

  async execute(id: number): Promise<void> {
    const deleted = await this.repository.delete(id);
    if (!deleted) {
      throw new ResourceNotFoundError('book', id);
    }
  }
}
```

`ResourceNotFoundError` is mapped to a `404` by a handler that `createApp()` registers by default. The response body does not echo the label or id you pass; they are for your logs.

## Validating the request body

Format checks (required fields, lengths) belong in the HTTP layer, before the use case runs. The framework gives you a collector that gathers every field error and throws one `ValidationException`, which becomes a `422` response.

`src/book/validate-book-body.ts`:

```typescript
import { createValidationCollector, validateTextField } from '@hideyukimori/nene2-framework';

import type { CreateBookInput } from './book-use-cases.js';

export function validateCreateBookBody(body: Record<string, unknown>): CreateBookInput {
  const v = createValidationCollector();
  validateTextField(v, 'title', body['title'], { min: 1, max: 200 });
  validateTextField(v, 'author', body['author'], { min: 1, max: 100 });
  v.throwIfAny();

  return { title: body['title'] as string, author: body['author'] as string };
}
```

`validateTextField()` counts Unicode code points, rejects null bytes, and adds errors with the codes `invalid_type`, `required`, `too_short` or `too_long`. For nested objects and arrays, see `scope()` in [Nested JSON validation](../how-to/nested-json-validation.md).

## Reading the JSON body

A request with a broken JSON body should get a `400`, not a `500`. The framework's own JSON body parser is not part of the public API in 0.3.0, so the project carries a small helper and maps its error to a `400` Problem Details with `createSimpleDomainHandler()`.

`src/http/read-json-object.ts`:

```typescript
import {
  createSimpleDomainHandler,
  type DomainExceptionHandler,
  type ProblemDetailsFactory,
} from '@hideyukimori/nene2-framework';

export class InvalidJsonBodyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidJsonBodyError';
  }
}

export async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
  let decoded: unknown;
  try {
    decoded = JSON.parse(await request.text()) as unknown;
  } catch {
    throw new InvalidJsonBodyError('Request body contains invalid JSON.');
  }
  if (decoded === null || typeof decoded !== 'object' || Array.isArray(decoded)) {
    throw new InvalidJsonBodyError('Request body must be a JSON object.');
  }
  return decoded as Record<string, unknown>;
}

export function createInvalidJsonHandler(problems: ProblemDetailsFactory): DomainExceptionHandler {
  return createSimpleDomainHandler(problems, {
    ExceptionClass: InvalidJsonBodyError,
    problemType: 'invalid-json',
    title: 'Invalid JSON',
    status: 400,
    detailFromError: (error) => error.message,
  });
}
```

The same pattern works for your own domain errors: define an error class, create a handler for it, and pass the handler to `createApp({ domainHandlers })`. The first handler whose `supports()` returns `true` wins. See [Error handling](../development/error-handling.md).

## The routes

Handlers are thin: parse the request, call a use case, map the result to JSON. They do not catch errors; the framework's error boundary turns thrown errors into Problem Details.

`src/book/register-book-routes.ts`:

```typescript
import {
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

  app.post('/books', async (c) => {
    const input = validateCreateBookBody(await readJsonObject(c.req.raw));
    const book = await createBook.execute(input);
    return c.json(bookToJSON(book), 201, { Location: `/books/${String(book.id)}` });
  });

  app.get('/books/:id', async (c) => {
    const book = await getBook.execute(parseBookId(c.req.param('id')));
    return c.json(bookToJSON(book));
  });

  app.delete('/books/:id', async (c) => {
    await deleteBook.execute(parseBookId(c.req.param('id')));
    return c.body(null, 204);
  });
}
```

Notes:

- `Nene2App['app']` is the type of the Hono app that `createApp()` returns. Using it avoids importing `hono` yourself; `@hono/node-server` 2.x can install a different major version of `hono` at the top of `node_modules` than the one the framework uses, and the two `Hono` types are not interchangeable.
- `parsePaginationQuery()` reads `limit` (default 20, max 100) and `offset` (default 0) and throws a `422` for anything else.
- A non-numeric id such as `/books/abc` is treated as "not found" rather than a validation error.

## Wiring it together

Keep the composition in one function so tests (page 5) can build the same app. `src/app.ts`:

```typescript
import {
  createApp,
  createProblemDetailsFactory,
  loadAppSettings,
  type AppSettings,
  type Nene2App,
} from '@hideyukimori/nene2-framework';

import { InMemoryBookRepository } from './book/in-memory-book-repository.js';
import { registerBookRoutes } from './book/register-book-routes.js';
import { createInvalidJsonHandler } from './http/read-json-object.js';

export async function buildApp(settings: AppSettings = loadAppSettings()): Promise<Nene2App> {
  const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);
  const nene2 = await createApp({
    settings,
    includeExamples: false,
    domainHandlers: [createInvalidJsonHandler(problems)],
  });

  registerBookRoutes(nene2.app, { repository: new InMemoryBookRepository() });

  return nene2;
}
```

The domain handlers have to exist before `createApp()` runs, so `buildApp()` makes its own `ProblemDetailsFactory` from the same base URL the framework uses.

Replace `src/main.ts` with:

```typescript
import { serve } from '@hono/node-server';

import { buildApp } from './app.js';

const { app } = await buildApp();

serve({ fetch: app.fetch, port: 3000 }, (info) => {
  console.log(`Listening on http://localhost:${String(info.port)}`);
});
```

Start the server with `npm run dev`.

## Try it

Create a book (the `-i` outputs below show only the interesting headers):

```bash
curl -i -X POST http://localhost:3000/books \
  -H 'Content-Type: application/json' \
  -d '{"title":"Dune","author":"Frank Herbert"}'
```

```text
HTTP/1.1 201 Created
location: /books/1
content-type: application/json

{"id":1,"title":"Dune","author":"Frank Herbert","created_at":"2026-12-22T05:50:51.171Z"}
```

List and read:

```bash
curl http://localhost:3000/books
curl http://localhost:3000/books/1
```

```text
{"items":[{"id":1,"title":"Dune","author":"Frank Herbert","created_at":"2026-12-22T05:50:51.171Z"}],"limit":20,"offset":0}
{"id":1,"title":"Dune","author":"Frank Herbert","created_at":"2026-12-22T05:50:51.171Z"}
```

### Validation errors

Send an empty title and a number for the author:

```bash
curl -X POST http://localhost:3000/books \
  -H 'Content-Type: application/json' \
  -d '{"title":"","author":42}'
```

Both problems are reported in one `422` response:

```json
{
  "type": "https://nene2.dev/problems/validation-failed",
  "title": "Validation Failed",
  "status": 422,
  "detail": "The request contains invalid values.",
  "instance": "/books",
  "errors": [
    { "field": "title", "message": "title is required", "code": "required" },
    { "field": "author", "message": "author must be a string", "code": "invalid_type" }
  ]
}
```

Query parameters are validated the same way:

```bash
curl 'http://localhost:3000/books?limit=500'
```

```json
{
  "type": "https://nene2.dev/problems/validation-failed",
  "title": "Validation Failed",
  "status": 422,
  "detail": "The request contains invalid values.",
  "instance": "/books",
  "errors": [
    { "field": "limit", "message": "limit must be between 1 and 100.", "code": "out_of_range" }
  ]
}
```

### Broken JSON

```bash
curl -X POST http://localhost:3000/books \
  -H 'Content-Type: application/json' \
  -d '{oops'
```

```json
{
  "type": "https://nene2.dev/problems/invalid-json",
  "title": "Invalid JSON",
  "status": 400,
  "detail": "Request body contains invalid JSON.",
  "instance": "/books"
}
```

### Not found

```bash
curl -i http://localhost:3000/books/99
```

```text
HTTP/1.1 404 Not Found
content-type: application/problem+json; charset=utf-8

{"type":"https://nene2.dev/problems/not-found","title":"Not Found","status":404,"detail":"The requested resource was not found.","instance":"/books/99"}
```

Delete returns `204`, and deleting the same book again returns the same `404`:

```bash
curl -i -X DELETE http://localhost:3000/books/1
```

```text
HTTP/1.1 204 No Content
```

Restart the server and the book list is empty again, because the repository lives in memory. The next page fixes that.

## Going further

- Ownership checks (only the creator may change a row): [Resource ownership](../development/resource-ownership.md)
- Partial updates with `PATCH`: [Patch / partial update](../how-to/patch-partial-update.md)
- Optimistic locking with `If-Match`: [Optimistic concurrency](../development/optimistic-concurrency.md)
- Status code choices: [HTTP status patterns](../development/http-status-patterns.md)

## Next

[Database](database.md): store books in SQLite, then PostgreSQL or MySQL, without changing the use cases.
