// POST /api/hubspot  {confirm:true, contacts:[{key, email, name, title, company, domain}]}
// Syncs only contacts the user selected and confirmed. Never guesses emails.
import { syncContacts } from "../lib/providers/hubspot.js";
import { ProviderError } from "../lib/providers/errors.js";
import { send, readJson } from "../lib/http.js";
import { guard } from "../lib/guard.js";
import { S, shape } from "../lib/validate.js";

export const config = { maxDuration: 60 };
const C = S.obj({ key: S.str({ max: 120 }), email: S.str({ max: 200 }), name: S.str({ max: 160 }), title: S.str({ max: 160 }), company: S.str({ max: 200 }), domain: S.str({ max: 200 }) });
const BODY = S.obj({ confirm: S.bool(), contacts: S.arr(C, { max: 50 }) });

export default async function handler(req, res, deps = {}) {
  if (req.method !== "POST") return send(res, 405, { error: "Use POST", code: "bad_request" });
  const ctx = await guard(req, res, { endpoint: "hubspot" }); if (!ctx) return;
  try {
    const { value } = shape(BODY, await readJson(req));
    if (!value.confirm) return send(res, 400, { error: "Confirm before syncing contacts to HubSpot.", code: "bad_request" });
    if (!value.contacts.length) return send(res, 400, { error: "No contacts selected.", code: "bad_request" });
    return send(res, 200, await syncContacts(value.contacts, deps.hubspot));
  } catch (e) {
    if (e instanceof ProviderError) return send(res, e.status, { error: e.message, code: e.code, retryAfter: e.retryAfter });
    return send(res, 500, { error: "HubSpot sync failed on the server.", code: "server" });
  }
}
