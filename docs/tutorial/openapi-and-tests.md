# OpenAPI and tests

By the end of this page the bookshelf API will have an OpenAPI 3.1 document, and a Vitest suite that runs the app in-process and fails when a response no longer matches that document.

This page continues from [Authentication](authentication.md).

## Why the document comes first

In NENE2 projects the OpenAPI document is the public contract: clients, generated SDKs and AI tools read it, and it lists every status code and error shape an operation can return. The framework itself does not generate OpenAPI from code or code from OpenAPI. You write the document, and tests check that the code agrees with it. The framework's own approach is described in [OpenAPI contract testing](../development/openapi-contract-testing.md).

## The document

Create `openapi/openapi.yaml`. It describes the four operations, the Bearer requirement on writes, and the Problem Details bodies from the previous pages:

```yaml
openapi: 3.1.0
info:
  title: Bookshelf API
  version: 0.1.0
paths:
  /health:
    get:
      operationId: getHealth
      responses:
        '200':
          description: Service is healthy.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Health'
  /books:
    get:
      operationId: listBooks
      parameters:
        - { name: limit, in: query, schema: { type: integer, minimum: 1, maximum: 100 } }
        - { name: offset, in: query, schema: { type: integer, minimum: 0 } }
      responses:
        '200':
          description: A page of books.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/BookList'
        '422':
          $ref: '#/components/responses/ValidationFailed'
    post:
      operationId: createBook
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/CreateBookRequest'
      responses:
        '201':
          description: The created book.
          headers:
            Location:
              schema: { type: string }
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Book'
        '400':
          $ref: '#/components/responses/Problem'
        '401':
          $ref: '#/components/responses/Problem'
        '422':
          $ref: '#/components/responses/ValidationFailed'
  /books/{id}:
    parameters:
      - { name: id, in: path, required: true, schema: { type: integer, minimum: 1 } }
    get:
      operationId: getBook
      responses:
        '200':
          description: One book.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Book'
        '404':
          $ref: '#/components/responses/Problem'
    delete:
      operationId: deleteBook
      security:
        - bearerAuth: []
      responses:
        '204':
          description: Deleted.
        '401':
          $ref: '#/components/responses/Problem'
        '404':
          $ref: '#/components/responses/Problem'
components:
  securitySchemes:
    bearerAuth:
      type: http
      scheme: bearer
      bearerFormat: JWT
  responses:
    Problem:
      description: RFC 9457 Problem Details.
      content:
        application/problem+json:
          schema:
            $ref: '#/components/schemas/Problem'
    ValidationFailed:
      description: One or more fields are invalid.
      content:
        application/problem+json:
          schema:
            $ref: '#/components/schemas/ValidationProblem'
  schemas:
    Health:
      type: object
      required: [status, service]
      properties:
        status: { type: string, enum: [ok, degraded] }
        service: { type: string }
        checks:
          type: object
          additionalProperties: { type: string }
    Book:
      type: object
      additionalProperties: false
      required: [id, title, author, created_at]
      properties:
        id: { type: integer, minimum: 1 }
        title: { type: string, minLength: 1, maxLength: 200 }
        author: { type: string, minLength: 1, maxLength: 100 }
        created_at: { type: string, format: date-time }
    BookList:
      type: object
      additionalProperties: false
      required: [items, limit, offset]
      properties:
        items:
          type: array
          items: { $ref: '#/components/schemas/Book' }
        limit: { type: integer }
        offset: { type: integer }
    CreateBookRequest:
      type: object
      required: [title, author]
      properties:
        title: { type: string, minLength: 1, maxLength: 200 }
        author: { type: string, minLength: 1, maxLength: 100 }
    Problem:
      type: object
      required: [type, title, status]
      properties:
        type: { type: string, format: uri }
        title: { type: string }
        status: { type: integer }
        detail: { type: string }
        instance: { type: string }
    ValidationProblem:
      allOf:
        - $ref: '#/components/schemas/Problem'
        - type: object
          required: [errors]
          properties:
            errors:
              type: array
              items:
                type: object
                required: [field, message, code]
                properties:
                  field: { type: string }
                  message: { type: string }
                  code: { type: string }
```

A few choices worth noting:

- `Book` and `BookList` use `additionalProperties: false`, so adding a field to the JSON without documenting it fails the tests.
- Error responses use `application/problem+json` and share two components, `Problem` and `ValidationProblem`.
- Every status code the code can return for an operation is listed. The tests below fail on any status that is not.

## Install the test tools

```bash
npm install -D vitest yaml ajv ajv-formats
npm pkg set scripts.test="vitest run"
```

