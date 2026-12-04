// /api/usage — AI usage logs, the pricing table and evaluation records.
// GET  /api/usage?entity=logs|prices|evaluations&from=ISO&to=ISO
// POST /api/usage {action:"price_save", price} | {action:"price_delete", id} | {action:"eval_save", records} | {action:"eval_delete", dataset}
// Signed-in mode stores rows in Supabase (RLS by workspace). Single-user mode keeps them in server memory
// and says so, because they are lost when the server restarts.
import { guard } from "../lib/guard.js";
import { send, readJson } from "../lib/http.js";
import { db } from "../lib/supabase.js";
import { memUsage } from "../lib/usage.js";
import { ProviderError } from "../lib/providers/errors.js";

export const config = { maxDuration: 30 };
const memEval = [];
const num = (v) => (v === "" || v == null || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v));
const clip = (s, n) => (s == null ? null : String(s).slice(0, n));
const toPrice = (r) => ({ id: r.id, provider: r.provider, model: r.model, input: r.input_per_mtok, output: r.output_per_mtok, cacheRead: r.cache_read_per_mtok, cacheWrite: r.cache_write_per_mtok, webSearch: r.web_search_per_1k, effectiveFrom: r.effective_from, sourceUrl: r.source_url, note: r.note });

export function cleanPrice(p) {
  const out = { provider: clip(p.provider, 40), model: clip(p.model, 120), input_per_mtok: num(p.input), output_per_mtok: num(p.output), cache_read_per_mtok: num(p.cacheRead), cache_write_per_mtok: num(p.cacheWrite), web_search_per_1k: num(p.webSearch), effective_from: p.effectiveFrom && !isNaN(Date.parse(p.effectiveFrom)) ? new Date(p.effectiveFrom).toISOString().slice(0, 10) : null, source_url: clip(p.sourceUrl, 400), note: clip(p.note, 300) };
  const errors = [];
  if (!out.provider || !out.model) errors.push("Provider and model are required");
  if (!out.effective_from) errors.push("Effective date is required");
  if (!out.source_url || !/^https:\/\//.test(out.source_url)) errors.push("Add the https link where you checked this price");
  if (out.input_per_mtok == null && out.output_per_mtok == null && out.web_search_per_1k == null) errors.push("Enter at least one price");
  return { out, errors };
}
export function cleanEval(r) {
  const V = ["correct", "incorrect", "unsupported", "unknown"];
  return { dataset: clip(r.dataset, 120) || "unnamed", is_synthetic: Boolean(r.isSynthetic), task_id: clip(r.taskId, 120), company_client_id: clip(r.companyId, 64), method: ["ai", "manual"].includes(r.method) ? r.method : "ai", field: clip(r.field, 40), verdict: V.includes(r.verdict) ? r.verdict : null, expected: clip(r.expected, 500), actual: clip(r.actual, 500), research_seconds: num(r.researchSeconds), review_seconds: num(r.reviewSeconds), manual_seconds: num(r.manualSeconds), cost_usd: num(r.costUsd), metrics: r.metrics && typeof r.metrics === "object" ? r.metrics : {}, failure: clip(r.failure, 60), reviewer: clip(r.reviewer, 120) };
}
const fromEval = (r) => Object.assign({ id: r.id, dataset: r.dataset, isSynthetic: r.is_synthetic, taskId: r.task_id, companyId: r.company_client_id, method: r.method, field: r.field, verdict: r.verdict, expected: r.expected, actual: r.actual, researchSeconds: r.research_seconds, reviewSeconds: r.review_seconds, manualSeconds: r.manual_seconds, costUsd: r.cost_usd, failure: r.failure, at: r.created_at }, r.metrics || {});

export default async function handler(req, res) {
  const ctx = await guard(req, res, { endpoint: "usage", paid: false }); if (!ctx) return;
  const user = ctx.mode === "user", d = user ? db(ctx.token) : null, ws = ctx.workspaceId;
  const persistent = user;
  try {
    if (req.method === "GET") {
      const u = new URL(req.url, "http://x"), entity = u.searchParams.get("entity") || "logs";
      const from = u.searchParams.get("from"), to = u.searchParams.get("to");
      const inRange = (t) => (!from || t >= from) && (!to || t <= to);
      if (entity === "logs") {
        if (!user) return send(res, 200, { persistent, records: memUsage().logs.filter((r) => inRange(r.created_at)) });
        const q = { workspace_id: `eq.${ws}`, order: "created_at.desc", limit: "10000" };
        if (from && to) q.and = `(created_at.gte.${from},created_at.lte.${to})`; else if (from) q.created_at = `gte.${from}`; else if (to) q.created_at = `lte.${to}`;
        return send(res, 200, { persistent, records: await d.select("usage_logs", q) });
      }
      if (entity === "prices") return send(res, 200, { persistent, records: user ? (await d.select("model_prices", { workspace_id: `eq.${ws}`, order: "effective_from.desc" })).map(toPrice) : memUsage().prices });
      if (entity === "evaluations") return send(res, 200, { persistent, records: user ? (await d.select("evaluation_records", { workspace_id: `eq.${ws}`, order: "created_at.desc", limit: "5000" })).map(fromEval) : memEval.slice() });
      return send(res, 400, { error: "Unknown entity", code: "bad_request" });
    }
    if (req.method !== "POST") return send(res, 405, { error: "Use GET or POST", code: "bad_request" });
    const b = await readJson(req, 2_000_000);
    if (b.action === "price_save") {
      const { out, errors } = cleanPrice(b.price || {});
      if (errors.length) return send(res, 400, { error: errors.join(". ") + ".", code: "bad_request" });
      if (!user) { const row = Object.assign({ id: "p" + Date.now().toString(36) }, out); memUsage().prices.push(toPrice(row)); return send(res, 200, { saved: true, persistent }); }
      const [row] = await d.insert("model_prices", [Object.assign({ workspace_id: ws }, out)], { upsert: true, onConflict: "workspace_id,provider,model,effective_from" });
      return send(res, 200, { saved: true, persistent, price: toPrice(row) });
    }
    if (b.action === "price_delete") {
      if (!user) { const m = memUsage().prices; const i = m.findIndex((p) => p.id === b.id); if (i >= 0) m.splice(i, 1); return send(res, 200, { deleted: i >= 0 }); }
      await d.remove("model_prices", { workspace_id: `eq.${ws}`, id: `eq.${b.id}` });
      return send(res, 200, { deleted: true });
    }
    if (b.action === "eval_save") {
      const rows = (Array.isArray(b.records) ? b.records : []).slice(0, 2000).map(cleanEval).filter((r) => r.task_id && r.field);
      if (!user) { for (const r of rows) memEval.unshift(fromEval(Object.assign({ id: "e" + Math.random().toString(36).slice(2, 10), created_at: new Date().toISOString() }, r))); return send(res, 200, { saved: rows.length, persistent }); }
      if (rows.length) await d.insert("evaluation_records", rows.map((r) => Object.assign({ workspace_id: ws, user_id: ctx.user.id }, r)));
      return send(res, 200, { saved: rows.length, persistent });
    }
    if (b.action === "eval_delete") {
      const ds = clip(b.dataset, 120); if (!ds) return send(res, 400, { error: "Dataset is required", code: "bad_request" });
      if (!user) { for (let i = memEval.length - 1; i >= 0; i--) if (memEval[i].dataset === ds) memEval.splice(i, 1); return send(res, 200, { deleted: true }); }
      await d.remove("evaluation_records", { workspace_id: `eq.${ws}`, dataset: `eq.${ds}` });
      return send(res, 200, { deleted: true });
    }
    return send(res, 400, { error: "Unknown action", code: "bad_request" });
  } catch (e) {
    if (e instanceof ProviderError) return send(res, e.status, { error: e.message, code: e.code });
    return send(res, e.status || 500, { error: e.status === 413 ? "Request too large" : "Usage request failed on the server.", code: "server" });
  }
}
