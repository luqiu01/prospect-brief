// POST /api/playbook  {website, template, notes}
// Reads the seller's own website (products, pricing, docs, customers, security, careers, press first),
// asks Claude for facts with quotes plus labeled recommendations, checks every quote against the
// fetched pages, and returns a DRAFT playbook that a person must review before it can be activated.
import { ask } from "../lib/anthropic.js";
import { fetchSite } from "../lib/fetchSite.js";
import { extractJson } from "../lib/prompt.js";
import { buildPlaybookPrompt, playbookFromGenerated, TEMPLATES } from "../lib/playbooks.js";
import { send, readJson } from "../lib/http.js";
import { guard } from "../lib/guard.js";
import { S, shape } from "../lib/validate.js";
import { ProviderError } from "../lib/providers/errors.js";
import { tracker } from "../lib/usage.js";

export const config = { maxDuration: 60 };
const BODY = S.obj({ website: S.str({ max: 300 }), template: S.str({ enum: TEMPLATES.map((t) => t.key), fallback: "custom" }), notes: S.str({ max: 2000 }) }, { required: ["website"] });
const PRIORITIES = ["product", "platform", "solution", "feature", "pricing", "customer", "case-stud", "integration", "docs", "security", "trust", "about", "careers", "press", "news"];

export default async function handler(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "Use POST", code: "bad_request" });
  const ctx = await guard(req, res, { endpoint: "playbook" }); if (!ctx) return;
  try {
    const { value, errors } = shape(BODY, await readJson(req));
    if (errors.length) return send(res, 400, { error: errors.join("; "), code: "bad_request" });
    const site = await fetchSite(value.website, { inner: 5, maxChars: 30000, priorities: PRIORITIES });
    if (!site.pages.length) return send(res, 422, { error: `Couldn't read that website (${site.error || "no pages"}). Check the address, or paste your product description instead.`, code: "site_unreadable" });
    const reply = await ask(buildPlaybookPrompt(site.pages, value.template, value.notes), { maxTokens: 6000, deadline: Date.now() + 50000, track: tracker(ctx, { operation: "playbook", researchType: "playbook" }) });
    let out;
    try { out = extractJson(reply.lastText || reply.text); } catch (_) { return send(res, 502, { error: "The answer couldn't be read. Try again.", code: "provider_error" }); }
    const playbook = playbookFromGenerated(out, site.pages, { template: value.template, website: value.website });
    return send(res, 200, { playbook, pages: site.pages.map((p) => ({ id: p.id, url: p.url, title: p.title, flags: p.flags })) });
  } catch (e) {
    if (e instanceof ProviderError) return send(res, e.status, { error: e.message, code: e.code, retryAfter: e.retryAfter });
    return send(res, e.status || 500, { error: "Playbook generation failed on the server.", code: "server" });
  }
}
