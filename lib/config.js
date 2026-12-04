// Runtime configuration and the rules that keep test-only settings out of production.

export const isProd = () => process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production";
// Test-only switches work only when NODE_ENV=test and never in production.
export const isTest = () => process.env.NODE_ENV === "test" && !isProd();
export const testFlag = (name) => isTest() && process.env[name] === "1";

// PUBLIC_DEMO=1: a public showcase. Every paid endpoint is refused; only demo data is served.
export const demoOnly = () => process.env.PUBLIC_DEMO === "1";

export const num = (name, d) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? n : d;
};

/** Settings that must be present before paid endpoints run in production. */
export function securityProblems() {
  const p = [];
  if (!isProd() || demoOnly()) return p;
  const code = process.env.ACCESS_CODE || "";
  const multi = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY);
  if (multi) {
    if ((process.env.SESSION_SECRET || "").length < 32) p.push("SESSION_SECRET must be set (32+ characters) for sign-in sessions");
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) p.push("SUPABASE_SERVICE_ROLE_KEY is needed for shared rate limits and quotas");
  } else if (!code) p.push("Set up Supabase sign-in or set ACCESS_CODE");
  if (code && code.length < 16) p.push("ACCESS_CODE must be at least 16 characters");
  if (multi && (process.env.INTEGRATION_ENC_KEY || "").length < 32) p.push("INTEGRATION_ENC_KEY must be set (32+ characters) to store HubSpot tokens and webhook secrets");
  for (const t of ["ALLOW_PRIVATE_FETCH", "TEST_ALLOW_PRIVATE_NET"]) if (process.env[t]) p.push(`${t} is a test-only setting and must not be set in production`);
  // Provider URL overrides are for test mocks; in production they must be https and not local.
  for (const t of ["APOLLO_BASE_URL", "ANTHROPIC_BASE_URL", "HUBSPOT_BASE_URL"]) { const v = process.env[t]; if (v && (!/^https:\/\//.test(v) || /localhost|127\.0\.0\.1|\[::1\]/.test(v))) p.push(`${t} points to a local or non-https address`); }
  return p;
}

export const keys = {
  anthropic: () => process.env.ANTHROPIC_API_KEY || "",
  apollo: () => process.env.APOLLO_API_KEY || "",
  hubspot: () => process.env.HUBSPOT_TOKEN || "",
};
