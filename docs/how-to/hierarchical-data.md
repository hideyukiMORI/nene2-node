---
category: database
---

# Hierarchical Data (Self-Referential FK + Materialized Path)

Store a tree (categories, org charts, nested comments) in a single SQL table using a self-referential `parent_id` FK and a **materialized path** (`/1/3/7/`) for single-query subtree lookups.

## Schema

```sql
CREATE TABLE categories (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL,
  parent_id  INTEGER,                     -- NULL = root node
  path       TEXT    NOT NULL UNIQUE,     -- "/1/", "/1/3/", "/1/3/7/"
  depth      INTEGER NOT NULL DEFAULT 0, -- 0 = root
  created_at TEXT    NOT NULL,
  FOREIGN KEY (parent_id) REFERENCES categories(id)
);
```

Path convention: always starts and ends with `/`. Root: `/1/`. Child of root: `/1/5/`.

## Endpoints

| Method   | Path                      | Auth     |
| -------- | ------------------------- | -------- |
| `POST`   | `/categories`             | Admin    |
| `GET`    | `/categories`             | Optional |
| `GET`    | `/categories/:id`         | Optional |
| `GET`    | `/categories/:id/subtree` | Optional |
| `DELETE` | `/categories/:id`         | Admin    |

## Create with path calculation

The path contains the row's own id, which is only known after the INSERT. Insert with a unique placeholder path, then UPDATE it. `insert()` returns the new id (`execute()` returns the number of affected rows, not the id). Run both statements in one transaction so no reader ever sees the placeholder:

```ts
import { randomUUID } from 'node:crypto';

import {
  ResourceNotFoundError,
  ValidationError,
  ValidationException,
  runTransaction,
  utcNowIso,
} from '@hideyukimori/nene2-framework';

async create(name: string, parentId: number | null): Promise<Category> {
  return runTransaction(transactionManager, async (tx) => {
    let parentPath = '/';
    let depth = 0;

    if (parentId !== null) {
      const parent = await tx.fetchOne('SELECT * FROM categories WHERE id = ?', [parentId]);
      if (!parent) throw new ResourceNotFoundError('category', parentId);
      parentPath = String(parent['path']);
      depth = Number(parent['depth']) + 1;
    }

    const now = utcNowIso();
    // `path` is UNIQUE, so the placeholder must be unique too.
    const id = await tx.insert(
      'INSERT INTO categories (name, parent_id, path, depth, created_at) VALUES (?, ?, ?, ?, ?)',
      [name, parentId, `__tmp__${randomUUID()}`, depth, now],
    );

    const path = `${parentPath}${id}/`;
    await tx.execute('UPDATE categories SET path = ? WHERE id = ?', [path, id]);

    return { id, name, parentId, path, depth, createdAt: now };
  });
}
```

`ResourceNotFoundError` is mapped to a 404 Problem Details response by the handlers `createApp()` registers by default.

## Subtree query

```ts
async getSubtree(id: number): Promise<Category[]> {
  const root = await executor.fetchOne('SELECT * FROM categories WHERE id = ?', [id]);
  if (!root) throw new ResourceNotFoundError('category', id);

  const rows = await executor.fetchAll(
    "SELECT * FROM categories WHERE path LIKE ? ORDER BY path",
    [`${root['path']}%`],
  );
  return rows.map(mapRow);
}
```

`LIKE '/1/3/%'` matches node 3 and all of its descendants in one query — no recursive CTE needed.

## Delete with subtree

```ts
async delete(id: number): Promise<void> {
  const node = await executor.fetchOne('SELECT * FROM categories WHERE id = ?', [id]);
  if (!node) throw new ResourceNotFoundError('category', id);

  // Delete all descendants first (FK constraint), then the node
  await executor.execute(
    "DELETE FROM categories WHERE path LIKE ? AND id != ?",
    [`${node['path']}%`, id],
  );
  await executor.execute('DELETE FROM categories WHERE id = ?', [id]);
}
```

## Move subtree (re-parent)

A move rewrites the path and depth of the node and all of its descendants. Reject a missing parent and a move into the node's own subtree (which would create a cycle), and run the whole move in one transaction:

```ts
async move(id: number, newParentId: number | null): Promise<void> {
  await runTransaction(transactionManager, async (tx) => {
    const node = await tx.fetchOne('SELECT * FROM categories WHERE id = ?', [id]);
    if (!node) throw new ResourceNotFoundError('category', id);
    const oldPath = String(node['path']);
    const oldDepth = Number(node['depth']);

    let newParentPath = '/';
    let newDepth = 0;
    if (newParentId !== null) {
      const parent = await tx.fetchOne('SELECT path, depth FROM categories WHERE id = ?', [
        newParentId,
      ]);
      if (!parent) throw new ResourceNotFoundError('category', newParentId);
      newParentPath = String(parent['path']);
      if (newParentPath.startsWith(oldPath)) {
        throw new ValidationException([
          new ValidationError('parentId', 'Cannot move a node under itself', 'cycle'),
        ]);
      }
      newDepth = Number(parent['depth']) + 1;
    }

    const newPath = `${newParentPath}${id}/`;
    const depthDelta = newDepth - oldDepth;

    // Update all descendants' paths and depths
    const descendants = await tx.fetchAll(
      'SELECT id, path, depth FROM categories WHERE path LIKE ? AND id != ?',
      [`${oldPath}%`, id],
    );
    for (const desc of descendants) {
      const updatedPath = newPath + String(desc['path']).slice(oldPath.length);
      await tx.execute('UPDATE categories SET path = ?, depth = ? WHERE id = ?', [
        updatedPath,
        Number(desc['depth']) + depthDelta,
        Number(desc['id']),
      ]);
    }
    await tx.execute('UPDATE categories SET parent_id = ?, path = ?, depth = ? WHERE id = ?', [
      newParentId,
      newPath,
      newDepth,
      id,
    ]);
  });
}
```

## Framework features used

| Feature        | Import                                   |
| -------------- | ---------------------------------------- |
| UTC timestamps | `utcNowIso`                              |
| Validation     | `ValidationException`, `ValidationError` |
| Not found      | `ResourceNotFoundError`                  |
| Transactions   | `runTransaction`                         |
