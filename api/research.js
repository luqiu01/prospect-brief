// POST /api/research  {input:{company, website, contactName, contactTitle, notes}, profile (the playbook), provider?, companyId?}
// -> {brief (v3 research with claims and sources), warnings, scores}
import { DEFAULT_PROFILE } from "../lib/prompt.js";
import { runResearch } from "../lib/researchRun.js";
import { send, readJson, cleanProfile } from "../lib/http.js";
import { guard } from "../lib/guard.js";
import { emit } from "../lib/webhooks.js";
import { S, shape } from "../lib/validate.js";
import { ProviderError } from "../lib/providers/errors.js";

export const config = { maxDuration: 90 };
const BUDGET_MS = 80000; // leaves headroom under the 90 s function limit in vercel.json

const BODY = S.obj({
  input: S.obj({ company: S.str({ max: 200, required: true }), website: S.str({ max: 300 }), contactName: S.str({ max: 120 }), contactTitle: S.str({ max: 120 }), notes: S.str({ max: 8000 }) }),
  provider: S.obj({ text: S.str({ max: 3000 }), url: S.str({ max: 400 }), title: S.str({ max: 200 }) }),
  companyId: S.str({ max: 64 }),
});

export default async function handler(req, res) {
  const deadline = Date.now() + BUDGET_MS;
  if (req.method !== "POST") return send(res, 405, { error: "Use POST", code: "bad_request" });
  const ctx = await guard(req, res, { endpoint: "research" }); if (!ctx) return;
  let input = null;
  try {
    const raw = await readJson(req);
    const { value, errors } = shape(BODY, raw);
    if (errors.length || !value.input.company) return send(res, 400, { error: errors.join("; ") || "Company is required", code: "bad_request" });
    input = value.input;
    const pb = Object.assign({}, DEFAULT_PROFILE, cleanProfile(raw.profile));
    const out = await runResearch(input, pb, { ctx, provider: value.provider && value.provider.text ? value.provider : null, companyId: value.companyId, deadline });
    await emit(ctx, "research.completed", { company: input.company, companyId: value.companyId || null, scores: out.scores }, { attempts: deadline - Date.now() > 30000 ? 3 : 1 }).catch(() => {});
    if (out.scores.recommendation === "prioritize") await emit(ctx, "lead.qualified", { company: input.company, companyId: value.companyId || null, scores: out.scores }, { attempts: 1 }).catch(() => {});
    return send(res, 200, out);
  } catch (e) {
    await emit(ctx, "research.failed", { company: input && input.company, error: e.message, code: e.code || "server" }, { attempts: deadline - Date.now() > 30000 ? 3 : 1 }).catch(() => {});
    if (e instanceof ProviderError) { if (e.retryAfter) res.setHeader("retry-after", String(e.retryAfter)); return send(res, e.status, { error: e.message, code: e.code, retryAfter: e.retryAfter }); }
    return send(res, e.status || 500, { error: e.status === 413 ? "Request too large" : "Research failed on the server.", code: "server" });
  }
}
