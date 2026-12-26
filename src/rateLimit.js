// Simple per-key sliding-window rate limiter (zero dependencies).
export function createRateLimiter({ maxRequests = 5, windowMs = 10_000, minIntervalMs = 0 } = {}) {
  const hits = new Map();

  function check(key) {
    const now = Date.now();
    const cutoff = now - windowMs;
    let timestamps = hits.get(key) ?? [];
    timestamps = timestamps.filter((t) => t > cutoff);

    if (minIntervalMs > 0 && timestamps.length > 0) {
      const sinceLast = now - timestamps[timestamps.length - 1];
      if (sinceLast < minIntervalMs) {
        hits.set(key, timestamps);
        return { allowed: false, retryAfterMs: minIntervalMs - sinceLast, reason: 'cooldown' };
      }
    }

    if (timestamps.length >= maxRequests) {
      const retryAfterMs = Math.max(0, windowMs - (now - timestamps[0]));
      hits.set(key, timestamps);
      return { allowed: false, retryAfterMs, reason: 'window' };
    }

    timestamps.push(now);
    hits.set(key, timestamps);
    return { allowed: true, retryAfterMs: 0, remaining: maxRequests - timestamps.length };
  }

  function clear() {
    hits.clear();
  }

  // Periodically prune stale keys so memory stays bounded
  function prune() {
    const cutoff = Date.now() - windowMs;
    for (const [k, list] of hits.entries()) {
      const kept = list.filter((t) => t > cutoff);
      if (kept.length === 0) hits.delete(k);
      else hits.set(k, kept);
    }
  }

  return { check, clear, prune };
}