`yaml` parses the document, and [Ajv](https://ajv.js.org/) validates response bodies against its schemas. OpenAPI 3.1 schemas are JSON Schema 2020-12, so Ajv's 2020 build reads them directly.

Add `tests` to `"include"` in `tsconfig.json`.

## Point the framework at the document

`resolveOpenApiPath()` returns the path in `NENE2_NODE_OPENAPI_PATH`, resolved against the current directory. Its default (`../NENE2/docs/openapi/openapi.yaml`) is meant for the framework's own repository, so set the variable for tests in `vitest.config.ts`:

```typescript
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: {
      NENE2_NODE_OPENAPI_PATH: 'openapi/openapi.yaml',
    },
  },
});
```

## A contract helper

`tests/openapi-contract.ts` loads the document once and exposes two helpers:

- `expectMatchesSpec(method, path, response)` fails if the status is not documented for the operation, or if the body does not match the documented schema for its content type.
- `documentedOperations()` lists every operation in the document, in Hono's route syntax.

```typescript
import { readFileSync } from 'node:fs';

import { resolveOpenApiPath } from '@hideyukimori/nene2-framework';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';

type Spec = { paths: Record<string, Record<string, { responses?: Record<string, unknown> }>> };

const spec = parse(readFileSync(resolveOpenApiPath(), 'utf8')) as Spec;

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats.default(ajv);
ajv.addSchema(spec, 'openapi');

function pointer(...segments: string[]): string {
  return segments
    .map((s) => encodeURIComponent(s.replaceAll('~', '~0').replaceAll('/', '~1')))
    .join('/');
}

/** Assert that `response` is documented for `method path` and its body matches the schema. */
export async function expectMatchesSpec(
  method: string,
  path: string,
  response: Response,
): Promise<void> {
  const operation = spec.paths[path]?.[method.toLowerCase()];
  if (operation === undefined) {
    throw new Error(`${method} ${path} is not in the OpenAPI document`);
  }
  const status = String(response.status);
  if (operation.responses?.[status] === undefined) {
    throw new Error(`${method} ${path} does not document status ${status}`);
  }
  if (response.status === 204) {
    return;
  }

  const contentType = (response.headers.get('content-type') ?? '').split(';')[0] ?? '';
  const responseRef = operation.responses[status] as { $ref?: string };
  const base =
    responseRef.$ref?.replace(/^#\//, '') ??
    pointer('paths', path, method.toLowerCase(), 'responses', status);
  const schemaRef = `openapi#/${base}/${pointer('content', contentType, 'schema')}`;

  const validate = ajv.getSchema(schemaRef);
  if (validate === undefined) {
    throw new Error(`No schema for ${contentType} at ${schemaRef}`);
  }
  const body: unknown = await response.json();
  if (!validate(body)) {
    throw new Error(`${method} ${path} ${status}: ${ajv.errorsText(validate.errors)}`);
  }
}

/** Every `METHOD /path` in the OpenAPI document, with `{id}` written as `:id`. */
export function documentedOperations(): string[] {
  return Object.entries(spec.paths).flatMap(([path, item]) =>
    Object.keys(item)
      .filter((key) => ['get', 'post', 'put', 'patch', 'delete'].includes(key))
      .map((method) => `${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ':$1')}`),
  );
}
```

The whole document is registered with Ajv under the id `openapi`, so `$ref`s inside it resolve as they are written.

## HTTP tests

Hono apps can be called without a network: `app.request(path, init)` returns a standard `Response`. The tests build the app with `buildApp()` from page 2, passing settings built from an explicit object instead of `process.env`. No database URL means the in-memory repository, so every test starts from an empty store.

`tests/books.test.ts`:

```typescript
import { beforeEach, describe, expect, it } from 'vitest';
import {
  loadAppSettings,
  LocalBearerTokenVerifier,
  type Nene2App,
} from '@hideyukimori/nene2-framework';

import { buildApp } from '../src/app.js';
import { expectMatchesSpec } from './openapi-contract.js';

const SECRET = 'test-secret';
const token = new LocalBearerTokenVerifier(SECRET).issue({ sub: 'alice' });
const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

let nene2: Nene2App;

beforeEach(async () => {
  nene2 = await buildApp(
    loadAppSettings({ NENE2_NODE_APP_ENV: 'test', NENE2_LOCAL_JWT_SECRET: SECRET }),
  );
});

