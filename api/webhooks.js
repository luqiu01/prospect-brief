// Webhooks.
// Inbound (from n8n or another automation tool), signed with HMAC:
//   POST /api/webhooks?inbound=1  headers: x-pb-signature, x-pb-event-id, x-pb-workspace (multi-user mode)
//   body: {type: "account.created" | "research.request" | "crm.sync.request" | "report.weekly", data}
// Management (signed-in users or single-user access code):
//   POST /api/webhooks {action: "list" | "create" | "delete" | "test" | "logs" | "retry", ...}
import { guard } from "../lib/guard.js";
import { send } from "../lib/http.js";
import { verify, rememberEvent, emit, saveEndpoint, endpoints, deliver, memLogs, EVENTS } from "../lib/webhooks.js";
import { db, serviceOn, supabaseOn } from "../lib/supabase.js";
import { decrypt } from "../lib/crypto.js";
import { runResearch } from "../lib/researchRun.js";
import { normalizeDomain } from "../lib/leads.js";
import { DEFAULT_PROFILE } from "../lib/prompt.js";
import { demoOnly } from "../lib/config.js";
import { cleanProfile } from "../lib/http.js";
import { hit } from "../lib/guard.js";
import { pipelineMetrics } from "../lib/metrics.js";
import { getSetting, addHistory, hubspotInput } from "../lib/integrations.js";
import { planSync, applyPlan, DEFAULT_MAPPING } from "../lib/providers/hubspot.js";

export const config = { maxDuration: 90 };

async function rawBody(req) {
  if (typeof req.body === "string") return req.body;
  if (req.body && typeof req.body === "object") return JSON.stringify(req.body);
  let raw = "";
  for await (const c of req) { raw += c; if (raw.length > 200000) throw Object.assign(new Error("too large"), { status: 413 }); }
  return raw;
}

async function inboundSecret(workspaceId) {
  if (workspaceId && serviceOn()) {
    const rows = await db(null, { service: true }).select("integration_settings", { workspace_id: `eq.${workspaceId}`, provider: "eq.n8n" });
    return rows[0] && rows[0].secret_ciphertext ? decrypt(rows[0].secret_ciphertext) : null;
  }
  return process.env.WEBHOOK_INBOUND_SECRET || null;
}

/** Save an automated research result on the workspace account (created if new), marked for human review. */
async function storeResearch(ws, d, out) {
  const svc = db(null, { service: true }), domain = normalizeDomain(d.website);
  const [row] = domain ? await svc.select("companies", { workspace_id: `eq.${ws}`, domain: `eq.${domain}`, select: "id,client_id,data", limit: "1" }) : [];
  const now = Date.now();
  const id = row ? row.client_id : "n8n" + now.toString(36);
  const data = Object.assign({ id, company: String(d.company).slice(0, 200), website: String(d.website || "").slice(0, 300), notes: String(d.notes || "").slice(0, 4000), stage: "New", leadSource: String(d.source || "n8n").slice(0, 40), created: now, done: {} }, row ? row.data : {});
  Object.assign(data, { brief: out.brief, researchedAt: now, researchState: null, reviewRequired: true, updated: now });
  if (data.stage === "New") data.stage = "Researched";
  const cols = { name: data.company, domain, stage: data.stage, lead_source: data.leadSource, icp_fit: out.scores.fit, intent: out.scores.intent, coverage: out.scores.coverage, recommendation: out.scores.recommendation, data, updated_at: new Date().toISOString() };
  if (row) await svc.update("companies", { id: `eq.${row.id}` }, cols);
  else await svc.insert("companies", [Object.assign({ workspace_id: ws, client_id: id }, cols)]);
  return id;
}

