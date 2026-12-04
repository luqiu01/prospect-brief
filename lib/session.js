// Server-side sessions: Supabase tokens live in an encrypted, httpOnly, SameSite=Lax cookie.
// Browser code never sees the tokens. Mutating requests must also send x-pb-client: 1 (CSRF guard).
import { encrypt, decrypt, sha256 } from "./crypto.js";
import { auth, db, supabaseOn } from "./supabase.js";
import { isProd } from "./config.js";

const NAME = "pb_sess";
const userCache = new Map(); // token hash -> {user, at}

export function readCookie(req, name = NAME) {
  const raw = String((req.headers && req.headers.cookie) || "");
  for (const part of raw.split(/;\s*/)) { const i = part.indexOf("="); if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1)); }
  return null;
}

export function setSession(res, s) {
  const v = s ? encrypt(JSON.stringify({ at: s.access_token, rt: s.refresh_token, exp: Date.now() + (Number(s.expires_in) || 3600) * 1000 }), "SESSION_SECRET") : "";
  const attrs = [`${NAME}=${encodeURIComponent(v)}`, "Path=/", "HttpOnly", "SameSite=Lax", s ? "Max-Age=2592000" : "Max-Age=0"];
  if (isProd() || process.env.COOKIE_SECURE === "1") attrs.push("Secure");
  res.setHeader("set-cookie", attrs.join("; "));
}

/**
 * Resolve the signed-in user and workspace.
 * Returns {user, token, workspaceId, role} or null when there's no valid session.
 */
export async function sessionFrom(req, res, { fetchImpl } = {}) {
  if (!supabaseOn()) return null;
  const blob = readCookie(req);
  const s = blob && JSON.parse(decrypt(blob, "SESSION_SECRET") || "null");
  if (!s || !s.at) return null;
  let token = s.at;
  if (s.exp - Date.now() < 60000 && s.rt) {
    try { const n = await auth.refresh(s.rt, { fetchImpl }); token = n.access_token; setSession(res, n); }
    catch (_) { setSession(res, null); return null; }
  }
  const h = sha256(token);
  let user = (userCache.get(h) || {}).at > Date.now() - 60000 ? userCache.get(h).user : null;
  if (!user) {
    try { user = await auth.user(token, { fetchImpl }); } catch (_) { return null; }
    userCache.set(h, { user, at: Date.now() });
    if (userCache.size > 500) userCache.delete(userCache.keys().next().value);
  }
  if (!user || !user.id) return null;
  const wanted = String((req.headers && req.headers["x-workspace-id"]) || "");
  const rows = await db(token, { fetchImpl }).select("workspace_members", { user_id: `eq.${user.id}`, select: "workspace_id,role", order: "created_at.asc" });
  const m = (rows || []).find((r) => r.workspace_id === wanted) || (wanted ? null : (rows || [])[0]);
  if (wanted && !m) return { user, token, workspaceId: null, role: null, forbidden: true };
  return { user, token, workspaceId: m ? m.workspace_id : null, role: m ? m.role : null };
}

export function csrfOk(req) {
  return req.method === "GET" || (req.headers && req.headers["x-pb-client"] === "1");
}
