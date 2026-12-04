// Per-workspace integration settings. Secrets are encrypted (AES-256-GCM) before they reach the
// database and decrypted only on the server. In single-user mode, env vars are used instead.
import { db } from "./supabase.js";
import { encrypt, decrypt, hmac, safeEqualHex } from "./crypto.js";
import { randomBytes } from "node:crypto";

const mem = { history: [], settings: {} };
const serverSecret = () => process.env.SESSION_SECRET || process.env.ACCESS_CODE || (mem.secret ||= randomBytes(32).toString("hex"));

const dbFor = (ctx) => (ctx.mode === "service" ? db(null, { service: true }) : db(ctx.token));

/** HubSpot sync input for stored accounts (server side; mirrors the page's version). Demo/sample rows never included. */
export function hubspotInput(rows) {
  const companies = [], contacts = [];
  for (const r of rows) {
    const a = r.data || {};
    if (a.sample || a.demo || !(r.domain || a.website)) continue;
    companies.push({ key: r.client_id, name: r.name || a.company, domain: r.domain || a.website, website: a.website, summary: (a.brief && a.brief.read) || "", icpFit: r.icp_fit, intent: r.intent, coverage: r.coverage, recommendation: r.recommendation });
    for (const c of (a.contacts || []).filter((c) => !c.demo && c.email).slice(0, 50)) contacts.push({ key: c.key, companyKey: r.client_id, email: c.email, firstName: c.firstName || String(c.name || "").split(" ")[0], lastName: c.lastName || String(c.name || "").split(" ").slice(1).join(" "), title: c.title, company: r.name || a.company, committeeRole: c.roleBasis === "confirmed" ? c.committeeRole : "", providerId: c.id || "" });
  }
  return { companies, contacts };
}

export async function getSetting(ctx, provider) {
  if (ctx.workspaceId && (ctx.mode === "user" || ctx.mode === "service")) {
    const rows = await dbFor(ctx).select("integration_settings", { workspace_id: `eq.${ctx.workspaceId}`, provider: `eq.${provider}` });
    const r = rows[0];
    return r ? { config: r.config || {}, secret: r.secret_ciphertext ? decrypt(r.secret_ciphertext) : null, status: r.status, lastTestedAt: r.last_tested_at, lastError: r.last_error, source: "workspace" } : { config: {}, secret: null, status: "not_connected", source: "workspace" };
  }
  const s = mem.settings[provider] || {};
  return { config: s.config || {}, secret: provider === "hubspot" ? process.env.HUBSPOT_TOKEN || null : s.secret || null, status: s.status || "not_connected", lastTestedAt: s.lastTestedAt || null, lastError: s.lastError || null, source: "env" };
}

export async function saveSetting(ctx, provider, { config, secret, status, lastError, tested }) {
  const patch = {};
  if (config !== undefined) patch.config = config;
  if (secret !== undefined) patch.secret_ciphertext = secret ? encrypt(secret) : null;
  if (status !== undefined) patch.status = status;
  if (lastError !== undefined) patch.last_error = lastError;
  if (tested) patch.last_tested_at = new Date().toISOString();
  if (ctx.workspaceId && (ctx.mode === "user" || ctx.mode === "service")) {
    await dbFor(ctx).insert("integration_settings", [Object.assign({ workspace_id: ctx.workspaceId, provider, updated_at: new Date().toISOString() }, patch)], { upsert: true, onConflict: "workspace_id,provider" });
    return;
  }
  const s = (mem.settings[provider] ||= {});
  if (config !== undefined) s.config = config;
  if (secret !== undefined) s.secret = secret;
  if (status !== undefined) s.status = status;
  if (lastError !== undefined) s.lastError = lastError;
  if (tested) s.lastTestedAt = new Date().toISOString();
}

export async function addHistory(ctx, run) {
  if (ctx.workspaceId && (ctx.mode === "user" || ctx.mode === "service")) {
    const [row] = await dbFor(ctx).insert("crm_sync_runs", [{ workspace_id: ctx.workspaceId, provider: "hubspot", mode: run.mode, status: run.status, summary: run.summary || {}, results: run.results || [], approved_by: run.mode === "write" && ctx.user ? ctx.user.id : null, finished_at: new Date().toISOString() }]);
    return row;
  }
  const row = Object.assign({ id: "run_" + Date.now().toString(36), started_at: new Date().toISOString(), finished_at: new Date().toISOString() }, run);
  mem.history.unshift(row); mem.history.length = Math.min(mem.history.length, 100);
  return row;
}
export async function listHistory(ctx) {
  if (ctx.workspaceId && (ctx.mode === "user" || ctx.mode === "service")) return dbFor(ctx).select("crm_sync_runs", { workspace_id: `eq.${ctx.workspaceId}`, order: "started_at.desc", limit: "50" });
  return mem.history;
}

/** A dry-run plan is signed so the server can confirm the approved plan is the one that was previewed. */
export function signPlan(plan, ctx) {
  const exp = Date.now() + 30 * 60 * 1000;
  const scope = (ctx.workspaceId || "single") + ":" + ((ctx.user && ctx.user.id) || "");
  return { exp, sig: hmac(serverSecret(), `${exp}.${scope}.${JSON.stringify(plan.items)}`) };
}
export function verifyPlan(plan, token, ctx) {
  if (!token || !token.sig || !(Number(token.exp) > Date.now())) return false;
  const scope = (ctx.workspaceId || "single") + ":" + ((ctx.user && ctx.user.id) || "");
  return safeEqualHex(token.sig, hmac(serverSecret(), `${token.exp}.${scope}.${JSON.stringify(plan.items)}`));
}
export const _mem = mem;
