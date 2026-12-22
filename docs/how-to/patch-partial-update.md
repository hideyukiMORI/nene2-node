---
category: api-design
---

# How-to: PATCH partial update (JSON Merge Patch)

A `PATCH` endpoint should apply only the fields the client sent (RFC 7396 JSON
Merge Patch), reject immutable fields, and — for safe concurrent edits — check
an ETag. `applyMergePatch` handles the merge and the field guards; pair it with the
existing ETag and ownership helpers.

## Usage

```ts
import {
  ResourceNotFoundError,
  applyMergePatch,
  checkPreconditions,
  computeETag,
  parseJsonObjectBody,
} from '@hideyukimori/nene2-framework';

app.patch('/documents/:id', async (c) => {
  const id = c.req.param('id');
  const doc = repo.find(id);
  // Owner-only: 404 (not 403) to avoid enumeration.
  if (doc === undefined || doc.owner_id !== currentUserId(c)) {
    throw new ResourceNotFoundError('document', id);
  }

  // Conditional edit — 412 if the client's ETag is stale.
  const etag = computeETag(`${doc.id}:${doc.version}`);
  const failed = checkPreconditions(c, problems, etag, { require: false });
  if (failed !== null) return failed;

  // An empty, malformed or non-object body → 400 invalid-json
  // (c.req.json() would turn malformed JSON into a 500).
  const body = await parseJsonObjectBody(c.req.raw);

  // Merge patch — throws ValidationException (422) on immutable/unknown keys.
  const patched = applyMergePatch(doc, body, {
    immutable: ['id', 'owner_id', 'version', 'created_at'],
    defaults: { status: 'draft' }, // {"status": null} resets to 'draft'
  });

  // Save with `UPDATE ... WHERE id = ? AND version = ?` and pass the affected-row
  // count to assertRowsAffected() (→ 409), so a write that lands between the
  // ETag check and this save is not silently overwritten.
  const saved = repo.save({ ...patched, version: doc.version + 1 });
  return c.json(saved, 200, { ETag: computeETag(`${saved.id}:${saved.version}`) });
});
```

## Merge semantics (RFC 7396)

| Patch                                  | Effect                                               |
| -------------------------------------- | ---------------------------------------------------- |
| `{"title": "X"}`                       | sets `title`; everything else unchanged              |
| `{}`                                   | no-op (returns a clone)                              |
| `{"body": null}`                       | deletes `body`                                       |
| `{"status": null}` + `defaults.status` | resets `status` to the default                       |
| `{"meta": {"b": 3}}`                   | recursively merges into `meta`                       |
| `{"tags": ["c"]}`                      | replaces the array wholesale (arrays are not merged) |

The input object is never mutated — `applyMergePatch` returns a new object.

## Field guards

```ts
applyMergePatch(doc, body, {
  immutable: ['id', 'owner_id', 'version', 'created_at'], // → 422 code "immutable"
  allowed: ['title', 'body', 'status'], // others → 422 "unknown_field"
});
```

Both checks collect **all** offending keys into one `ValidationException` (→ 422)
via the validation collector, so the client sees every problem at once. A
non-object `patch` argument also results in a `422`.

## Related helpers

| Concern                  | Helper                                                                                   |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| Owner-only (404)         | explicit guard + `ResourceNotFoundError`; `assertResourceOwner` results in a 403 instead |
| Conditional edit (412)   | `checkPreconditions` (`If-Match`)                                                        |
| ETag generation          | `computeETag`                                                                            |
| Lost-update guard (409)  | `assertRowsAffected`                                                                     |
| Collected error response | `createValidationCollector` (used internally)                                            |

## What NOT to do

| Anti-pattern                            | Risk                                                |
| --------------------------------------- | --------------------------------------------------- |
| Replace the whole row on PATCH          | Unspecified fields silently wiped                   |
| Treat a missing key as `null`           | Absent means "leave alone"; null means reset/delete |
| Allow `id`/`owner_id`/`version` through | Privilege/ownership escalation, lost updates        |
| 403 for another user's resource         | Leaks existence — use 404                           |
| Mutate the loaded entity in place       | Hard-to-trace state bugs; patch returns a copy      |
