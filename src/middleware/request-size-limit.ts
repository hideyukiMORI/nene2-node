import type { Context, MiddlewareHandler } from 'hono';

import type { ProblemDetailsFactory } from '../http/problem-details.js';
import { problemDetailsFromContext } from '../http/problem-details.js';

function payloadTooLarge(problems: ProblemDetailsFactory, c: Context): Response {
  return problemDetailsFromContext(
    problems,
    c,
    'payload-too-large',
    'Payload Too Large',
    413,
    'Request body exceeds the configured size limit.',
  );
}

/**
 * Reject request bodies larger than `maxBytes` with 413 Problem Details.
 *
 * A `Content-Length` header (without `Transfer-Encoding`) is checked up front. Any other
 * body — chunked, or with no length — is read and counted: past `maxBytes` the request is
 * rejected; within it the bytes are put back on `c.req.raw`, so handlers read the body
 * as usual (`c.req.json()`, `parseJsonObjectBody(c.req.raw)`).
 */
export function requestSizeLimitMiddleware(
  problems: ProblemDetailsFactory,
  maxBytes: number,
): MiddlewareHandler {
  return async (c, next) => {
    const raw = c.req.raw;
    const contentLength = raw.headers.get('Content-Length');
    if (contentLength !== null && !raw.headers.has('Transfer-Encoding')) {
      const length = Number.parseInt(contentLength, 10);
      if (Number.isFinite(length) && length > maxBytes) {
        return payloadTooLarge(problems, c);
      }
      await next();
      return;
    }

    if (raw.body === null) {
      await next();
      return;
    }

    const reader: ReadableStreamDefaultReader<Uint8Array> = raw.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      size += value.byteLength;
      if (size > maxBytes) {
        void reader.cancel().catch(() => undefined);
        return payloadTooLarge(problems, c);
      }
      chunks.push(value);
    }

    const body = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    c.req.raw = new Request(raw, { body });
    await next();
  };
}
