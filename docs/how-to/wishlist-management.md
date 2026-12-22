---
category: product
---

# Wishlist Management

A wishlist with item priorities, idempotent item adds, and existence privacy. Similar to [Content Collection](content-collection.md) but without position ordering.

## Endpoints

| Method   | Path                              | Auth                                           |
| -------- | --------------------------------- | ---------------------------------------------- |
| `POST`   | `/wishlists`                      | Required                                       |
| `GET`    | `/wishlists/:id`                  | Optional (public wishlists are visible to all) |
| `PUT`    | `/wishlists/:id`                  | Owner only                                     |
| `DELETE` | `/wishlists/:id`                  | Owner only                                     |
| `POST`   | `/wishlists/:id/items`            | Owner only                                     |
| `DELETE` | `/wishlists/:id/items/:productId` | Owner only                                     |

## Schema

```sql
CREATE TABLE wishlists (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id   TEXT    NOT NULL,
  name       TEXT    NOT NULL,
  is_public  INTEGER NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL,
  updated_at TEXT    NOT NULL
);

CREATE TABLE wishlist_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  wishlist_id INTEGER NOT NULL REFERENCES wishlists(id),
  product_id  INTEGER NOT NULL,
  priority    TEXT    NOT NULL DEFAULT 'medium'
                CHECK (priority IN ('high', 'medium', 'low')),
  note        TEXT,
  added_at    TEXT    NOT NULL,
  UNIQUE (wishlist_id, product_id)
);
```

No `position` column — this is the key difference from Content Collection.

## Existence-privacy pattern

Identical to Content Collection: GET returns 404 when the wishlist is not public and the caller is not the owner. Mutations by anyone other than the owner return 403.

`GET /wishlists/:id` has optional auth, and the bearer middleware that `createApp()` installs has no optional mode: every path under `bearerIncludePaths` requires a valid token for every method. So leave `/wishlists` out of `bearerIncludePaths` and read the caller in the handler with the same `TokenVerifier` you pass to `createApp({ tokenVerifier })`:

```ts
import type { Context } from 'hono';

import {
  ResourceNotFoundError,
  assertResourceOwner,
  authSubFromContext,
  type TokenVerifier,
} from '@hideyukimori/nene2-framework';

// Returns the caller's `sub`, or undefined for anonymous / invalid tokens.
async function optionalSub(c: Context, verifier: TokenVerifier): Promise<string | undefined> {
  const auth = c.req.header('Authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return undefined;
  try {
    return authSubFromContext(await verifier.verify(auth.slice('Bearer '.length).trim()));
  } catch {
    return undefined;
  }
}

// GET /wishlists/:id
const sub = await optionalSub(c, tokenVerifier);
const wishlist = await repo.findById(id);
if (!wishlist) throw new ResourceNotFoundError('wishlist', id);

const isOwner = sub !== undefined && wishlist.ownerId === sub;
const isPublic = wishlist.isPublic;

if (!isPublic && !isOwner) throw new ResourceNotFoundError('wishlist', id); // 404 — hide existence

// PUT/DELETE/POST items
assertResourceOwner(wishlist.ownerId, sub, 'wishlist', id); // 403 if not owner (or anonymous)
```

`ResourceNotFoundError` (404) and `ResourceAccessDeniedError` (403, thrown by `assertResourceOwner`) are handled by default.

## Idempotent item add (201 / 200)

```ts
async addItem(wishlistId: number, productId: number, priority: string, note: string | null, ownerId: string) {
  const wishlist = await this.repo.findById(wishlistId);
  if (!wishlist) throw new ResourceNotFoundError('wishlist', wishlistId);
  assertResourceOwner(wishlist.ownerId, ownerId, 'wishlist', wishlistId);

  const existing = await this.repo.findItem(wishlistId, productId);
  if (existing) {
    return { status: 200 as const, item: existing };  // already in wishlist
  }

  const item = await this.repo.addItem(wishlistId, productId, priority, note);
  return { status: 201 as const, item };
}
```

Two concurrent adds of the same product can both miss `findItem`; the second INSERT then violates `UNIQUE (wishlist_id, product_id)` and the framework responds with `409 Conflict`. Catch it with `classifyDatabaseError(err) === 'unique'` and return the existing item if you want to return 200 in that case too.

## Priority fallback validation

Accept only `'high'`, `'medium'` or `'low'`. Either reject unknown values or silently fall back to a default:

```ts
import { ValidationError, ValidationException } from '@hideyukimori/nene2-framework';

// Reject unknown values (recommended — explicit contract)
const VALID_PRIORITIES = ['high', 'medium', 'low'] as const;
if (!VALID_PRIORITIES.includes(body.priority)) {
  throw new ValidationException([
    new ValidationError('priority', 'must be high, medium, or low', 'invalid_value'),
  ]);
}

// — OR — default to 'medium' for missing/unknown (lenient)
const priority = VALID_PRIORITIES.includes(body.priority) ? body.priority : 'medium';
```

`ValidationException` takes `ValidationError` instances; plain `{ field, message }` objects make the error handler itself throw, and the client gets a `500`.

## Framework features used

| Feature          | Import                                                                    |
| ---------------- | ------------------------------------------------------------------------- |
| JWT sub          | `authSubFromContext`                                                      |
| BOLA ownership   | `assertResourceOwner`                                                     |
| 403 / 404 errors | `ResourceAccessDeniedError`, `ResourceNotFoundError` (handled by default) |
| Optional auth    | `TokenVerifier`                                                           |
| UTC timestamp    | `utcNowIso`                                                               |
| Validation error | `ValidationException`, `ValidationError`                                  |
