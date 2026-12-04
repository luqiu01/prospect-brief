// Workspace data API (signed-in users only). RLS in Postgres is the main guard; every query also
// filters by the caller's workspace.
// GET  /api/data?entity=companies|playbooks|usage|evaluations|sync_runs|webhook_logs|activities|stage_history
// POST /api/data {action:"upsert"|"delete"|"import", entity, records|ids, confirm}
import { db } from "../lib/supabase.js";
import { guard } from "../lib/guard.js";
import { send, readJson } from "../lib/http.js";
import { normalizeDomain } from "../lib/leads.js";
import { ProviderError } from "../lib/providers/errors.js";
import { emit } from "../lib/webhooks.js";

export const config = { maxDuration: 30 };
const READ = {
  companies: { table: "companies", order: "updated_at.desc", map: (r) => Object.assign({}, r.data, { _dbId: r.id }) },
  playbooks: { table: "playbooks", order: "created_at.asc", map: (r) => r.data },
  usage: { table: "usage_logs", order: "created_at.desc", limit: 5000 },
  evaluations: { table: "evaluation_records", order: "created_at.desc", limit: 5000 },
  sync_runs: { table: "crm_sync_runs", order: "started_at.desc", limit: 200 },
  webhook_logs: { table: "webhook_logs", order: "created_at.desc", limit: 500, select: "id,direction,event_id,event_type,status,attempts,response_status,error,created_at,delivered_at" },
  activities: { table: "activities", order: "occurred_at.desc", limit: 5000 },
  stage_history: { table: "stage_history", order: "changed_at.asc", limit: 10000 },
  prices: { table: "model_prices", order: "effective_from.desc" },
};
const clip = (s, n) => (s == null ? null : String(s).slice(0, n));
const int = (v) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Math.max(0, Math.min(100, Math.round(Number(v)))) : null);
const iso = (t) => (t ? new Date(t).toISOString() : null);
const isDemo = (a) => Boolean(a && (a.sample || a.demo));

const STATUSES = ["verified", "provider", "user", "inference", "conflicting", "unknown"];
/** Relational copy of one research result: run, evidence per claim quote, scorecard, sequence. Once per research time. */
async function saveResearch(d, ws, companyId, a, sc) {
  const at = iso(a.researchedAt);
  const runs = await d.select("research_runs", { workspace_id: `eq.${ws}`, company_id: `eq.${companyId}`, select: "finished_at" });
  if (runs.some((r) => Date.parse(r.finished_at) === Date.parse(at))) return;
  const b = a.brief;
  const [run] = await d.insert("research_runs", [{ workspace_id: ws, company_id: companyId, playbook_client_id: clip(a.playbookId, 64), playbook_version: Number.isInteger(b.pbVersion) ? b.pbVersion : null, research_type: "account", status: "succeeded", model: clip(b.model, 120), result: { read: clip(b.read, 2000), claims: (b.claims || []).length, sources: (b.sources || []).length }, started_at: at, finished_at: at }]);
  const ev = [];
  for (const c of (b.claims || []).slice(0, 200)) {
    const list = (c.evidence || []).length ? c.evidence : [{}];
    for (const e of list.slice(0, 5)) ev.push({ workspace_id: ws, research_run_id: run.id, claim_id: clip(c.id, 20) || "?", status: STATUSES.includes(c.status) ? c.status : "unknown", claim: clip(c.text, 2000) || "", source_id: clip(e.source, 20), source_url: clip(e.url, 500), source_title: clip(e.title, 300), quote: clip(e.quote, 1000), matched: typeof e.matched === "boolean" ? e.matched : null, retrieved_at: iso(e.retrievedAt), published_at: clip(e.publishedAt, 40) });
  }
  if (ev.length) await d.insert("evidence", ev);
  await d.insert("scorecards", [{ workspace_id: ws, company_id: companyId, research_run_id: run.id, icp_fit: int(sc.fit), intent: int(sc.intent), coverage: int(sc.coverage), recommendation: clip(sc.rec, 40), criteria: (b.assessments || []).map((x) => ({ criterion: x.criterion, assessment: x.assessment, evidenceType: x.evidenceType, claim_ids: x.claim_ids })) }]);
  const steps = (b.sequence || []).map((x, i) => ({ day: x.day, channel: x.channel, subject: x.subject, done: Boolean((a.done || {})[i]) }));
  const [seq] = await d.select("sequences", { workspace_id: `eq.${ws}`, company_id: `eq.${companyId}`, select: "id" });
  const status = a.seqStart ? (steps.every((x) => x.done) ? "finished" : "active") : "draft";
  if (seq) await d.update("sequences", { id: `eq.${seq.id}` }, { steps, status, campaign: clip(a.campaign, 120), updated_at: new Date().toISOString() });
  else await d.insert("sequences", [{ workspace_id: ws, company_id: companyId, name: "Account sequence", campaign: clip(a.campaign, 120), steps, status }]);
}