async function inbound(req, res) {
  if (demoOnly()) return send(res, 403, { error: "Webhooks are off in the public demo.", code: "demo_only" });
  const raw = await rawBody(req);
  const h = req.headers || {};
  const workspaceId = supabaseOn() ? String(h["x-pb-workspace"] || "") : null;
  if (supabaseOn() && !workspaceId) return send(res, 400, { error: "x-pb-workspace header required", code: "bad_request" });
  const secret = await inboundSecret(workspaceId).catch(() => null);
  const v = verify(secret, h["x-pb-signature"], raw);
  if (!v.ok) return send(res, 401, { error: `Signature check failed (${v.reason}).`, code: "bad_signature" });
  const eventId = String(h["x-pb-event-id"] || "");
  if (!/^[A-Za-z0-9_.:-]{8,100}$/.test(eventId)) return send(res, 400, { error: "x-pb-event-id header required", code: "bad_request" });
  let body;
  try { body = JSON.parse(raw); } catch (_) { return send(res, 400, { error: "Body must be JSON", code: "bad_request" }); }
  const type = String(body.type || "");
  if (!(await rememberEvent({ workspaceId }, eventId, type))) return send(res, 200, { status: "duplicate", eventId });
  const ctx = { mode: workspaceId ? "service" : "single", workspaceId, token: null };
  const d = body.data || {};
  if (type === "account.created") {
    if (!d.company) return send(res, 400, { error: "data.company required", code: "bad_request" });
    if (workspaceId) {
      const row = { workspace_id: workspaceId, client_id: "wh" + eventId.replace(/[^A-Za-z0-9]/g, "").slice(-20), name: String(d.company).slice(0, 200), domain: normalizeDomain(d.website), lead_source: String(d.source || "webhook").slice(0, 40), data: { id: "wh" + eventId.replace(/[^A-Za-z0-9]/g, "").slice(-20), company: String(d.company).slice(0, 200), website: String(d.website || "").slice(0, 300), notes: String(d.notes || "").slice(0, 4000), stage: "New", leadSource: String(d.source || "webhook").slice(0, 40), created: Date.now(), done: {} } };
      try { await db(null, { service: true }).insert("companies", [row]); } catch (e) { return send(res, e.code === "conflict" ? 409 : 502, { error: e.code === "conflict" ? "That domain is already an account in this workspace." : "Couldn't save the account.", code: e.code || "db_error" }); }
      return send(res, 200, { status: "accepted", eventId, created: true });
    }
    return send(res, 200, { status: "accepted", eventId, created: false, note: "Single-user mode has no server database, so the account wasn't stored. Use Supabase sign-in for automations that create accounts." });
  }
  if (type === "research.request") {
    if (!d.company) return send(res, 400, { error: "data.company required", code: "bad_request" });
    const day = new Date().toISOString().slice(0, 10);
    if (!(await hit(`quota:inbound_research:${workspaceId || "single"}:${day}`, 86400, Number(process.env.QUOTA_INBOUND_RESEARCH_PER_DAY) || 50))) return send(res, 429, { error: "Daily limit for automated research reached.", code: "quota_exceeded" });
    try {
      const out = await runResearch({ company: String(d.company).slice(0, 200), website: String(d.website || "").slice(0, 300), notes: String(d.notes || "").slice(0, 8000) }, Object.assign({}, DEFAULT_PROFILE, cleanProfile(d.playbook)), { ctx, researchType: "account", deadline: Date.now() + 80000 });
      let stored = null;
      if (workspaceId) stored = await storeResearch(workspaceId, d, out).catch(() => null);
      await emit(ctx, "research.completed", { company: d.company, companyId: stored, scores: out.scores, recommendation: out.scores.recommendation, reviewRequired: true }, { attempts: 1 }).catch(() => {});
      if (out.scores.recommendation === "prioritize") await emit(ctx, "lead.qualified", { company: d.company, companyId: stored, domain: normalizeDomain(d.website), scores: out.scores, reviewRequired: true }, { attempts: 1 }).catch(() => {});
      return send(res, 200, { status: "accepted", eventId, companyId: stored, stored: Boolean(stored), scores: out.scores, summary: out.brief.read, claims: out.brief.claims.length, warnings: out.warnings, reviewRequired: true });
    } catch (e) {
      await emit(ctx, "research.failed", { company: d.company, error: e.message }).catch(() => {});
      return send(res, e.status || 502, { error: e.message, code: e.code || "provider_error" });
    }
  }
  if (type === "crm.sync.request") {
    // Sent by the CRM workflow only after a person approved it in n8n. Plans and applies the same way as the
    // Integrations page (domain/email matching, duplicates skipped, fill-empty-only), and records who approved.
    if (!workspaceId) return send(res, 409, { error: "CRM sync from automations needs Supabase sign-in mode.", code: "needs_workspace" });
    const approvedBy = String(d.approvedBy || "").slice(0, 120);
    if (!d.dryRun && !approvedBy) return send(res, 400, { error: "data.approvedBy is required: a person must approve CRM writes.", code: "approval_required" });
    const hs = await getSetting(ctx, "hubspot");
    if (!hs.secret) return send(res, 400, { error: "Connect HubSpot for this workspace first.", code: "provider_unconfigured" });
    const svc = db(null, { service: true }), q = { workspace_id: `eq.${workspaceId}`, select: "client_id,name,domain,icp_fit,intent,coverage,recommendation,data", limit: "1" };
    if (d.companyId) q.client_id = `eq.${String(d.companyId).slice(0, 64)}`; else if (d.domain) q.domain = `eq.${normalizeDomain(d.domain)}`; else return send(res, 400, { error: "data.companyId or data.domain required", code: "bad_request" });
    const rows = await svc.select("companies", q);
    if (!rows.length) return send(res, 404, { error: "No such account in this workspace.", code: "not_found" });
    const o = { token: hs.secret, mapping: Object.assign({}, DEFAULT_MAPPING, hs.config.mapping || {}) };
    try {
      const plan = await planSync(hubspotInput(rows), o);
      if (d.dryRun) { await addHistory(ctx, { mode: "dry_run", status: "succeeded", summary: Object.assign({ via: "n8n" }, plan.summary), results: plan.items.map((i) => ({ key: i.key, kind: i.kind, action: i.action, reason: i.reason || null })) }); return send(res, 200, { status: "preview", eventId, plan }); }
      const out = await applyPlan(plan, o);
      const run = await addHistory(ctx, { mode: "write", status: out.status, summary: Object.assign({ via: "n8n", approvedBy }, out.summary), results: out.results });
      await emit(ctx, out.status === "failed" ? "crm.sync.failed" : "crm.sync.completed", { runId: run && run.id, status: out.status, summary: out.summary, company: rows[0].name, via: "n8n" }, { attempts: 1 }).catch(() => {});
      return send(res, 200, { status: out.status, eventId, runId: run && run.id, summary: out.summary, results: out.results, company: rows[0].name, companyHubspotId: (out.results.find((r) => r.kind === "company") || {}).hubspotId || null });
    } catch (e) {
      await addHistory(ctx, { mode: "write", status: "failed", summary: { via: "n8n", approvedBy, error: e.message } }).catch(() => {});
      await emit(ctx, "crm.sync.failed", { error: e.message, company: rows[0].name, via: "n8n" }, { attempts: 1 }).catch(() => {});
      return send(res, e.status || 502, { error: e.message, code: e.code || "provider_error" });
    }
  }
  if (type === "report.weekly") {
    if (!workspaceId) return send(res, 409, { error: "Weekly reports read workspace data, which needs Supabase sign-in mode. Single-user mode keeps accounts in the browser.", code: "needs_workspace" });
    const days = Math.min(90, Math.max(1, Number(d.days) || 7));
    const since = new Date(Date.now() - days * 864e5).toISOString();
    const svc = db(null, { service: true });
    const [companies, acts, hist, usage] = await Promise.all([
      svc.select("companies", { workspace_id: `eq.${workspaceId}`, select: "id,client_id,stage,lead_source,campaign,owner_id,icp_fit,intent,recommendation,created_at", limit: "10000" }),
      svc.select("activities", { workspace_id: `eq.${workspaceId}`, select: "company_id,type,channel,outcome,variant,occurred_at,data", limit: "20000" }),
      svc.select("stage_history", { workspace_id: `eq.${workspaceId}`, select: "company_id,to_stage,changed_at", limit: "20000" }),
      svc.select("usage_logs", { workspace_id: `eq.${workspaceId}`, created_at: `gte.${since}`, select: "provider,status,input_tokens,output_tokens,apollo_credits_est", limit: "20000" }),
    ]);
    const rows = companies.map((c) => ({ id: c.id, stage: c.stage, rec: c.recommendation, fit: c.icp_fit, leadSource: c.lead_source, campaign: c.campaign, owner: c.owner_id, stageHistory: hist.filter((h) => h.company_id === c.id).map((h) => ({ to: h.to_stage, at: Date.parse(h.changed_at) })), activities: acts.filter((a) => a.company_id === c.id).map((a) => ({ type: a.type, channel: a.channel, outcome: a.outcome, variant: a.variant, contactKey: (a.data || {}).contactKey || null, at: Date.parse(a.occurred_at) })) }));
    const all = pipelineMetrics(rows);
    const recent = pipelineMetrics(rows.map((r) => Object.assign({}, r, { activities: r.activities.filter((a) => a.at >= Date.parse(since)) })));
    return send(res, 200, { status: "ok", eventId, period: { days, since }, newAccounts: companies.filter((c) => c.created_at >= since).length,
      pipeline: { totalAccounts: all.totalAccounts, qualified: all.qualified, counts: all.counts, stageConversion: all.stageConversion },
      lastPeriod: { outreachVolume: recent.outreachVolume, accountsContacted: recent.accountsContacted, replyRate: recent.replyRate, meetingRate: recent.meetingRate },
      usage: { requests: usage.length, failed: usage.filter((u) => u.status !== "ok").length, inputTokens: usage.reduce((s, u) => s + (u.input_tokens || 0), 0), outputTokens: usage.reduce((s, u) => s + (u.output_tokens || 0), 0), apolloCreditsEst: usage.reduce((s, u) => s + (Number(u.apollo_credits_est) || 0), 0) },
      note: "Counts come from stored activities. Rates are null when there is nothing to divide by." });
  }
  return send(res, 400, { error: `Unsupported event type. Inbound types: account.created, research.request, crm.sync.request, report.weekly.`, code: "bad_request" });
}

