---
category: product
---

# Content Collection

Curated article collection system with public/private visibility, idempotent item add, and position compaction. Demonstrates existence-privacy (IDOR prevention), BOLA ownership checks, and idempotent nested-resource writes.

## Endpoints

| Method   | Path                                | Auth                                             |
| -------- | ----------------------------------- | ------------------------------------------------ |
| `POST`   | `/collections`                      | Required                                         |
| `GET`    | `/collections/:id`                  | Optional (public collections are visible to all) |
| `PUT`    | `/collections/:id`                  | Owner only                                       |
| `DELETE` | `/collections/:id`                  | Owner only                                       |
| `POST`   | `/collections/:id/items`            | Owner only                                       |
| `DELETE` | `/collections/:id/items/:articleId` | Owner only                                       |

## Schema

```sql
CREATE TABLE collections (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id   TEXT    NOT NULL,           -- JWT sub
  name       TEXT    NOT NULL,
  is_public  INTEGER NOT NULL DEFAULT 0, -- 0 = private, 1 = public
  created_at TEXT    NOT NULL,
  updated_at TEXT    NOT NULL
);

CREATE TABLE collection_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  collection_id INTEGER NOT NULL REFERENCES collections(id),
  article_id    INTEGER NOT NULL,
  position      INTEGER NOT NULL,
  added_at      TEXT    NOT NULL,
  UNIQUE (collection_id, article_id)
);
```

## Existence-privacy pattern (GET → 404, mutations → 403)

Non-public collections return **404** to unauthenticated or non-owner callers on GET. Returning 403 would confirm the collection exists. For mutation routes (PUT/DELETE/POST items), use 403 to signal "permission denied" explicitly.

```ts
import {
  assertResourceOwner,
  authSubFromContext,
  ResourceNotFoundError,
} from '@hideyukimori/nene2-framework';

// In your handler
const ownerId = authSubFromContext(c.get('authClaims'));

// GET — existence-privacy
if (!collection.isPublic && collection.ownerId !== ownerId) {
  throw new ResourceNotFoundError('collection', id); // → 404
}

// PUT/DELETE/POST items — ownership
assertResourceOwner(collection.ownerId, ownerId, 'collection', id); // → ResourceAccessDeniedError → 403
```

`ResourceNotFoundError` (404) and `ResourceAccessDeniedError` (403) are mapped by the handlers `createApp` registers by default. Errors you define yourself — here a `CollectionFullError` for the 50-item cap — need a handler passed in `domainHandlers`; otherwise they surface as 500. `authClaims` is only set on paths listed in `bearerIncludePaths`:

```ts
import {
  createApp,
  createProblemDetailsFactory,
  createSimpleDomainHandler,
  DomainError,
  loadAppSettings,
} from '@hideyukimori/nene2-framework';

class CollectionFullError extends DomainError {
  constructor() {
    super('A collection can hold at most 50 items.');
    this.name = 'CollectionFullError';
  }
}

const settings = loadAppSettings();
const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);

const { app } = await createApp({
  settings,
  bearerIncludePaths: ['/collections'],
  domainHandlers: [
    createSimpleDomainHandler(problems, {
      ExceptionClass: CollectionFullError,
      problemType: 'collection-full',
      title: 'Collection Full',
      status: 409,
      detailFromError: (error) => error.message,
    }),
  ],
});
```

`bearerIncludePaths` requires a valid token for **every** method under the prefix. To keep `GET /collections/:id` open to anonymous callers (public collections), leave `/collections` out of the bearer prefixes and verify the token yourself in every `/collections` handler (on this `GET`, only when an `Authorization` header is present) with the same `TokenVerifier` you give `createApp` (for example `await verifier.verify(token)`) to learn the caller's `sub`.

## Idempotent item add (201 / 200)

Check for an existing item before inserting. Run the capacity check only for genuinely new items.

```ts
// CollectionItemUseCase.addItem
async addItem(collectionId: number, articleId: number, ownerId: string) {
  const collection = await this.repo.findById(collectionId);
  if (!collection) throw new ResourceNotFoundError('collection', collectionId);
  assertResourceOwner(collection.ownerId, ownerId, 'collection', collectionId);

  const existing = await this.repo.findItem(collectionId, articleId);
  if (existing) {
    return { status: 200, articleId };  // idempotent — already added
  }

  const count = await this.repo.countItems(collectionId);
  if (count >= 50) throw new CollectionFullError();

  await this.repo.addItem(collectionId, articleId);
  return { status: 201, articleId };
}
```

In the handler, use the returned `status` directly:

```ts
const result = await useCase.addItem(id, body.articleId, authSubFromContext(c.get('authClaims')));
return c.json({ message: 'ok', articleId: result.articleId }, result.status);
```

## Position compact after delete

When an item is removed, shift later positions down to prevent gaps. Run the delete and the shift in one transaction so a failure between them cannot leave a gap:

```ts
// In SqliteCollectionRepository (transactionManager: nene2.database.transactionManager)
async removeItem(collectionId: number, articleId: number): Promise<void> {
  await runTransaction(this.transactionManager, async (tx) => {
    const item = await tx.fetchOne(
      'SELECT position FROM collection_items WHERE collection_id = ? AND article_id = ?',
      [collectionId, articleId],
    );
    if (!item) throw new ResourceNotFoundError('collection item', articleId);

    await tx.execute('DELETE FROM collection_items WHERE collection_id = ? AND article_id = ?', [
      collectionId,
      articleId,
    ]);
    // Close the gap
    await tx.execute(
      'UPDATE collection_items SET position = position - 1 WHERE collection_id = ? AND position > ?',
      [collectionId, Number(item['position'])],
    );
  });
}
```

## Nested route parameter extraction

For `DELETE /collections/:id/items/:articleId`, Hono makes both params available:

```ts
app.delete('/collections/:id/items/:articleId', async (c) => {
  const id = Number(c.req.param('id'));
  const articleId = Number(c.req.param('articleId'));
  // ...
});
```

## Duplicate-add as 409 (alternative via DB constraint)

If you prefer to let the DB enforce uniqueness, simply let the insert throw: the
framework's error handler runs `classifyDatabaseError` on uncaught errors and
answers a UNIQUE violation with a generic 409 Problem Details response. To
customise the response, classify the error yourself — `classifyDatabaseError`
returns `'unique'`, `'foreign_key'` or `undefined`:

```ts
import { classifyDatabaseError } from '@hideyukimori/nene2-framework';

try {
  await executor.insert(
    'INSERT INTO collection_items (collection_id, article_id, position, added_at) VALUES (?, ?, ?, ?)',
    [id, articleId, position, utcNowIso()],
  );
} catch (err) {
  if (classifyDatabaseError(err) === 'unique') {
    return c.json({ message: 'already added', articleId }, 200);
  }
  throw err;
}
```

Choose the **application-layer check** (findItem first) when you want clean 201/200
differentiation. Choose the **DB constraint** approach when you want simplicity and
don't need to distinguish new items from already-added ones.

## Framework features used

| Feature                        | Import                                                                  |
| ------------------------------ | ----------------------------------------------------------------------- |
| JWT sub extraction             | `authSubFromContext`                                                    |
| BOLA ownership check           | `assertResourceOwner`                                                   |
| 403 / 404 errors               | `ResourceAccessDeniedError`, `ResourceNotFoundError` (default handlers) |
| Custom error → status          | `createSimpleDomainHandler`                                             |
| UNIQUE violation → 409         | `classifyDatabaseError`                                                 |
| UTC timestamp                  | `utcNowIso`                                                             |
| Transaction (delete + compact) | `runTransaction`                                                        |