async function upsertCompanies(d, ws, list, ctx) {
  const results = [];
  for (const a of list) {
    if (!a || !a.id || !a.company) { results.push({ id: a && a.id, status: "skipped", error: "Missing id or company" }); continue; }
    if (isDemo(a)) { results.push({ id: a.id, status: "skipped", error: "Demo and sample records stay out of your workspace" }); continue; }
    const sc = a._scores || {};
    const row = { workspace_id: ws, client_id: clip(a.id, 64), name: clip(a.company, 200), domain: normalizeDomain(a.website), stage: clip(a.stage || "New", 40), lead_source: clip(a.leadSource || (a.discovery && a.discovery.provider) || (a.light ? "import" : "manual"), 40), campaign: clip(a.campaign, 120), playbook_client_id: clip(a.playbookId, 64), icp_fit: int(sc.fit), intent: int(sc.intent), coverage: int(sc.coverage), recommendation: clip(sc.rec, 40), researched_at: iso(a.researchedAt), data: Object.assign({}, a, { _scores: undefined, _dbId: undefined }) };
    try {
      const [prev] = await d.select("companies", { workspace_id: `eq.${ws}`, client_id: `eq.${row.client_id}`, select: "id,stage,recommendation" });
      const prevKeys = prev ? new Set((await d.select("contacts", { company_id: `eq.${prev.id}`, select: "client_key" })).map((x) => x.client_key)) : new Set();
      const [saved] = await d.insert("companies", [row], { upsert: true, onConflict: "workspace_id,client_id" });
      const ev = { companyId: a.id, company: a.company, domain: row.domain };
      if (!prev) await emit(ctx, "account.created", ev).catch(() => {});
      else if (prev.stage !== row.stage) await emit(ctx, "stage.changed", Object.assign({ from: prev.stage, to: row.stage }, ev)).catch(() => {});
      if (row.recommendation === "prioritize" && (!prev || prev.recommendation !== "prioritize")) await emit(ctx, "lead.qualified", Object.assign({ icpFit: row.icp_fit, intent: row.intent, coverage: row.coverage }, ev)).catch(() => {});
      for (const c of (a.contacts || []).filter((c) => c.key && !prevKeys.has(c.key)).slice(0, 20)) await emit(ctx, "contact.added", Object.assign({ name: c.name, title: c.title, committeeRole: c.committeeRole }, ev)).catch(() => {});
      // Relational copies for reporting and CRM sync. The JSON copy remains the UI's source.
      for (const c of (a.contacts || []).slice(0, 200)) {
        await d.insert("contacts", [{ workspace_id: ws, company_id: saved.id, client_key: clip(c.key, 200), name: clip(c.name, 160), title: clip(c.title, 160), email: c.email ? clip(String(c.email).toLowerCase(), 200) : null, linkedin_url: clip(c.linkedin, 300), provider: c.apolloId ? "apollo" : clip(c.source, 40), provider_id: clip(c.apolloId, 80), committee_role: clip(c.committeeRole, 40), role_basis: c.roleBasis === "confirmed" ? "confirmed" : "hypothesis", data: c }], { upsert: true, onConflict: "workspace_id,client_key" }).catch(() => {});
      }
      const acts = ((a.outreach && a.outreach.history) || []).map((h) => ({ client_id: clip(h.id || `${a.id}:${h.at}`, 120), type: clip(h.type || "Email sent", 40), channel: clip(h.channel, 20), campaign: clip(a.campaign, 120), variant: clip(h.variant || a.variant, 8), subject: clip(h.subject, 200), body: clip(h.note, 2000), outcome: ["sent", "no reply", "replied", "positive reply", "meeting", "bounced"].includes(h.outcome) ? h.outcome : null, occurred_at: iso(h.at), data: { contactKey: clip(h.contactKey, 120) } }))
        .concat((a.activities || []).map((h) => ({ client_id: clip(h.id, 120), type: clip(h.type, 40), channel: clip(h.channel, 20), campaign: clip(a.campaign, 120), variant: null, subject: null, body: clip(h.note, 2000), outcome: ["replied", "positive reply", "meeting"].includes(h.outcome) ? h.outcome : null, occurred_at: iso(h.at), data: { contactKey: clip(h.contactKey, 120) } })));
      for (const x of acts.slice(0, 500)) if (x.client_id && x.occurred_at) await d.insert("activities", [Object.assign({ workspace_id: ws, company_id: saved.id }, x)], { upsert: true, onConflict: "workspace_id,client_id" }).catch(() => {});
      if (a.brief && a.researchedAt) await saveResearch(d, ws, saved.id, a, sc).catch((e) => { if (process.env.NODE_ENV === "test") console.error("saveResearch", e.message); });
      for (const t of (a.tasks || []).slice(0, 200)) await d.insert("tasks", [{ workspace_id: ws, company_id: saved.id, client_id: clip(t.id, 80), title: clip(t.title, 300) || "Task", due_at: iso(t.due), done_at: iso(t.doneAt) }], { upsert: true, onConflict: "workspace_id,client_id" }).catch(() => {});
      results.push({ id: a.id, status: "saved" });
    } catch (e) {
      results.push({ id: a.id, status: "failed", error: e.code === "conflict" ? "Another account in this workspace already uses that domain" : e.message });
    }
  }
  return results;
}

