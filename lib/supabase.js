// Minimal Supabase client for the server (Auth + PostgREST). No SDK.
// User requests run with the user's own access token so Row Level Security applies.
// The service-role key is used only for rate limits and is never sent to the browser.
import { ProviderError } from "./providers/errors.js";
import { boundedJson } from "./retry.js";

const URL_ = () => (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const ANON = () => process.env.SUPABASE_ANON_KEY || "";
const SERVICE = () => process.env.SUPABASE_SERVICE_ROLE_KEY || "";
export const supabaseOn = () => Boolean(URL_() && ANON());
export const serviceOn = () => Boolean(URL_() && SERVICE());

async function call(path, { method = "GET", token, service = false, body, headers = {}, fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  if (!URL_()) throw new ProviderError(503, "server_misconfigured", "Supabase isn't configured.");
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  let r;
  try {
    r = await fetchImpl(URL_() + path, {
      method, signal: ctl.signal,
      headers: Object.assign({ apikey: service ? SERVICE() : ANON(), "content-type": "application/json" }, token || service ? { authorization: `Bearer ${service ? SERVICE() : token}` } : {}, headers),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (_) { throw new ProviderError(503, "db_unavailable", "The database didn't answer in time."); }
  finally { clearTimeout(t); }
  const j = r.status === 204 ? null : await boundedJson(r).catch(() => null);
  if (!r.ok) {
    const msg = (j && (j.msg || j.message || j.error_description || j.error)) || `Database error ${r.status}`;
    if (r.status === 401) throw new ProviderError(401, "auth_required", msg);
    if (r.status === 403 || (j && j.code === "42501")) throw new ProviderError(403, "forbidden", "You don't have access to that.");
    if (r.status === 409 || (j && j.code === "23505")) throw new ProviderError(409, "conflict", msg);
    if (r.status === 400 || r.status === 422) throw new ProviderError(400, "bad_request", msg);
    throw new ProviderError(502, "db_error", msg);
  }
  return j;
}

export const auth = {
  signUp: (email, password, o) => call("/auth/v1/signup", Object.assign({ method: "POST", body: { email, password } }, o)),
  signIn: (email, password, o) => call("/auth/v1/token?grant_type=password", Object.assign({ method: "POST", body: { email, password } }, o)),
  refresh: (refresh_token, o) => call("/auth/v1/token?grant_type=refresh_token", Object.assign({ method: "POST", body: { refresh_token } }, o)),
  signOut: (token, o) => call("/auth/v1/logout", Object.assign({ method: "POST", token }, o)),
  user: (token, o) => call("/auth/v1/user", Object.assign({ token }, o)),
};

/** PostgREST with the user's token (RLS applies), or the service role when service=true. */
export function db(token, { service = false, fetchImpl } = {}) {
  const o = { token, service, fetchImpl };
  const q = (x) => (x ? "?" + (typeof x === "string" ? x : new URLSearchParams(x).toString()) : "");
  return {
    select: (table, query) => call(`/rest/v1/${table}${q(query)}`, o),
    insert: (table, rows, { upsert, onConflict } = {}) => call(`/rest/v1/${table}${onConflict ? q({ on_conflict: onConflict }) : ""}`, Object.assign({}, o, { method: "POST", body: rows, headers: { prefer: `return=representation${upsert ? ",resolution=merge-duplicates" : ""}` } })),
    update: (table, query, patch) => call(`/rest/v1/${table}${q(query)}`, Object.assign({}, o, { method: "PATCH", body: patch, headers: { prefer: "return=representation" } })),
    remove: (table, query) => call(`/rest/v1/${table}${q(query)}`, Object.assign({}, o, { method: "DELETE", headers: { prefer: "return=minimal" } })),
    rpc: (fn, args) => call(`/rest/v1/rpc/${fn}`, Object.assign({}, o, { method: "POST", body: args })),
  };
}
