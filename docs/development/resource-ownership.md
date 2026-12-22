# Resource ownership (BOLA mitigation)

The framework does **not** auto-filter queries by owner or tenant. Apps must enforce ownership in their handlers or use cases.

## Helpers

```ts
import {
  assertResourceOwner,
  authSubFromContext,
  createApp,
  ResourceNotFoundError,
} from '@hideyukimori/nene2-framework';

// `authClaims` is only set on paths covered by the Bearer middleware.
const { app, database } = await createApp({ bearerIncludePaths: ['/orders'] });

app.get('/orders/:id', async (c) => {
  const id = c.req.param('id');
  const row = await database!.queryExecutor.fetchOne(
    'SELECT id, owner_id, label FROM orders WHERE id = ?',
    [id],
  );
  if (row === undefined) {
    throw new ResourceNotFoundError('order', id);
  }

  const sub = authSubFromContext(c.get('authClaims'));
  assertResourceOwner(String(row['owner_id']), sub, 'order', id);

  return c.json(row);
});
```

`assertResourceOwner(recordOwnerId, authSub, resourceLabel, resourceId)` throws `ResourceAccessDeniedError` when `authSub` is missing or differs from `recordOwnerId`. The default `createApp()` handler maps it to a **403 Forbidden** Problem Details response. The response includes `resource` and `resourceId`.

`authSubFromContext()` takes the claims object (`c.get('authClaims')`), not the Hono context, and returns the `sub` claim when it is a string.

Example note/tag routes (`/examples/notes`, `/examples/tags`) apply this pattern when `includeExamples` is enabled: a Bearer token is required, lists are scoped to `sub`, and get/update/delete call `assertResourceOwner`.

## Friction to expect

- Missing check → cross-user **200** responses.
- List endpoints need the owner in the query (`WHERE owner_id = ?`); the assert helper only guards single-row access.
- Returning **404** instead of **403** hides the resource's existence; choose according to your API's policy. For 404 semantics, use `assertTenantScope()` or throw `ResourceNotFoundError` instead (see [tenant isolation](../how-to/tenant-isolation.md)).
