// Gatekeeper for API routes.
//   1. Public demo lock (PUBLIC_DEMO=1 refuses every paid endpoint).
//   2. Fail-closed production config.
//   3. Identity: a Supabase session (multi-user mode) or the shared ACCESS_CODE (single-user mode).
//   4. CSRF header on cookie-authenticated writes.
//   5. Rate limit per client and daily quota per workspace: in Postgres (rate_limit_hit) when the
//      Supabase service role is configured, so limits hold across serverless instances; in memory otherwise.
import { timingSafeEqual, createHash } from "node:crypto";
import { demoOnly, securityProblems, num } from "./config.js";
import { send } from "./http.js";
import { sessionFrom, csrfOk } from "./session.js";
import { supabaseOn, serviceOn, db } from "./supabase.js";

const DEFAULT_QUOTAS = { research: 200, batch: 100, discover: 300, contacts: 200, enrich: 100, outreach: 500, playbook: 40, hubspot: 200, webhooks: 500, data: 5000, usage: 2000, evaluation: 500 };
const buckets = new Map();
const quotas = new Map();

const digest = (s) => createHash("sha256").update(String(s)).digest();
export function codeMatches(given, expected) {
  if (!expected) return true;
  return timingSafeEqual(digest(given || ""), digest(expected));
}

/** Client address. Forwarded headers are trusted only behind a known proxy. */
export function clientId(req) {
  const h = req.headers || {};
  const trust = process.env.TRUST_PROXY || (process.env.VERCEL ? "vercel" : "");
  if (trust === "vercel") return String(h["x-vercel-forwarded-for"] || h["x-real-ip"] || "").split(",")[0].trim() || "unknown";
  if (trust === "1" || trust === "true") return String(h["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  return (req.socket && req.socket.remoteAddress) || "local";
}

export function resetLimits() { buckets.clear(); quotas.clear(); }

export async function hit(key, windowSec, limit) {
  if (serviceOn()) {
    try {
      const r = await db(null, { service: true }).rpc("rate_limit_hit", { p_key: key, p_window_seconds: windowSec, p_limit: limit });
      const row = Array.isArray(r) ? r[0] : r;
      return { allowed: Boolean(row && row.allowed), retryAfter: row ? Math.max(1, Math.ceil((Date.parse(row.reset_at) - Date.now()) / 1000)) : windowSec, shared: true };
    } catch (_) { /* fall through to memory so a database hiccup doesn't take the API down */ }
  }
  const now = Date.now(), b = buckets.get(key);
  if (!b || now - b.start >= windowSec * 1000) { buckets.set(key, { start: now, n: 1 }); return { allowed: 1 <= limit, retryAfter: windowSec }; }
  b.n += 1;
  return { allowed: b.n <= limit, retryAfter: Math.max(1, Math.ceil((b.start + windowSec * 1000 - now) / 1000)) };
}

/**
 * @returns {Promise<false | {user, token, workspaceId, role, mode, client}>}
 * false means the response has already been sent.
 */
export async function guard(req, res, { endpoint, paid = true, requireUser = false }) {
  if (paid && demoOnly()) { send(res, 403, { error: "This is a public demo. Live research and paid APIs are turned off.", code: "demo_only" }); return false; }
  const problems = securityProblems();
  if (paid && problems.length) { send(res, 503, { error: `The server isn't safely configured yet: ${problems.join("; ")}.`, code: "server_misconfigured" }); return false; }

  const client = clientId(req);
  let ctx = { user: null, token: null, workspaceId: null, role: null, mode: "single", client };
  if (supabaseOn()) {
    const s = await sessionFrom(req, res).catch(() => null);
    if (s && s.forbidden) { send(res, 403, { error: "You're not a member of that workspace.", code: "forbidden" }); return false; }
    if (s) {
      if (!csrfOk(req)) { send(res, 403, { error: "Missing request header.", code: "csrf" }); return false; }
      ctx = Object.assign(ctx, s, { mode: "user" });
    } else if ((paid || requireUser) && !process.env.ACCESS_CODE) { send(res, 401, { error: "Sign in to continue.", code: "auth_required" }); return false; }
  }
  if (requireUser && ctx.mode !== "user") { send(res, 401, { error: "Sign in to continue.", code: "auth_required" }); return false; }
  if (ctx.mode === "single" && !codeMatches(req.headers && req.headers["x-access-code"], process.env.ACCESS_CODE)) { send(res, 401, { error: "Access code missing or wrong", code: "access" }); return false; }
  if (!paid && !requireUser) return ctx;

  const who = ctx.user ? `u:${ctx.user.id}` : `ip:${client}`;
  const rl = await hit(`rl:${endpoint}:${who}`, 60, num("RATE_LIMIT_PER_MINUTE", 30));
  if (!rl.allowed) { res.setHeader("retry-after", String(rl.retryAfter)); send(res, 429, { error: "Too many requests. Slow down a little.", code: "rate_limited", retryAfter: rl.retryAfter }); return false; }
  const day = new Date().toISOString().slice(0, 10);
  const limit = num(`QUOTA_${endpoint.toUpperCase()}_PER_DAY`, DEFAULT_QUOTAS[endpoint] ?? 200);
  const scope = ctx.workspaceId ? `ws:${ctx.workspaceId}` : "global";
  if (serviceOn()) {
    const q = await hit(`quota:${endpoint}:${scope}:${day}`, 86400, limit);
    if (!q.allowed) { send(res, 429, { error: `Today's limit for ${endpoint} (${limit}) is used up.`, code: "quota_exceeded" }); return false; }
  } else {
    const k = `${endpoint}:${scope}`, cur = quotas.get(k), used = cur && cur.day === day ? cur.used : 0;
    if (used >= limit) { send(res, 429, { error: `Today's limit for ${endpoint} (${limit}) is used up. It resets at midnight UTC.`, code: "quota_exceeded" }); return false; }
    quotas.set(k, { day, used: used + 1 });
  }
  return ctx;
}
