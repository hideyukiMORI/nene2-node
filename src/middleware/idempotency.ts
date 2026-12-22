import type { Context, MiddlewareHandler } from 'hono';
import { createHash } from 'node:crypto';

import { authSubFromContext } from '../domain/resource-ownership.js';
import type { ProblemDetailsFactory } from '../http/problem-details.js';
import { problemDetailsFromContext } from '../http/problem-details.js';
import { InMemoryIdempotencyStorage, type IdempotencyStorage } from './idempotency-storage.js';

const DEFAULT_METHODS = ['POST', 'PUT', 'PATCH'] as const;

/** Scope shared by every request whose `scope` resolver returns `undefined` or `''`. */
const ANONYMOUS_IDEMPOTENCY_SCOPE = 'anonymous';

export interface IdempotencyOptions {
  readonly storage?: IdempotencyStorage;
  readonly methods?: readonly string[];
  /** Reject when the same key is reused with a different request body hash. */
  readonly requireBodyMatch?: boolean;
  /**
   * Caller scope that is part of the cache key, so two callers who send the same
   * `Idempotency-Key` never see each other's responses. Returning `undefined` (or `''`)
   * puts the request in the shared anonymous scope. Defaults to
   * {@link defaultIdempotencyScope}.
   */
  readonly scope?: (c: Context) => string | undefined;
}

/** SHA-256 hex digest of the raw body — stable fingerprint for idempotency conflict detection. */
export function requestBodyHash(body: string): string {
  return createHash('sha256').update(body, 'utf8').digest('hex');
}

/**
 * Default caller scope, read from what the framework's auth middlewares put on the context.
 * Mount `idempotencyMiddleware` after the auth middleware so these values are set.
 *
 * - `authClaims.sub` present (bearer middleware) → `sub:<sub>`
 * - verified bearer token without `sub` → `bearer:<sha256 of the Authorization header>`
 * - `credentialType === 'api_key'` (one shared machine key) → `api_key`
 * - any other non-empty `credentialType` → `credential:<credentialType>`
 * - nothing set → `undefined` (the shared anonymous scope)
 */
export function defaultIdempotencyScope(c: Context): string | undefined {
  const sub = authSubFromContext(c.get('authClaims'));
  if (sub !== undefined && sub !== '') {
    return `sub:${sub}`;
  }
  const credentialType = c.get('credentialType') as string | undefined;
  if (credentialType === 'bearer') {
    return `bearer:${requestBodyHash(c.req.header('Authorization') ?? '')}`;
  }
  if (credentialType !== undefined && credentialType !== '') {
    return credentialType === 'api_key' ? 'api_key' : `credential:${credentialType}`;
  }
  return undefined;
}

export function idempotencyMiddleware(
  problems: ProblemDetailsFactory,
  options: IdempotencyOptions = {},
): MiddlewareHandler {
  const storage = options.storage ?? new InMemoryIdempotencyStorage();
  const methods = new Set((options.methods ?? DEFAULT_METHODS).map((m) => m.toUpperCase()));
  const requireBodyMatch = options.requireBodyMatch ?? true;
  const resolveScope = options.scope ?? defaultIdempotencyScope;
  const inflight = new Map<string, Promise<void>>();

  return async (c, next) => {
    if (!methods.has(c.req.method)) {
      await next();
      return;
    }

    const key = c.req.header('Idempotency-Key')?.trim();
    if (key === undefined || key === '') {
      await next();
      return;
    }

    if (key.length > 128) {
      return problemDetailsFromContext(
        problems,
        c,
        'validation-failed',
        'Validation Failed',
        422,
        'Idempotency-Key must be at most 128 characters.',
      );
    }

    const resolved = resolveScope(c);
    const scope =
      resolved === undefined || resolved === '' ? ANONYMOUS_IDEMPOTENCY_SCOPE : resolved;
    const cacheKey = [scope, c.req.method, c.req.path, key].map(encodeURIComponent).join(':');
    const bodyHash = requestBodyHash(await c.req.raw.clone().text());

    for (;;) {
      const waiting = inflight.get(cacheKey);
      if (waiting !== undefined) {
        // Wait for the first request, then re-check storage: a stored response is replayed
        // (or 409 on a body mismatch); a 5xx is not stored, so this request runs itself.
        await waiting;
        continue;
      }

      const cached = await storage.get(cacheKey);
      if (cached !== undefined) {
        if (requireBodyMatch && cached.bodyHash !== bodyHash) {
          return problemDetailsFromContext(
            problems,
            c,
            'conflict',
            'Conflict',
            409,
            'Idempotency-Key was already used with a different request body.',
          );
        }
        return new Response(cached.body, {
          status: cached.status,
          headers: { 'Content-Type': cached.contentType, 'X-Idempotent-Replay': 'true' },
        });
      }

      if (inflight.has(cacheKey)) {
        continue;
      }
      let resolveGate!: () => void;
      inflight.set(
        cacheKey,
        new Promise<void>((resolve) => {
          resolveGate = resolve;
        }),
      );

      try {
        await next();
        const response = c.res;
        // 5xx is not stored: the client (or a waiting duplicate) may retry with the same key.
        if (response.status < 500) {
          const cloned = response.clone();
          const replayBody = await cloned.text();
          const contentType = cloned.headers.get('Content-Type') ?? 'application/json';
          await storage.set(cacheKey, {
            status: cloned.status,
            body: replayBody,
            contentType,
            bodyHash,
          });
        }
        response.headers.set('X-Idempotent-Replay', 'false');
        return;
      } finally {
        inflight.delete(cacheKey);
        resolveGate();
      }
    }
  };
}
