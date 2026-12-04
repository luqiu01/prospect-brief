// POST /api/contacts
//   {action:"search", provider:"apollo"|"demo", domains, titles, seniorities, locations, page, perPage}
//   {action:"enrich", ids:[apollo person ids]}   (uses Apollo credits; business emails only)
import { searchPeople, enrichPeople } from "../lib/providers/apolloPeople.js";
import { runDemoPeople } from "../lib/contacts.js";
import { ProviderError } from "../lib/providers/errors.js";
import { send, readJson } from "../lib/http.js";
import { guard } from "../lib/guard.js";
import { record } from "../lib/usage.js";
import { S, shape } from "../lib/validate.js";

export const config = { maxDuration: 30 };
const L = (n, m) => S.arr(S.str({ max: m }), { max: n });
const BODY = S.obj({ action: S.str({ enum: ["search", "enrich"], fallback: "search" }), provider: S.str({ enum: ["apollo", "demo"], fallback: "apollo" }), domains: L(50, 200), titles: L(30, 80), seniorities: L(11, 20), locations: L(10, 80), page: S.num({ min: 1, max: 500, int: true, def: 1 }), perPage: S.num({ min: 1, max: 100, int: true, def: 25 }), strictTitles: S.bool(), ids: L(10, 40) });

export default async function handler(req, res, deps = {}) {
  if (req.method !== "POST") return send(res, 405, { error: "Use POST", code: "bad_request" });
  let raw;
  try { raw = await readJson(req); } catch (_) { return send(res, 400, { error: "Body must be JSON", code: "bad_request" }); }
  const { value: q } = shape(BODY, raw);
  const demo = q.action === "search" && q.provider === "demo";
  const ctx = await guard(req, res, { endpoint: q.action === "enrich" ? "enrich" : "contacts", paid: !demo }); if (!ctx) return;
  try {
    if (demo) return send(res, 200, { demo: true, people: runDemoPeople(q), pagination: { page: 1, perPage: 100, total: null, totalPages: 1 } });
    if (q.action === "enrich") {
      if (!q.ids.length) return send(res, 400, { error: "Pick people to enrich", code: "bad_request" });
      const out = await enrichPeople(q.ids, deps.apollo);
      await record(ctx, { provider: "apollo", operation: "contact_enrichment", apollo_credits_est: out.credits ?? q.ids.length, status: "ok" }).catch(() => {});
      return send(res, 200, out);
    }
    if (!q.domains.length && !q.titles.length) return send(res, 400, { error: "Add a company or a title to search.", code: "bad_request" });
    return send(res, 200, await searchPeople(q, deps.apollo));
  } catch (e) {
    if (e instanceof ProviderError) { if (e.retryAfter) res.setHeader("retry-after", String(e.retryAfter)); return send(res, e.status, { error: e.message, code: e.code, retryAfter: e.retryAfter }); }
    return send(res, 500, { error: "Contact search failed on the server.", code: "server" });
  }
}