export default async function handler(req, res) {
  const u = new URL(req.url || "/", "http://x");
  if (req.method === "POST" && u.searchParams.get("inbound") === "1") return inbound(req, res);
  if (req.method !== "POST") return send(res, 405, { error: "Use POST", code: "bad_request" });
  const b = typeof req.body === "object" && req.body ? req.body : JSON.parse((await rawBody(req)) || "{}");
  if (demoOnly()) return send(res, 403, { error: "Webhooks are off in the public demo.", code: "demo_only" });
  const ctx = await guard(req, res, { endpoint: "webhooks", paid: b.action === "test" || b.action === "retry" });
  if (!ctx) return;
  const user = ctx.mode === "user" && ctx.workspaceId;
  const admin = !user || ["owner", "admin"].includes(ctx.role);
  try {
    switch (b.action) {
      case "list": {
        const eps = user ? (await db(ctx.token).select("webhook_endpoints", { workspace_id: `eq.${ctx.workspaceId}`, select: "id,url,events,active,created_at" })) : (await endpoints(ctx)).map((e) => ({ id: null, url: e.url, events: e.events, active: true, source: "env" }));
        return send(res, 200, { endpoints: eps, events: EVENTS, inboundUrl: "/api/webhooks?inbound=1", inboundConfigured: user ? null : Boolean(process.env.WEBHOOK_INBOUND_SECRET) });
      }
      case "create":
        if (!user) return send(res, 400, { error: "In single-user mode, set N8N_WEBHOOK_URL and N8N_WEBHOOK_SECRET on the server.", code: "bad_request" });
        if (!admin) return send(res, 403, { error: "Only owners and admins can add webhooks.", code: "forbidden" });
        return send(res, 200, await saveEndpoint(ctx, { url: String(b.url || ""), events: b.events }));
      case "delete":
        if (!user || !admin) return send(res, 403, { error: "Not allowed.", code: "forbidden" });
        await db(ctx.token).remove("webhook_endpoints", { workspace_id: `eq.${ctx.workspaceId}`, id: `eq.${String(b.id).replace(/[^a-f0-9-]/g, "")}` });
        return send(res, 200, { deleted: true });
      case "test": return send(res, 200, { results: await emit(ctx, "ping", { message: "Test event from Prospect Brief" }) });
      case "logs": return send(res, 200, { logs: user ? await db(ctx.token).select("webhook_logs", { workspace_id: `eq.${ctx.workspaceId}`, order: "created_at.desc", limit: "100", select: "id,direction,event_id,event_type,status,attempts,response_status,error,created_at,delivered_at,endpoint_id" }) : memLogs().map((l) => Object.assign({}, l, { payload: undefined })) });
      case "retry": {
        const logs = user ? await db(ctx.token).select("webhook_logs", { workspace_id: `eq.${ctx.workspaceId}`, id: `eq.${String(b.id).replace(/[^a-f0-9-]/g, "")}` }) : memLogs().filter((l) => l.id === b.id);
        const l = logs[0];
        if (!l || l.direction !== "out" || !l.payload) return send(res, 404, { error: "Nothing to retry.", code: "not_found" });
        const ep = (await endpoints(ctx)).find((e) => (e.id || null) === (l.endpoint_id || null));
        if (!ep) return send(res, 404, { error: "That endpoint no longer exists.", code: "not_found" });
        const r = await deliver(ep, l.payload);
        if (user) await db(ctx.token).update("webhook_logs", { id: `eq.${l.id}` }, { status: r.status, attempts: (l.attempts || 0) + r.attempts, response_status: r.responseStatus || null, error: r.error || null, delivered_at: r.status === "delivered" ? new Date().toISOString() : null });
        else Object.assign(l, { status: r.status, attempts: (l.attempts || 0) + r.attempts, error: r.error || null });
        return send(res, 200, r);
      }
      default: return send(res, 400, { error: "Unknown action", code: "bad_request" });
    }
  } catch (e) {
    return send(res, e.status || (e.code === "bad_request" ? 400 : 500), { error: e.message || "Webhook request failed.", code: e.code || "server" });
  }
}