describe('Bookshelf API', () => {
  it('GET /health', async () => {
    const res = await nene2.app.request('/health');
    expect(res.status).toBe(200);
    await expectMatchesSpec('GET', '/health', res);
  });

  it('POST /books creates a book', async () => {
    const res = await nene2.app.request('/books', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ title: 'Dune', author: 'Frank Herbert' }),
    });
    expect(res.status).toBe(201);
    expect(res.headers.get('Location')).toBe('/books/1');
    await expectMatchesSpec('POST', '/books', res);
  });

  it('POST /books without a token is 401', async () => {
    const res = await nene2.app.request('/books', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Dune', author: 'Frank Herbert' }),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toBe('Bearer realm="api"');
    await expectMatchesSpec('POST', '/books', res);
  });

  it('POST /books with invalid fields is 422', async () => {
    const res = await nene2.app.request('/books', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ title: '' }),
    });
    expect(res.status).toBe(422);
    const clone = res.clone();
    await expectMatchesSpec('POST', '/books', res);
    const body = (await clone.json()) as { errors: { field: string; code: string }[] };
    expect(body.errors.map((e) => `${e.field}:${e.code}`)).toEqual([
      'title:required',
      'author:invalid_type',
    ]);
  });

  it('GET /books lists created books', async () => {
    await nene2.app.request('/books', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ title: 'Emma', author: 'Jane Austen' }),
    });
    const res = await nene2.app.request('/books?limit=10');
    expect(res.status).toBe(200);
    await expectMatchesSpec('GET', '/books', res);
  });

  it('GET /books/{id} for a missing book is 404', async () => {
    const res = await nene2.app.request('/books/99');
    expect(res.status).toBe(404);
    expect(res.headers.get('Content-Type')).toContain('application/problem+json');
    await expectMatchesSpec('GET', '/books/{id}', res);
  });

  it('DELETE /books/{id} removes the book', async () => {
    await nene2.app.request('/books', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ title: 'Emma', author: 'Jane Austen' }),
    });
    const res = await nene2.app.request('/books/1', { method: 'DELETE', headers: auth });
    expect(res.status).toBe(204);
    await expectMatchesSpec('DELETE', '/books/{id}', res);
  });
});
```

The token comes from `LocalBearerTokenVerifier.issue()` with the same secret that the test passes to `loadAppSettings()`, so no identity provider is involved.

## Every documented operation exists

The body checks only cover requests the tests make. A second test catches operations that are in the document but not in the app. `tests/openapi-routes.test.ts`:

```typescript
import { expect, it } from 'vitest';
import { loadAppSettings } from '@hideyukimori/nene2-framework';

import { buildApp } from '../src/app.js';
import { documentedOperations } from './openapi-contract.js';

it('serves every operation in the OpenAPI document', async () => {
  const { app } = await buildApp(loadAppSettings({ NENE2_NODE_APP_ENV: 'test' }));
  const served = new Set(app.routes.map((route) => `${route.method} ${route.path}`));
  const missing = documentedOperations().filter((operation) => !served.has(operation));
  expect(missing).toEqual([]);
});
```

`app.routes` is Hono's list of registered routes.

## Use case tests

Use cases do not know about HTTP, so they are tested directly with the in-memory repository. `tests/book-use-cases.test.ts`:

```typescript
import { describe, expect, it } from 'vitest';
import { ResourceNotFoundError } from '@hideyukimori/nene2-framework';

import { CreateBookUseCase, GetBookUseCase } from '../src/book/book-use-cases.js';
import { InMemoryBookRepository } from '../src/book/in-memory-book-repository.js';

describe('GetBookUseCase', () => {
  it('returns a saved book', async () => {
    const repository = new InMemoryBookRepository();
    const created = await new CreateBookUseCase(repository).execute({
      title: 'Dune',
      author: 'Frank Herbert',
    });
    await expect(new GetBookUseCase(repository).execute(created.id)).resolves.toEqual(created);
  });

  it('throws ResourceNotFoundError for an unknown id', async () => {
    const repository = new InMemoryBookRepository();
    await expect(new GetBookUseCase(repository).execute(42)).rejects.toBeInstanceOf(
      ResourceNotFoundError,
    );
  });
});
```

## Run the tests

```bash
npm test
```

```text
 Test Files  3 passed (3)
      Tests  10 passed (10)
```

## When the contract breaks

To see the contract test do its job, add an undocumented field to `bookToJSON()` in `src/book/book.ts` (for example `isbn: null`) and run the tests again:

```text
 FAIL  tests/books.test.ts > Bookshelf API > POST /books creates a book
Error: POST /books 201: data must NOT have additional properties
 FAIL  tests/books.test.ts > Bookshelf API > GET /books lists created books
Error: GET /books 200: data/items/0 must NOT have additional properties
      Tests  2 failed | 8 passed (10)
```

Documenting an operation you have not built yet fails the route test instead. Either way, you fix it by changing the code or the document so they agree again, in the same commit. Revert the change before you continue.

Run `npm run type-check` alongside `npm test` in CI; Vitest runs TypeScript without checking types.

## Where to go from here

You now have the same structure the framework's own examples use: thin handlers, use cases, a repository interface with in-memory and SQL implementations, Problem Details for every error, Bearer authentication, and an OpenAPI document checked by tests.

- Deploying: [Production deployment](../development/production-deployment.md) and [Production errors](../development/production-errors.md)
- Logs, request ids and health: [Observability](../development/observability.md)
- Cursor-based paging for large lists: [Cursor pagination](../how-to/cursor-pagination.md)
- Caching and conditional requests: [ETag conditional requests](../how-to/etag-conditional-requests.md)
- Idempotent `POST` and webhooks: [Request deduplication](../how-to/request-deduplication.md), [Webhook signatures](../development/webhook-signatures.md)
- Every option of `createApp()`: [Composition root](../development/composition-root.md)
