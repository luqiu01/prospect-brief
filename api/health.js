// GET /api/health -> what this server can do. Never returns key values, only whether they're set.
import { send } from "../lib/http.js";
import { SEARCH_ON, MODEL } from "../lib/anthropic.js";
import { demoOnly, securityProblems, keys } from "../lib/config.js";
import { supabaseOn } from "../lib/supabase.js";

export default function handler(req, res) {
  const demo = demoOnly();
  const claude = !demo && Boolean(keys.anthropic());
  const misconfigured = securityProblems().length > 0;
  send(res, 200, {
    ok: claude && !misconfigured,
    demoOnly: demo,
    auth: !demo && supabaseOn(),
    misconfigured,
    accessRequired: Boolean(process.env.ACCESS_CODE),
    webSearch: claude && SEARCH_ON(),
    discovery: { apollo: !demo && Boolean(keys.apollo()), web: claude && SEARCH_ON(), demo: true },
    contacts: { apollo: !demo && Boolean(keys.apollo()) },
    hubspot: !demo && Boolean(keys.hubspot()),
    webhooks: !demo && Boolean(process.env.N8N_WEBHOOK_URL || supabaseOn()),
    model: claude ? MODEL() : null, // configured, not verified; Integrations > Check model verifies it
  });
}
