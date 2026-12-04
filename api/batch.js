// POST /api/batch  {profile, rows:[{row_id, company, website, contact, title, notes}]}  (max 10 rows)
// -> {results:[...], missing:[row_id], failed:[{row_id, error}]}
// Rows the model skipped are reported as missing, never filled in.
import { ask } from "../lib/anthropic.js";
import { fetchSite } from "../lib/fetchSite.js";
import { buildBatchPrompt, extractJson, DEFAULT_PROFILE } from "../lib/prompt.js";
import { send, readJson, cleanProfile } from "../lib/http.js";
import { guard } from "../lib/guard.js";
import { S, shape } from "../lib/validate.js";
import { ProviderError } from "../lib/providers/errors.js";
import { scoreBatchItem } from "../lib/scoring.js";
import { tracker } from "../lib/usage.js";

export const config = { maxDuration: 60 };

const ROWS = S.arr(S.obj({ row_id: S.str({ max: 20 }), company: S.str({ max: 200 }), website: S.str({ max: 300 }), contact: S.str({ max: 120 }), title: S.str({ max: 120 }), notes: S.str({ max: 600 }) }), { max: 10 });

export default async function handler(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "Use POST", code: "bad_request" });
  const ctx = await guard(req, res, { endpoint: "batch" }); if (!ctx) return;
  try {
    const body = await readJson(req);
    const rows = shape(ROWS, body.rows).value.map((r, k) => Object.assign(r, { row_id: r.row_id || String(k + 1) })).filter((r) => r.company);
    if (!rows.length) return send(res, 400, { error: "No rows with a company", code: "bad_request" });
    const profile = Object.assign({}, DEFAULT_PROFILE, cleanProfile(body.profile));

    const sites = await Promise.all(rows.map((r) => (r.website ? fetchSite(r.website, { maxChars: 2500, inner: 0 }) : { pages: [] })));
    rows.forEach((r, k) => (r.siteText = (sites[k].pages[0] || {}).text || ""));

    const reply = await ask(buildBatchPrompt(profile, rows), { maxTokens: 4000, deadline: Date.now() + 50000, track: tracker(ctx, { operation: "batch", researchType: "batch", playbookId: profile.id || null }) });
    let out;
    try { out = extractJson(reply.lastText || reply.text); } catch (_) {
      return send(res, 502, { error: "The scoring answer couldn't be read. Retry these rows.", code: "provider_error", failed: rows.map((r) => ({ row_id: r.row_id, error: "unreadable answer" })) });
    }
    const byId = new Map((Array.isArray(out) ? out : []).map((o) => [String(o && o.row_id), o]));
    const results = [], missing = [];
    for (const r of rows) {
      const o = byId.get(r.row_id);
      if (!o) { missing.push(r.row_id); continue; }
      results.push(scoreBatchItem(o, profile, r.row_id));
    }
    return send(res, 200, { results, missing, failed: [] });
  } catch (e) {
    if (e instanceof ProviderError) { if (e.retryAfter) res.setHeader("retry-after", String(e.retryAfter)); return send(res, e.status, { error: e.message, code: e.code, retryAfter: e.retryAfter }); }
    return send(res, e.status || 500, { error: e.status === 413 ? "Request too large" : "Batch scoring failed on the server.", code: "server" });
  }
}
