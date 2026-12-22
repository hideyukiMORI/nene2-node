---
category: product
---

# Content Versioning (Append-Only History)

Append-only version history for articles with per-version retrieval and rollback. The current content stays in the parent table; every version, including the current one, is also stored in a separate history table.

## Endpoints

| Method | Path                              | Auth       |
| ------ | --------------------------------- | ---------- |
| `POST` | `/articles`                       | Required   |
| `GET`  | `/articles/:id`                   | Required   |
| `PUT`  | `/articles/:id`                   | Owner only |
| `GET`  | `/articles/:id/versions`          | Required   |
| `GET`  | `/articles/:id/versions/:version` | Required   |
| `POST` | `/articles/:id/rollback`          | Owner only |

## Schema

```sql
CREATE TABLE articles (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  title           TEXT    NOT NULL,
  body            TEXT    NOT NULL,
  current_version INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL
);

CREATE TABLE article_versions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id INTEGER NOT NULL REFERENCES articles(id),
  version    INTEGER NOT NULL,
  title      TEXT    NOT NULL,
  body       TEXT    NOT NULL,
  created_at TEXT    NOT NULL,
  UNIQUE (article_id, version)
);
```

`articles` holds the current (latest) state. `article_versions` is append-only — rows are never deleted or updated.

## Create (version 1)

When an article is created, write to both `articles` and `article_versions`:

```ts
async create(title: string, body: string): Promise<Article> {
  const now = utcNowIso();
  return runTransaction(txManager, async (conn) => {
    const id = await conn.insert(
      'INSERT INTO articles (title, body, current_version, created_at, updated_at) VALUES (?, ?, 1, ?, ?)',
      [title, body, now, now],
    );
    await conn.execute(
      'INSERT INTO article_versions (article_id, version, title, body, created_at) VALUES (?, 1, ?, ?, ?)',
      [id, title, body, now],
    );
    return { id, title, body, currentVersion: 1, createdAt: now, updatedAt: now };
  });
}
```

## Update (append new version)

Updates never overwrite `article_versions` — they always append:

```ts
async update(id: number, title: string, body: string): Promise<Article> {
  const article = await this.repo.findById(id);
  if (!article) throw new ResourceNotFoundError('article', id); // → 404

  const nextVersion = article.currentVersion + 1;
  const now = utcNowIso();

  return runTransaction(txManager, async (conn) => {
    await conn.execute(
      'UPDATE articles SET title = ?, body = ?, current_version = ?, updated_at = ? WHERE id = ?',
      [title, body, nextVersion, now, id],
    );
    await conn.execute(
      'INSERT INTO article_versions (article_id, version, title, body, created_at) VALUES (?, ?, ?, ?, ?)',
      [id, nextVersion, title, body, now],
    );
    return { ...article, title, body, currentVersion: nextVersion, updatedAt: now };
  });
}
```

`nextVersion` is computed from a read outside the transaction, so two concurrent updates of the same article can pick the same number. The `UNIQUE (article_id, version)` constraint stops the second one: its transaction rolls back and the framework answers **409 Conflict** (it classifies the UNIQUE violation even through `runTransaction`'s wrapper). For an explicit client-side guard, add optimistic concurrency with `If-Match` — see [optimistic-concurrency.md](../development/optimistic-concurrency.md).

## Rollback = new version with old content

Rollback does not undo — it creates a new version with the content of a previous version:

```ts
async rollback(id: number, targetVersion: number): Promise<Article> {
  const article = await this.repo.findById(id);
  if (!article) throw new ResourceNotFoundError('article', id); // → 404

  const targetRow = await executor.fetchOne(
    'SELECT * FROM article_versions WHERE article_id = ? AND version = ?',
    [id, targetVersion],
  );
  if (!targetRow) throw new ResourceNotFoundError('article version', targetVersion);

  // This is just an update with the old content
  return this.update(id, String(targetRow['title']), String(targetRow['body']));
}
```

The new version's number is `current_version + 1`, so the rollback is auditable.

## Get specific version

`ResourceNotFoundError` is mapped to 404 by the handlers `createApp` registers by default.

```ts
app.get('/articles/:id/versions/:version', async (c) => {
  const id = Number(c.req.param('id'));
  const version = Number(c.req.param('version'));

  const row = await executor.fetchOne(
    'SELECT * FROM article_versions WHERE article_id = ? AND version = ?',
    [id, version],
  );
  if (!row) throw new ResourceNotFoundError('article version', version);

  return c.json(mapVersionRow(row));
});
```

## Benefits of append-only versioning

- Any version is always accessible — nothing is lost
- Rollbacks are themselves versioned and auditable
- DB-level rollback (transaction abort) and logical rollback (content revert) are independent
- Diff between versions is possible by comparing consecutive rows

## Framework features used

| Feature            | Import                  |
| ------------------ | ----------------------- |
| Atomic multi-write | `runTransaction`        |
| JWT sub            | `authSubFromContext`    |
| Ownership check    | `assertResourceOwner`   |
| UTC timestamps     | `utcNowIso`             |
| 404                | `ResourceNotFoundError` |
