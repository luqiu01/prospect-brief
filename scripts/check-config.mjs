// Checks server configuration without printing secret values.
//   node scripts/check-config.mjs          offline checks
//   node scripts/check-config.mjs --live   also asks Anthropic whether ANTHROPIC_MODEL exists (free call)
import { securityProblems, keys, demoOnly } from "../lib/config.js";
import { checkModel } from "../lib/anthropic.js";

const on = (v) => (v ? "set" : "not set");
const rows = [
  ["Mode", demoOnly() ? "public demo (paid features off)" : process.env.SUPABASE_URL ? "multi-user (Supabase sign-in)" : "single-user"],
  ["ANTHROPIC_API_KEY", on(keys.anthropic())], ["ANTHROPIC_MODEL", process.env.ANTHROPIC_MODEL || "(default in lib/anthropic.js)"],
  ["APOLLO_API_KEY", on(keys.apollo())], ["HUBSPOT_TOKEN", on(keys.hubspot())],
  ["SUPABASE_URL / ANON / SERVICE_ROLE", [process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, process.env.SUPABASE_SERVICE_ROLE_KEY].map(on).join(" / ")],
  ["SESSION_SECRET", process.env.SESSION_SECRET ? `${process.env.SESSION_SECRET.length} chars` : "not set"],
  ["INTEGRATION_ENC_KEY", on(process.env.INTEGRATION_ENC_KEY)], ["ACCESS_CODE", on(process.env.ACCESS_CODE)],
  ["N8N_WEBHOOK_URL / SECRET", `${on(process.env.N8N_WEBHOOK_URL)} / ${on(process.env.N8N_WEBHOOK_SECRET)}`], ["WEBHOOK_INBOUND_SECRET", on(process.env.WEBHOOK_INBOUND_SECRET)],
];
for (const [k, v] of rows) console.log(k.padEnd(36), v);
const problems = securityProblems();
const prodLike = process.env.NODE_ENV === "production" || process.env.VERCEL;
console.log(problems.length ? `\nProblems${prodLike ? "" : " (enforced only in production)"}:\n- ` + problems.join("\n- ") : "\nNo configuration problems found.");
if (process.argv.includes("--live")) {
  const m = await checkModel();
  console.log(m.ok ? `Model ${m.model}: available.` : `Model check failed: ${m.reason}${m.model ? ` (${m.model})` : ""}.`);
  if (!m.ok) process.exitCode = 1;
}
if (problems.length && prodLike) process.exitCode = 1;
