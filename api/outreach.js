// POST /api/outreach  {type, tone, length, variants, account:{company, website}, contact, persona, brief (claims), profile (playbook), history, step}
// -> {variants:[{label, subject, body, claim_ids, personalized, issues, blocked}]}
import { ask } from "../lib/anthropic.js";
import { extractJson, DEFAULT_PROFILE } from "../lib/prompt.js";
import { buildOutreachPrompt, validateOutreach, ASSETS, TONES, LENGTHS } from "../lib/outreach.js";
import { send, readJson, cleanProfile } from "../lib/http.js";
import { guard } from "../lib/guard.js";
import { S, shape } from "../lib/validate.js";
import { ProviderError } from "../lib/providers/errors.js";
import { tracker } from "../lib/usage.js";

export const config = { maxDuration: 60 };
const str = (m) => S.str({ max: m });
const BODY = S.obj({
  type: S.str({ enum: ASSETS.map((a) => a.v), fallback: "cold_email" }), tone: S.str({ enum: TONES, fallback: "Direct" }), length: S.str({ enum: Object.keys(LENGTHS), fallback: "Short" }),
  variants: S.num({ min: 1, max: 3, int: true, def: 2 }),
  account: S.obj({ company: str(200), website: str(200) }), contact: S.obj({ name: str(120), title: str(120), email: str(200) }),
  persona: S.obj({ title: str(80), role: str(40), cares_about: str(300) }),
  brief: S.obj({ claims: S.arr(S.obj({ id: str(12), text: str(600), status: S.str({ enum: ["verified", "provider", "user", "inference", "conflicting"], fallback: "inference" }) }), { max: 60 }), pains: S.arr(S.obj({ pain: str(300), basis: str(20) }), { max: 6 }) }),
  history: S.arr(S.obj({ at: S.num(), type: str(40), channel: str(20), note: str(300), subject: str(100), outcome: str(20) }), { max: 30 }),
  step: S.obj({ day: S.num({ min: 1, max: 90, int: true }) }),
});

export default async function handler(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "Use POST", code: "bad_request" });
  const ctx = await guard(req, res, { endpoint: "outreach" }); if (!ctx) return;
  try {
    const raw = await readJson(req, 120000);
    const { value } = shape(BODY, raw);
    if (!value.account.company) return send(res, 400, { error: "Company is required", code: "bad_request" });
    const pb = Object.assign({}, DEFAULT_PROFILE, cleanProfile(raw.profile));
    const persona = value.persona.title ? value.persona : null;
    const reply = await ask(buildOutreachPrompt(Object.assign({ pb, persona }, value, { step: value.step.day ? value.step : null })), { maxTokens: 3000, deadline: Date.now() + 50000, track: tracker(ctx, { operation: "outreach", researchType: "outreach", playbookId: (raw.profile && raw.profile.id) || null }) });
    let out;
    try { out = extractJson(reply.lastText || reply.text); } catch (_) { return send(res, 502, { error: "The drafts couldn't be read. Try again.", code: "provider_error" }); }
    return send(res, 200, { variants: validateOutreach(out, { brief: value.brief, history: value.history, type: value.type, length: value.length, allowedEmails: [value.contact.email].filter(Boolean) }) });
  } catch (e) {
    if (e instanceof ProviderError) return send(res, e.status, { error: e.message, code: e.code, retryAfter: e.retryAfter });
    return send(res, e.status || 500, { error: "Drafting failed on the server.", code: "server" });
  }
}
