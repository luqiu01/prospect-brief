// GET  /api/auth -> {enabled, user, workspaces, workspaceId}
// POST /api/auth {action: "signup"|"login"|"logout"|"create_workspace", email, password, name}
// Tokens stay in an encrypted httpOnly cookie; the browser only learns who is signed in.
import { auth, db, supabaseOn } from "../lib/supabase.js";
import { setSession, sessionFrom, csrfOk } from "../lib/session.js";
import { send, readJson } from "../lib/http.js";
import { clientId } from "../lib/guard.js";
import { S, shape } from "../lib/validate.js";
import { ProviderError } from "../lib/providers/errors.js";

const BODY = S.obj({ action: S.str({ enum: ["signup", "login", "logout", "create_workspace"], fallback: "login" }), email: S.str({ max: 200 }), password: S.str({ max: 200 }), name: S.str({ max: 120 }) });
const attempts = new Map();

async function workspacesFor(token, uid) {
  const rows = await db(token).select("workspace_members", { user_id: `eq.${uid}`, select: "workspace_id,role" });
  if (!rows.length) return [];
  const ws = await db(token).select("workspaces", { id: `in.(${rows.map((r) => r.workspace_id).join(",")})`, select: "id,name" });
  return ws.map((w) => Object.assign(w, { role: (rows.find((r) => r.workspace_id === w.id) || {}).role }));
}
async function ensureWorkspace(token, user) {
  let ws = await workspacesFor(token, user.id);
  if (!ws.length) {
    await db(token).insert("profiles", [{ id: user.id, email: user.email }], { upsert: true, onConflict: "id" }).catch(() => {});
    await db(token).insert("workspaces", [{ name: "My workspace", owner_id: user.id }]).catch(() => {});
    ws = await workspacesFor(token, user.id);
  }
  return ws;
}

export default async function handler(req, res) {
  if (!supabaseOn()) return send(res, 200, { enabled: false, user: null });
  try {
    if (req.method === "GET") {
      const s = await sessionFrom(req, res);
      if (!s) return send(res, 200, { enabled: true, user: null });
      return send(res, 200, { enabled: true, user: { id: s.user.id, email: s.user.email }, workspaces: await workspacesFor(s.token, s.user.id), workspaceId: s.workspaceId });
    }
    if (req.method !== "POST") return send(res, 405, { error: "Use GET or POST", code: "bad_request" });
    if (!csrfOk(req)) return send(res, 403, { error: "Missing request header.", code: "csrf" });
    const { value: b } = shape(BODY, await readJson(req, 20000));
    if (b.action === "login" || b.action === "signup") {
      const ip = clientId(req), now = Date.now(), a = (attempts.get(ip) || []).filter((t) => now - t < 600000);
      if (a.length >= 10) return send(res, 429, { error: "Too many sign-in attempts. Try again in 10 minutes.", code: "rate_limited", retryAfter: 600 });
      attempts.set(ip, a.concat(now));
      if (!b.email || !b.password || b.password.length < 8) return send(res, 400, { error: "Enter an email and a password of at least 8 characters.", code: "bad_request" });
      const r = b.action === "signup" ? await auth.signUp(b.email, b.password) : await auth.signIn(b.email, b.password);
      if (!r.access_token) return send(res, 200, { enabled: true, user: null, confirm: true, message: "Check your email to confirm your account, then sign in." });
      setSession(res, r);
      const user = r.user || (await auth.user(r.access_token));
      return send(res, 200, { enabled: true, user: { id: user.id, email: user.email }, workspaces: await ensureWorkspace(r.access_token, user) });
    }
    const s = await sessionFrom(req, res);
    if (b.action === "logout") { if (s) await auth.signOut(s.token).catch(() => {}); setSession(res, null); return send(res, 200, { enabled: true, user: null }); }
    if (!s) return send(res, 401, { error: "Sign in to continue.", code: "auth_required" });
    if (b.action === "create_workspace") {
      if (!b.name) return send(res, 400, { error: "Name the workspace.", code: "bad_request" });
      await db(s.token).insert("workspaces", [{ name: b.name, owner_id: s.user.id }]);
      return send(res, 200, { workspaces: await workspacesFor(s.token, s.user.id) });
    }
    return send(res, 400, { error: "Unknown action", code: "bad_request" });
  } catch (e) {
    if (e instanceof ProviderError) return send(res, e.code === "auth_required" || e.code === "bad_request" ? 400 : e.status, { error: e.code === "bad_request" ? e.message : e.code === "auth_required" ? "Wrong email or password." : e.message, code: e.code });
    return send(res, 500, { error: "Sign-in failed on the server.", code: "server" });
  }
}
