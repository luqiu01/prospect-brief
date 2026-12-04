// Signed webhooks (outbound to n8n or any HTTPS endpoint, and inbound from n8n).
// Header format: x-pb-signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
// Every event has a unique id (x-pb-event-id). Receivers must reject old timestamps and repeated ids.
import { randomUUID, randomBytes } from "node:crypto";
import { hmac, safeEqualHex, encrypt, decrypt } from "./crypto.js";
import { db, serviceOn } from "./supabase.js";
import { safeFetch } from "./net.js";
import { netOpts } from "./fetchSite.js";
import { isProd } from "./config.js";

export const EVENTS = ["account.created", "contact.added", "research.completed", "research.failed", "lead.qualified", "stage.changed", "crm.sync.completed", "crm.sync.failed"];
export const TOLERANCE_SEC = 300;
const mem = { logs: [], seen: new Map() };

export function sign(secret, rawBody, ts = Math.floor(Date.now() / 1000)) {
  return `t=${ts},v1=${hmac(secret, `${ts}.${rawBody}`)}`;
}

export function verify(secret, header, rawBody, now = Date.now()) {
  if (!secret) return { ok: false, reason: "no_secret" };
  const parts = Object.fromEntries(String(header || "").split(",").map((p) => p.trim().split("=")).filter((x) => x.length === 2));
  const ts = Number(parts.t);
  if (!ts || !parts.v1) return { ok: false, reason: "malformed" };
  if (Math.abs(now / 1000 - ts) > TOLERANCE_SEC) return { ok: false, reason: "stale" };
  return safeEqualHex(parts.v1, hmac(secret, `${ts}.${rawBody}`)) ? { ok: true, ts } : { ok: false, reason: "bad_signature" };
}

/** Remember an inbound event id once. Returns false if it was seen before (replay). */
export async function rememberEvent(scope, eventId, type) {
  if (scope.workspaceId && serviceOn()) {
    try {
      await db(null, { service: true }).insert("webhook_logs", [{ workspace_id: scope.workspaceId, direction: "in", event_id: eventId, event_type: type, status: "accepted" }]);
      return true;
    } catch (e) { if (e.code === "conflict") return false; throw e; }
  }
  const now = Date.now();
  for (const [k, t] of mem.seen) if (now - t > TOLERANCE_SEC * 2000) mem.seen.delete(k);
  const k = `${scope.workspaceId || "single"}:${eventId}`;
  if (mem.seen.has(k)) return false;
  mem.seen.set(k, now);
  return true;
}

export function newSecret() { return "whsec_" + randomBytes(24).toString("hex"); }

export function validateDestination(url) {
  let u;
  try { u = new URL(url); } catch (_) { return "Not a valid URL"; }
  if (u.protocol !== "https:" && !(process.env.NODE_ENV === "test" && u.protocol === "http:")) return "Webhook URLs must use https";
  if (u.username || u.password) return "Don't put credentials in the URL";
  const h = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const local = h === "localhost" || h.endsWith(".localhost") || h.endsWith(".internal") || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(h) || h === "::1" || /^f[cd]/.test(h) || /^fe80:/.test(h);
  if (local && !(process.env.NODE_ENV === "test" && process.env.TEST_ALLOW_PRIVATE_NET)) return "Webhook URLs must point to a public host";
  return null; // DNS is checked again at delivery time by safeFetch (blocks private addresses and rebinding)
}

/** Endpoints for a context: workspace rows (user mode) or env (single-user mode). */
export async function endpoints(ctx) {
  if (ctx && ctx.mode === "user" && ctx.workspaceId) {
    const rows = await db(ctx.token).select("webhook_endpoints", { workspace_id: `eq.${ctx.workspaceId}`, active: "eq.true" });
    return rows.map((r) => ({ id: r.id, url: r.url, events: r.events || [], secret: decrypt(r.secret_ciphertext) }));
  }
  if (process.env.N8N_WEBHOOK_URL && process.env.N8N_WEBHOOK_SECRET) {
    const ev = (process.env.WEBHOOK_EVENTS || EVENTS.join(",")).split(",").map((s) => s.trim()).filter(Boolean);
    return [{ id: null, url: process.env.N8N_WEBHOOK_URL, events: ev, secret: process.env.N8N_WEBHOOK_SECRET }];
  }
  return [];
}

