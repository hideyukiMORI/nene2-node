/**
 * Segment-boundary prefix match: `/cart` covers `/cart` and `/cart/1`, not `/cartoons`.
 * A prefix ending in `/` (e.g. `/cart/`) covers only paths below it.
 */
export function pathMatchesPrefix(path: string, prefix: string): boolean {
  if (path === prefix) {
    return true;
  }
  return path.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`);
}
