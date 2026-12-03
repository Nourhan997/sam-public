import { RATE_PER_DAY, RATE_PER_MINUTE } from "../sam/config.ts";

// In-memory rate limit (good enough for one local server; resets on restart).
// Each key ("s:<session>" or "ip:<address>") keeps the times of its recent messages.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const hits = new Map<string, number[]>();

export type RateResult = { ok: true } | { ok: false; retryAfterSec: number };

/** Checks ALL keys first; only if every key is under its limits is the message counted for each key. */
export function takeRate(keys: string[], now = Date.now()): RateResult {
  let wait = 0;
  for (const key of keys) {
    const list = (hits.get(key) ?? []).filter((t) => now - t < DAY);
    hits.set(key, list);
    const lastMinute = list.filter((t) => now - t < MINUTE);
    if (lastMinute.length >= RATE_PER_MINUTE) wait = Math.max(wait, lastMinute[0] + MINUTE - now);
    if (list.length >= RATE_PER_DAY) wait = Math.max(wait, list[0] + DAY - now);
  }
  if (wait > 0) return { ok: false, retryAfterSec: Math.ceil(wait / 1000) };
  for (const key of keys) hits.get(key)!.push(now);
  if (hits.size > 10_000) sweep(now);
  return { ok: true };
}

function sweep(now: number) {
  for (const [key, list] of hits) if (!list.some((t) => now - t < DAY)) hits.delete(key);
}

/** For tests only. */
export function resetRateLimits() {
  hits.clear();
}