async function upsertPlaybooks(d, ws, list) {
  const results = [];
  for (const p of list) {
    if (!p || !p.id) continue;
    try {
      const [saved] = await d.insert("playbooks", [{ workspace_id: ws, client_id: clip(p.id, 64), name: clip(p.name || "Playbook", 200), status: ["draft", "active", "archived"].includes(p.status) ? p.status : "draft", reviewed: Boolean(p.reviewed), origin: clip(p.origin, 40), version: Number(p.version) || 1, data: p }], { upsert: true, onConflict: "workspace_id,client_id" });
      for (const h of (p.history || []).slice(0, 15)) await d.insert("playbook_versions", [{ workspace_id: ws, playbook_id: saved.id, version: h.version, note: clip(h.note, 200), data: h.data }], { upsert: true, onConflict: "playbook_id,version" }).catch(() => {});
      results.push({ id: p.id, status: "saved" });
    } catch (e) { results.push({ id: p.id, status: "failed", error: e.message }); }
  }
  return results;
}

export default async function handler(req, res) {
  const ctx = await guard(req, res, { endpoint: "data", paid: false, requireUser: true });
  if (!ctx) return;
  if (!ctx.workspaceId) return send(res, 409, { error: "Create or pick a workspace first.", code: "no_workspace" });
  const d = db(ctx.token), ws = ctx.workspaceId;
  try {
    if (req.method === "GET") {
      const entity = new URL(req.url, "http://x").searchParams.get("entity");
      const spec = READ[entity];
      if (!spec) return send(res, 400, { error: "Unknown entity", code: "bad_request" });
      const rows = await d.select(spec.table, Object.assign({ workspace_id: `eq.${ws}`, order: spec.order }, spec.limit ? { limit: String(spec.limit) } : {}, spec.select ? { select: spec.select } : {}));
      return send(res, 200, { records: spec.map ? rows.map(spec.map) : rows });
    }
    if (req.method !== "POST") return send(res, 405, { error: "Use GET or POST", code: "bad_request" });
    const b = await readJson(req, 4_000_000);
    const list = Array.isArray(b.records) ? b.records.slice(0, 500) : [];
    if (b.action === "import" && !b.confirm) return send(res, 400, { error: "Confirm the import first.", code: "bad_request" });
    if (b.action === "upsert" || b.action === "import") {
      const out = {};
      if (b.entity === "companies" || b.action === "import") out.companies = await upsertCompanies(d, ws, b.action === "import" ? b.accounts || [] : list, ctx);
      if (b.entity === "playbooks" || b.action === "import") out.playbooks = await upsertPlaybooks(d, ws, b.action === "import" ? b.playbooks || [] : list);
      if (b.entity === "prices") out.prices = await d.insert("model_prices", list.map((p) => ({ workspace_id: ws, provider: clip(p.provider, 40), model: clip(p.model, 80), input_per_mtok: p.input ?? null, output_per_mtok: p.output ?? null, cache_read_per_mtok: p.cacheRead ?? null, cache_write_per_mtok: p.cacheWrite ?? null, web_search_per_1k: p.webSearch ?? null, effective_from: p.effectiveFrom, source_url: clip(p.sourceUrl, 400) })), { upsert: true, onConflict: "workspace_id,provider,model,effective_from" });
      if (b.entity === "evaluations") out.evaluations = await d.insert("evaluation_records", list.map((r) => ({ workspace_id: ws, dataset: clip(r.dataset, 120), is_synthetic: Boolean(r.isSynthetic), task_id: clip(r.taskId, 120), method: r.method === "manual" ? "manual" : "ai", field: clip(r.field, 60), expected: clip(r.expected, 1000), actual: clip(r.actual, 1000), verdict: ["correct", "incorrect", "unsupported", "unknown"].includes(r.verdict) ? r.verdict : null, cited: r.cited ?? null, citation_valid: r.citationValid ?? null, research_seconds: r.researchSeconds ?? null, review_seconds: r.reviewSeconds ?? null, manual_seconds: r.manualSeconds ?? null, cost_usd: r.costUsd ?? null, reviewer_id: ctx.user.id })));
      return send(res, 200, out);
    }
    if (b.action === "delete") {
      const ids = (Array.isArray(b.ids) ? b.ids : []).map((x) => String(x).replace(/[^A-Za-z0-9_-]/g, "")).filter(Boolean).slice(0, 200);
      const table = b.entity === "playbooks" ? "playbooks" : "companies";
      if (ids.length) await d.remove(table, { workspace_id: `eq.${ws}`, client_id: `in.(${ids.join(",")})` });
      return send(res, 200, { deleted: ids.length });
    }
    return send(res, 400, { error: "Unknown action", code: "bad_request" });
  } catch (e) {
    if (e instanceof ProviderError) return send(res, e.status, { error: e.message, code: e.code });
    return send(res, 500, { error: "Saving failed on the server.", code: "server" });
  }
}