async function log(ctx, row) {
  if (ctx && ctx.mode === "user" && ctx.workspaceId) {
    try { return (await db(ctx.token).insert("webhook_logs", [Object.assign({ workspace_id: ctx.workspaceId }, row)], { upsert: true, onConflict: "direction,event_id,endpoint_id" }))[0]; } catch (_) { return null; }
  }
  const r = Object.assign({ id: "log_" + randomUUID().slice(0, 8), created_at: new Date().toISOString() }, row);
  mem.logs.unshift(r); mem.logs.length = Math.min(mem.logs.length, 300);
  return r;
}
export const memLogs = () => mem.logs;

/** Deliver one event to one endpoint with bounded retries. Never throws. */
export async function deliver(ep, event, { attempts = 3, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), fetchImpl } = {}) {
  const raw = JSON.stringify(event);
  const bad = validateDestination(ep.url);
  if (bad) return { status: "failed", attempts: 0, error: bad };
  let last = { status: "failed", attempts: 0, error: "Not attempted" };
  for (let i = 0; i < attempts; i++) {
    try {
      const headers = { "content-type": "application/json", "x-pb-event-id": event.id, "x-pb-event-type": event.type, "x-pb-signature": sign(ep.secret, raw) };
      const r = fetchImpl ? await fetchImpl(ep.url, { method: "POST", headers, body: raw }) : await safeFetch(ep.url, netOpts({ method: "POST", headers, body: raw, timeoutMs: 8000, maxBytes: 20000 }));
      if (r.status >= 200 && r.status < 300) return { status: "delivered", attempts: i + 1, responseStatus: r.status };
      last = { status: "failed", attempts: i + 1, responseStatus: r.status, error: `Endpoint answered ${r.status}` };
      if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429) break; // don't retry client errors
    } catch (e) { last = { status: "failed", attempts: i + 1, error: e.message || "Network error" }; if (e.code && /^(blocked|bad_)/.test(e.code)) break; }
    if (i < attempts - 1) await sleep(500 * 4 ** i);
  }
  return last;
}

/** Emit an event to every subscribed endpoint. Returns delivery results. Never blocks the app on failure. */
export async function emit(ctx, type, data, opts = {}) {
  if (!EVENTS.includes(type) && type !== "ping") return [];
  let eps;
  try { eps = await endpoints(ctx); } catch (_) { return []; }
  const event = { id: "evt_" + randomUUID(), type, created: new Date().toISOString(), workspace: (ctx && ctx.workspaceId) || null, data };
  const out = [];
  for (const ep of eps.filter((e) => type === "ping" || e.events.includes(type))) {
    const r = await deliver(ep, event, opts);
    await log(ctx, { endpoint_id: ep.id, direction: "out", event_id: event.id, event_type: type, status: r.status, attempts: r.attempts, response_status: r.responseStatus || null, error: r.error || null, payload: event, delivered_at: r.status === "delivered" ? new Date().toISOString() : null });
    out.push(Object.assign({ url: ep.url.replace(/(\?.*)$/, "?…") }, r));
  }
  return out;
}

export async function saveEndpoint(ctx, { url, events }) {
  const bad = validateDestination(url);
  if (bad) throw Object.assign(new Error(bad), { code: "bad_request" });
  const secret = newSecret();
  const ev = (events || []).filter((e) => EVENTS.includes(e));
  const [row] = await db(ctx.token).insert("webhook_endpoints", [{ workspace_id: ctx.workspaceId, url, events: ev, secret_ciphertext: encrypt(secret) }]);
  return { id: row.id, url, events: ev, secret }; // the secret is shown once
}

export { isProd };
