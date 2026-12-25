/**
 * Keep an async loader's answer for the life of the server process, in production only. For content read from
 * disk that only changes on deploy (lessons, drills, client projects, the residency), now that the gated pages render
 * per request. In development every call reads afresh, so edits show up without a restart. A failed load is not
 * kept, so the next request tries again.
 */
export function memoInProd<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
  key: (...args: A) => string = () => "",
): (...args: A) => Promise<R> {
  if (process.env.NODE_ENV !== "production") return fn;
  const cache = new Map<string, Promise<R>>();
  return (...args: A) => {
    const k = key(...args);
    let hit = cache.get(k);
    if (!hit) {
      hit = fn(...args);
      cache.set(k, hit);
      hit.catch(() => cache.delete(k));
    }
    return hit;
  };
}
