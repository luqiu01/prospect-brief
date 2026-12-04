// Claude Messages API client: timeouts, bounded retries, size-capped responses, a fixed
// system prompt that treats third-party text as data, and structured citation capture.
import { ProviderError, retryAfterSeconds } from "./providers/errors.js";
import { withRetry, boundedJson } from "./retry.js";
import { SYSTEM_GUARD } from "./untrusted.js";
import { keys } from "./config.js";

const BASE = () => (process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com").replace(/\/$/, "");
export const MODEL = () => process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";
export const SEARCH_ON = () => process.env.WEB_SEARCH !== "off";
const SEARCH_TOOL = () => process.env.WEB_SEARCH_TOOL || "web_search_20250305";

async function once(body, fetchImpl, timeoutMs) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  let r;
  try {
    r = await fetchImpl(`${BASE()}/v1/messages`, {
      method: "POST", signal: ctl.signal,
      headers: { "content-type": "application/json", "x-api-key": keys.anthropic(), "anthropic-version": "2023-06-01" },
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw Object.assign(new ProviderError(504, "timeout", e && e.name === "AbortError" ? "Claude took too long to answer." : "Couldn't reach the Claude API."), { retryable: true });
  } finally { clearTimeout(t); }
  const j = await boundedJson(r).catch(() => ({}));
  if (!r.ok) {
    const msg = (j.error && j.error.message) || `Claude API error ${r.status}`;
    if (r.status === 429) throw Object.assign(new ProviderError(429, "rate_limited", "Claude's rate limit was hit. " + msg, retryAfterSeconds(r.headers)), { retryable: true });
    if (r.status === 401 || r.status === 403) throw new ProviderError(502, "provider_auth", "The Claude API key was refused.");
    if (r.status >= 500) throw Object.assign(new ProviderError(502, "provider_error", msg), { retryable: true });
    throw new ProviderError(502, "provider_error", msg);
  }
  return j;
}

/**
 * Ask Claude. Returns {text, lastText, sources, resultUrls, citations}.
 * citations: [{url, title, excerpt}] from web search citations (cited_text), used as evidence.
 */
export async function ask(prompt, { search = false, maxTokens = 4000, maxUses = 3, fetchImpl = fetch, timeoutMs = 90000, retries = 2, system = SYSTEM_GUARD, deadline = null, track = null } = {}) {
  if (!keys.anthropic()) throw new ProviderError(500, "provider_unconfigured", "ANTHROPIC_API_KEY is not set on the server");
  const body = { model: MODEL(), max_tokens: maxTokens, system, messages: [{ role: "user", content: prompt }] };
  if (search) body.tools = [{ type: SEARCH_TOOL(), name: "web_search", max_uses: maxUses }];
  const started = Date.now();
  let retried = 0, j;
  // Overall budget: the call (and any retries) must finish before the deadline.
  const budget = deadline ? Math.max(5000, Math.min(timeoutMs, deadline - Date.now())) : timeoutMs;
  try {
    j = await withRetry(() => once(body, fetchImpl, deadline ? Math.max(3000, Math.min(budget, deadline - Date.now())) : budget), { retries, deadline, onRetry: (n) => (retried = n) });
  } catch (e) {
    if (track) await track({ provider: "anthropic", model: body.model, status: "error", latency_ms: Date.now() - started, retries: e.retries ?? retried, error_category: e.code || "unknown" }).catch(() => {});
    throw e;
  }
  const u = j.usage || {};
  const usage = { provider: "anthropic", model: j.model || body.model, status: "ok", latency_ms: Date.now() - started, retries: retried, input_tokens: u.input_tokens ?? null, output_tokens: u.output_tokens ?? null, cache_read_tokens: u.cache_read_input_tokens ?? null, cache_write_tokens: u.cache_creation_input_tokens ?? null, web_searches: (u.server_tool_use && u.server_tool_use.web_search_requests) ?? null };
  if (track) await track(usage).catch(() => {});
  const blocks = Array.isArray(j.content) ? j.content : [];
  const texts = blocks.filter((b) => b.type === "text").map((b) => b.text);
  const sources = [], seen = new Set(), resultUrls = new Set(), citations = [];
  const add = (url, title, age) => { if (url && /^https:\/\//.test(url) && !seen.has(url)) { seen.add(url); sources.push({ url, title: title || url, pageAge: age || null }); } };
  for (const b of blocks) {
    if (b.type === "web_search_tool_result" && Array.isArray(b.content)) for (const c of b.content) { add(c.url, c.title, c.page_age); if (c.url) resultUrls.add(c.url); }
    if (b.type === "text" && Array.isArray(b.citations)) for (const c of b.citations) {
      if (c.url) { resultUrls.add(c.url); add(c.url, c.title); }
      if (c.url && c.cited_text) citations.push({ url: c.url, title: c.title || c.url, excerpt: String(c.cited_text).slice(0, 600) });
    }
  }
  return { text: texts.join("\n"), lastText: texts[texts.length - 1] || "", sources: sources.slice(0, 12), resultUrls: [...resultUrls], citations, stop: j.stop_reason, usage };
}

/** Check that the configured model exists for this key (GET /v1/models/{id}). Cached for 10 minutes. */
const modelCheck = { at: 0, result: null };
export async function checkModel({ fetchImpl = fetch } = {}) {
  if (!keys.anthropic()) return { ok: false, reason: "no_key" };
  if (modelCheck.result && Date.now() - modelCheck.at < 600000) return modelCheck.result;
  let result;
  try {
    const r = await fetchImpl(`${BASE()}/v1/models/${encodeURIComponent(MODEL())}`, { headers: { "x-api-key": keys.anthropic(), "anthropic-version": "2023-06-01" } });
    result = r.ok ? { ok: true, model: MODEL() } : { ok: false, model: MODEL(), reason: r.status === 404 ? "model_not_found" : r.status === 401 ? "bad_key" : `http_${r.status}` };
  } catch (_) { result = { ok: false, model: MODEL(), reason: "unreachable" }; }
  modelCheck.at = Date.now(); modelCheck.result = result;
  return result;
}
