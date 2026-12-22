---
category: product
---

# Content Relations (Typed M:N Self-Referential Links)

Link articles to each other with typed, directed edges. Every link is stored in both directions automatically: symmetric types (e.g., `related`) use the same type for the reverse edge, and asymmetric types (e.g., `sequel`/`prequel`) use their explicit inverse.

## Schema

```sql
CREATE TABLE articles (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT    NOT NULL,
  body       TEXT    NOT NULL,
  created_at TEXT    NOT NULL
);

CREATE TABLE article_relations (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id    INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  related_id    INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  relation_type TEXT    NOT NULL
                  CHECK (relation_type IN ('related', 'sequel', 'prequel', 'reference')),
  created_at    TEXT    NOT NULL,
  UNIQUE (article_id, related_id, relation_type)
);
```

## Relation types and inverses

| Type        | Inverse                 |
| ----------- | ----------------------- |
| `related`   | `related` (symmetric)   |
| `sequel`    | `prequel`               |
| `prequel`   | `sequel`                |
| `reference` | `reference` (symmetric) |

## Add relation with automatic inverse

Both rows are written in one transaction, so a relation never exists in only one direction:

```ts
import {
  runTransaction,
  utcNowIso,
  ValidationError,
  ValidationException,
} from '@hideyukimori/nene2-framework';

const INVERSES: Record<string, string> = {
  related: 'related',
  sequel: 'prequel',
  prequel: 'sequel',
  reference: 'reference',
};

async addRelation(articleId: number, relatedId: number, type: string): Promise<void> {
  const inverseType = INVERSES[type];
  if (inverseType === undefined) {
    throw new ValidationException([
      new ValidationError('relation_type', 'unknown relation type', 'invalid_value'),
    ]);
  }
  if (articleId === relatedId) {
    throw new ValidationException([
      new ValidationError('related_id', 'cannot relate an article to itself', 'invalid_value'),
    ]);
  }

  // transactionManager: nene2.database.transactionManager from createApp()
  await runTransaction(transactionManager, async (tx) => {
    const now = utcNowIso();
    await tx.insert(
      'INSERT INTO article_relations (article_id, related_id, relation_type, created_at) VALUES (?, ?, ?, ?)',
      [articleId, relatedId, type, now],
    );
    await tx.insert(
      'INSERT INTO article_relations (article_id, related_id, relation_type, created_at) VALUES (?, ?, ?, ?)',
      [relatedId, articleId, inverseType, now],
    );
  });
}
```

If the relation (or its inverse) already exists, the UNIQUE constraint fails, the transaction rolls back, and the framework's error handler answers **409 Conflict** — it runs `classifyDatabaseError` on the error and on its `cause`, so this works through `runTransaction`'s wrapper. A `related_id` that does not exist fails the foreign key and is answered with **422**. To return your own response instead, catch the error outside `runTransaction` and test `classifyDatabaseError(err) === 'unique'` (the function returns `'unique'`, `'foreign_key'` or `undefined`).

## Remove relation (both directions)

```ts
async removeRelation(articleId: number, relatedId: number, type: string): Promise<void> {
  const inverseType = INVERSES[type];
  if (inverseType === undefined) {
    throw new ValidationException([
      new ValidationError('relation_type', 'unknown relation type', 'invalid_value'),
    ]);
  }
  await runTransaction(transactionManager, async (tx) => {
    await tx.execute(
      'DELETE FROM article_relations WHERE article_id = ? AND related_id = ? AND relation_type = ?',
      [articleId, relatedId, type],
    );
    await tx.execute(
      'DELETE FROM article_relations WHERE article_id = ? AND related_id = ? AND relation_type = ?',
      [relatedId, articleId, inverseType],
    );
  });
}
```

## Query relations for an article

```ts
async getRelations(articleId: number, type?: string): Promise<RelatedArticle[]> {
  const typeFilter = type ? ' AND r.relation_type = ?' : '';
  const params = type ? [articleId, type] : [articleId];
  const rows = await executor.fetchAll(
    `SELECT a.id, a.title, a.created_at, r.relation_type
     FROM article_relations r
     JOIN articles a ON a.id = r.related_id
     WHERE r.article_id = ?${typeFilter}
     ORDER BY r.created_at DESC`,
    params,
  );
  return rows.map(mapRow);
}
```

## Framework features used

| Feature                | Import                                   |
| ---------------------- | ---------------------------------------- |
| UNIQUE violation → 409 | automatic (`classifyDatabaseError`)      |
| Transactions           | `runTransaction`                         |
| UTC timestamps         | `utcNowIso`                              |
| Validation             | `ValidationException`, `ValidationError` |
