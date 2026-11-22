/**
 * Keeps one noisy error from flooding the alert channel (brief feature 11: "an
 * alert when the server errors, without flooding anyone").
 *
 * Two limits per time window: a given error (by key) may be sent perKeyMax
 * times, and the whole process may send globalMax events. Sentry then groups the
 * ones that do get through into a single issue and alerts once per issue, so a
 * crashing route that fails 10,000 times produces ONE alert, and a storm of
 * different errors is capped at globalMax events a minute.
 */
export interface Throttle {
  allow(key: string, now?: number): boolean;
}

export function createThrottle(opts: { windowMs: number; perKeyMax: number; globalMax: number; maxKeys?: number }): Throttle {
  const maxKeys = opts.maxKeys ?? 500;
  const perKey = new Map<string, { start: number; count: number }>();
  let globalWindow = { start: 0, count: 0 };

  return {
    allow(key, now = Date.now()) {
      if (now - globalWindow.start >= opts.windowMs) globalWindow = { start: now, count: 0 };

      let entry = perKey.get(key);
      if (!entry || now - entry.start >= opts.windowMs) {
        entry = { start: now, count: 0 };
        perKey.set(key, entry);
      }

      if (entry.count >= opts.perKeyMax) return false;
      if (globalWindow.count >= opts.globalMax) return false;

      entry.count += 1;
      globalWindow.count += 1;

      // Bound memory: drop expired keys, and if still too many, the oldest.
      if (perKey.size > maxKeys) {
        for (const [k, v] of perKey) if (now - v.start >= opts.windowMs) perKey.delete(k);
        while (perKey.size > maxKeys) {
          const oldest = perKey.keys().next().value;
          if (oldest === undefined) break;
          perKey.delete(oldest);
        }
      }
      return true;
    }
  };
}
