// POST /api/discover
// {provider: "apollo" | "web" | "demo", filters, page, enrich, exclude}
// -> {provider, demo?, records, pagination, warnings, credits?}
// Errors: {error, code, retryAfter?}. A failed live provider never falls back to demo data.
import { apolloDiscover } from "../lib/providers/apollo.js";
import { webDiscover } from "../lib/providers/web.js";
import { ProviderError } from "../lib/providers/errors.js";
import { cleanFilters, runDemo } from "../lib/leads.js";
import { send, readJson } from "../lib/http.js";
import { guard } from "../lib/guard.js";
import { record } from "../lib/usage.js";

export const config = { maxDuration: 60 };

export default async function handler(req, res, deps = {}) {
  if (req.method !== "POST") return send(res, 405, { error: "Use POST", code: "bad_request" });
  let body;
  try { body = await readJson(req); } catch (_) { return send(res, 400, { error: "Body must be JSON", code: "bad_request" }); }
  const provider = String((body && body.provider) || "");
  const ctx = await guard(req, res, { endpoint: "discover", paid: provider !== "demo" }); if (!ctx) return;
  const filters = cleanFilters(body.filters);
  const page = Math.max(1, Math.floor(Number(body.page) || 1));
  try {
    let out;
    if (provider === "demo") out = runDemo(filters, page);
    else if (provider === "apollo") out = await apolloDiscover({ filters, page, enrich: body.enrich !== false }, deps.apollo);
    else if (provider === "web") out = await webDiscover({ filters, page, exclude: Array.isArray(body.exclude) ? body.exclude.slice(0, 500).map(String) : [] }, Object.assign({ track: (await import("../lib/usage.js")).tracker(ctx, { operation: "discovery", researchType: "discovery" }) }, deps.web || {}));
    else return send(res, 400, { error: "Unknown provider", code: "bad_request" });
    if (provider === "apollo") await record(ctx, { provider: "apollo", operation: "discovery", research_type: "discovery", apollo_credits_est: out.credits || 1, status: "ok" }).catch(() => {});
    out.filters = filters;
    return send(res, 200, out);
  } catch (e) {
    if (e instanceof ProviderError) {
      if (e.retryAfter) res.setHeader("retry-after", String(e.retryAfter));
      return send(res, e.status, { error: e.message, code: e.code, retryAfter: e.retryAfter });
    }
    return send(res, 500, { error: "Discovery failed on the server.", code: "provider_error" });
  }
}
