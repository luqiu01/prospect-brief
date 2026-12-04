// Bounded retries with exponential backoff and jitter.
// Retries only errors marked retryable (timeouts, 5xx, 529, short 429s). Never loops forever.
export async function withRetry(fn, { retries = 2, baseMs = 500, maxMs = 6000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), random = Math.random, deadline = null, onRetry } = {}) {
  let attempt = 0;
  for (;;) {
    try {
      return await fn(attempt);
    } catch (e) {
      if (e && typeof e === "object") e.retries = attempt;
      if (!e || !e.retryable || attempt >= retries) throw e;
      let wait = Math.min(maxMs, baseMs * 2 ** attempt) * (0.5 + random() / 2);
      if (e.retryAfter) {
        const ra = e.retryAfter * 1000;
        if (ra > maxMs) throw e; // the provider wants a long pause: surface it to the user
        wait = Math.max(wait, ra);
      }
      // Request budget: never start a retry that would run past the caller's deadline.
      if (deadline && Date.now() + wait + 1000 > deadline) throw e;
      attempt++;
      if (onRetry) onRetry(attempt);
      await sleep(wait);
    }
  }
}

/** Read a fetch Response body as JSON with a size cap. */
export async function boundedJson(res, maxBytes = 5_000_000) {
  if (!res.body || typeof res.body.getReader !== "function") return res.json().catch(() => ({}));
  const reader = res.body.getReader();
  const chunks = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) { try { await reader.cancel(); } catch (_) {} const err = new Error("Response too large"); err.code = "too_large"; throw err; }
    chunks.push(value);
  }
  try { return JSON.parse(Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8")); } catch (_) { return {}; }
}
