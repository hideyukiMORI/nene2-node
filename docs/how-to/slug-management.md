---
category: product
---

# Slug Management

URL-safe slug generation from titles, automatic collision resolution with a numeric suffix, and a history table for 301 redirects of old slugs.

## Schema

```sql
CREATE TABLE articles (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT    NOT NULL,
  slug       TEXT    NOT NULL UNIQUE,  -- canonical slug
  body       TEXT    NOT NULL,
  created_at TEXT    NOT NULL,
  updated_at TEXT    NOT NULL
);

CREATE TABLE slug_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id  INTEGER NOT NULL REFERENCES articles(id),
  old_slug    TEXT    NOT NULL UNIQUE,  -- redirect source
  replaced_at TEXT    NOT NULL
);
```

## Slug generation

```ts
function generateSlug(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize('NFD') // decompose accented chars
    .replace(/[\u0300-\u036f]/g, '') // strip diacritics
    .replace(/[^a-z0-9\s-]/g, '') // remove non-alphanumeric
    .trim()
    .replace(/[\s_-]+/g, '-') // whitespace/underscores → hyphen
    .replace(/^-+|-+$/g, ''); // trim leading/trailing hyphens
  // A title with no Latin letters or digits (e.g. Japanese) leaves nothing.
  return slug !== '' ? slug : 'article';
}
```

## Collision resolution

If the slug already exists, append `-2`, `-3`, … until a free slot is found. Pass the article's own id when renaming, so that the article does not collide with its own current slug:

```ts
async generateUniqueSlug(baseSlug: string, excludeId?: number): Promise<string> {
  let slug = baseSlug;
  let counter = 2;
  while (true) {
    const existing = await executor.fetchOne('SELECT id FROM articles WHERE slug = ?', [slug]);
    if (!existing || Number(existing['id']) === excludeId) return slug;
    slug = `${baseSlug}-${counter++}`;
  }
}
```

The check and the later INSERT/UPDATE are separate statements, so two concurrent requests can pick the same free slug. The `UNIQUE` constraint on `articles.slug` stops the second one, and the framework responds with `409 Conflict`; the client can retry.

## Update slug + record history

When a title changes and the slug is regenerated, the old slug must be stored for 301 redirects:

```ts
async updateTitle(id: number, title: string): Promise<Article> {
  const article = await repo.findById(id);
  if (!article) throw new ResourceNotFoundError('article', id);

  const newSlug = await generateUniqueSlug(generateSlug(title), id);
  const now = utcNowIso();

  if (newSlug !== article.slug) {
    // Record old slug for redirect
    await executor.execute(
      'INSERT OR IGNORE INTO slug_history (article_id, old_slug, replaced_at) VALUES (?, ?, ?)',
      [id, article.slug, now],
    );
  }

  await executor.execute(
    'UPDATE articles SET title = ?, slug = ?, updated_at = ? WHERE id = ?',
    [title, newSlug, now, id],
  );
  return { ...article, title, slug: newSlug, updatedAt: now };
}
```

`INSERT OR IGNORE` avoids errors if the old slug is already in history from a previous rename. It is SQLite syntax: use `INSERT IGNORE` on MySQL and `INSERT ... ON CONFLICT (old_slug) DO NOTHING` on PostgreSQL. Run the history INSERT and the UPDATE in one transaction (`runTransaction`) if a half-applied rename is a problem for you.

## 301 redirect lookup

```ts
app.get('/articles/:slug', async (c) => {
  const slug = c.req.param('slug');

  // Try canonical slug first
  const article = await executor.fetchOne('SELECT * FROM articles WHERE slug = ?', [slug]);
  if (article) return c.json(mapArticle(article));

  // Check history for redirect
  const history = await executor.fetchOne(
    `SELECT a.slug AS canonical_slug
     FROM slug_history h
     JOIN articles a ON a.id = h.article_id
     WHERE h.old_slug = ?`,
    [slug],
  );
  if (history) {
    return c.redirect(`/articles/${history['canonical_slug']}`, 301);
  }

  throw new ResourceNotFoundError('article', slug); // 404, handled by default
});
```

## Framework features used

| Feature        | Import                  |
| -------------- | ----------------------- |
| UTC timestamps | `utcNowIso`             |
| Not found      | `ResourceNotFoundError` |
