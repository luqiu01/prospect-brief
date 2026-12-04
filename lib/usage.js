// Usage records for AI and data-provider calls. Stored per workspace (Supabase) or in memory
// (single-user mode, lost on restart). Costs are computed only from prices you enter with a source
// and an effective date; nothing here contains built-in prices.
import { db, serviceOn } from "./supabase.js";

const mem = { logs: [], prices: [] };
export const memUsage = () => mem;

export function tracker(ctx, meta = {}) {
  return async (u) => {
    const row = Object.assign({ operation: meta.operation || "unknown", research_type: meta.researchType || null, company_client_id: meta.companyId || null, playbook_client_id: meta.playbookId || null }, u);
    return record(ctx, row);
  };
}

export async function record(ctx, row) {
  const clean = { provider: row.provider, model: row.model || null, operation: row.operation, research_type: row.research_type || null, company_client_id: row.company_client_id || null, playbook_client_id: row.playbook_client_id || null, input_tokens: row.input_tokens ?? null, output_tokens: row.output_tokens ?? null, cache_read_tokens: row.cache_read_tokens ?? null, cache_write_tokens: row.cache_write_tokens ?? null, web_searches: row.web_searches ?? null, apollo_credits_est: row.apollo_credits_est ?? null, latency_ms: row.latency_ms ?? null, status: row.status === "error" ? "error" : "ok", retries: row.retries || 0, error_category: row.error_category || null };
  if (ctx && ctx.mode === "user" && ctx.workspaceId) return db(ctx.token).insert("usage_logs", [Object.assign({ workspace_id: ctx.workspaceId, user_id: ctx.user.id }, clean)]);
  if (ctx && ctx.mode === "service" && ctx.workspaceId && serviceOn()) return db(null, { service: true }).insert("usage_logs", [Object.assign({ workspace_id: ctx.workspaceId }, clean)]);
  mem.logs.unshift(Object.assign({ id: "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), created_at: new Date().toISOString() }, clean));
  mem.logs.length = Math.min(mem.logs.length, 5000);
}
