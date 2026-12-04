// POST /api/integrations {action, ...}
// HubSpot: status, hubspot_save, hubspot_test, hubspot_properties, hubspot_plan (dry run), hubspot_apply (approved plan),
//          hubspot_import, hubspot_history.
// Webhooks: see api/webhooks.js.
import { guard } from "../lib/guard.js";
import { send, readJson } from "../lib/http.js";
import { getSetting, saveSetting, addHistory, listHistory, signPlan, verifyPlan } from "../lib/integrations.js";
import { testConnection, properties, planSync, applyPlan, importRecords, DEFAULT_MAPPING } from "../lib/providers/hubspot.js";
import { emit } from "../lib/webhooks.js";
import { ProviderError } from "../lib/providers/errors.js";
import { keys, demoOnly } from "../lib/config.js";
import { supabaseOn } from "../lib/supabase.js";
import { checkModel } from "../lib/anthropic.js";

export const config = { maxDuration: 60 };

export default async function handler(req, res, deps = {}) {
  if (req.method !== "POST") return send(res, 405, { error: "Use POST", code: "bad_request" });
  let b;
  try { b = await readJson(req, 2_000_000); } catch (_) { return send(res, 400, { error: "Body must be JSON", code: "bad_request" }); }
  const action = String(b.action || "");
  if (demoOnly() && action !== "status") return send(res, 403, { error: "Integrations are off in the public demo.", code: "demo_only" });
  const readOnly = ["status", "hubspot_history", "model_check"].includes(action);
  const ctx = await guard(req, res, { endpoint: "hubspot", paid: !readOnly, requireUser: false });
  if (!ctx) return;
  const adminOnly = ["hubspot_save"].includes(action);
  if (adminOnly && ctx.mode === "user" && !["owner", "admin"].includes(ctx.role)) return send(res, 403, { error: "Only workspace owners and admins can change integrations.", code: "forbidden" });
  try {
    const hs = await getSetting(ctx, "hubspot");
    const token = hs.secret;
    const o = { token, fetchImpl: deps.fetchImpl };
    const need = () => { if (!token) throw new ProviderError(400, "provider_unconfigured", ctx.mode === "user" ? "Connect HubSpot first: add a private app token on the Integrations page." : "HubSpot isn't set up. Add HUBSPOT_TOKEN on the server."); };
    switch (action) {
      case "status":
        return send(res, 200, { demoOnly: demoOnly(), supabase: supabaseOn(), anthropic: Boolean(keys.anthropic()), apollo: Boolean(keys.apollo()), hubspot: { configured: Boolean(token), source: hs.source, status: hs.status, lastTestedAt: hs.lastTestedAt, lastError: hs.lastError, mapping: Object.assign({}, DEFAULT_MAPPING, hs.config.mapping || {}) } });
      case "model_check": return send(res, 200, await checkModel({ fetchImpl: deps.fetchImpl }));
      case "hubspot_save":
        if (ctx.mode !== "user" && b.token) return send(res, 400, { error: "In single-user mode, set HUBSPOT_TOKEN on the server instead.", code: "bad_request" });
        await saveSetting(ctx, "hubspot", { config: Object.assign({}, hs.config, b.mapping ? { mapping: b.mapping } : {}), secret: typeof b.token === "string" && b.token ? b.token.trim() : undefined, status: b.token ? "untested" : undefined });
        return send(res, 200, { saved: true, persistent: ctx.mode === "user" });
      case "hubspot_test": {
        need();
        const r = await testConnection(o);
        await saveSetting(ctx, "hubspot", { status: r.ok ? "connected" : "error", lastError: r.ok ? null : (r.checks.find((c) => !c.ok) || {}).detail || "Failed", tested: true });
        return send(res, 200, r);
      }
      case "hubspot_properties": { need(); const [c, p] = await Promise.all([properties("companies", o), properties("contacts", o)]); return send(res, 200, { companies: [...c].sort(), contacts: [...p].sort() }); }
      case "hubspot_plan": {
        need();
        const plan = await planSync({ companies: b.companies || [], contacts: b.contacts || [] }, Object.assign({ mapping: Object.assign({}, DEFAULT_MAPPING, hs.config.mapping || {}) }, o));
        await addHistory(ctx, { mode: "dry_run", status: "succeeded", summary: plan.summary, results: plan.items.map((i) => ({ key: i.key, kind: i.kind, action: i.action, reason: i.reason || null })) });
        return send(res, 200, Object.assign(plan, { approval: signPlan(plan, ctx) }));
      }
      case "hubspot_apply": {
        need();
        if (b.approved !== true) return send(res, 400, { error: "Approve the preview before writing to HubSpot.", code: "approval_required" });
        if (!b.plan || !verifyPlan(b.plan, b.approval, ctx)) return send(res, 400, { error: "This preview changed or expired. Run a new preview.", code: "plan_mismatch" });
        let out;
        try { out = await applyPlan(b.plan, o); }
        catch (e) { await addHistory(ctx, { mode: "write", status: "failed", summary: { error: e.message } }); await emit(ctx, "crm.sync.failed", { error: e.message }).catch(() => {}); throw e; }
        const run = await addHistory(ctx, { mode: "write", status: out.status, summary: out.summary, results: out.results });
        await emit(ctx, out.status === "failed" ? "crm.sync.failed" : "crm.sync.completed", { runId: run && run.id, status: out.status, summary: out.summary }).catch(() => {});
        return send(res, 200, Object.assign(out, { runId: run && run.id }));
      }
      case "hubspot_import": { need(); return send(res, 200, await importRecords(b.objectType === "contacts" ? "contacts" : "companies", Object.assign({ after: b.after }, o))); }
      case "hubspot_history": return send(res, 200, { runs: await listHistory(ctx) });
      default: return send(res, 400, { error: "Unknown action", code: "bad_request" });
    }
  } catch (e) {
    if (e instanceof ProviderError) return send(res, e.status, { error: e.message, code: e.code, retryAfter: e.retryAfter });
    return send(res, 500, { error: e.code === "server_misconfigured" ? e.message : "Integration request failed on the server.", code: e.code || "server" });
  }
}
