// A small Supabase stand-in for tests: Auth endpoints + a subset of PostgREST, backed by an
// embedded PostgreSQL (PGlite) running the real migration. Requests run as the `authenticated`
// role with the caller's user id, so Row Level Security is enforced exactly as written.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";

export async function createFakeSupabase({ anon = "anon-key", service = "service-key" } = {}) {
  const pg = new PGlite();
  await pg.exec(`create schema auth; create table auth.users (id uuid primary key, email text unique, password text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role authenticated nologin; create role service_role nologin bypassrls;`);
  for (const f of ["0001_init.sql", "0002_usage_eval.sql"]) await pg.exec(readFileSync(new URL("../supabase/migrations/" + f, import.meta.url), "utf8"));
  await pg.exec(`grant usage on schema public, auth to authenticated, service_role; grant select, insert, update, delete on all tables in schema public to authenticated; grant all on all tables in schema public to service_role; grant execute on function public.rate_limit_hit(text, integer, integer) to service_role;`);
  const tokens = new Map(); // access token -> user id
  const refresh = new Map();
  let queue = Promise.resolve();
  const serial = (fn) => (queue = queue.then(fn, fn));

  const issue = (uid) => { const at = "at-" + randomUUID(), rt = "rt-" + randomUUID(); tokens.set(at, uid); refresh.set(rt, uid); return { access_token: at, refresh_token: rt, expires_in: 3600, user: { id: uid } }; };
  const json = (status, body) => ({ status, body });

  async function asRole(uid, fn) {
    return serial(async () => {
      if (uid === "service") await pg.exec("set role service_role;");
      else await pg.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`);
      try { return await fn(); } finally { await pg.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
    });
  }
  const ident = (s) => { if (!/^[a-z_][a-z0-9_]*$/i.test(s)) throw new Error("bad identifier " + s); return `"${s}"`; };
  function where(params, vals) {
    const parts = [];
    for (const [k, v] of params) {
      if (["select", "order", "limit", "on_conflict", "offset"].includes(k)) continue;
      const m = String(v).match(/^(eq|neq|gt|gte|lt|lte|in|is)\.(.*)$/);
      if (!m) continue;
      if (m[1] === "in") { const list = m[2].replace(/^\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, "")); parts.push(`${ident(k)}::text = any($${vals.push(list)})`); }
      else if (m[1] === "is") parts.push(`${ident(k)} is ${m[2] === "null" ? "null" : "not null"}`);
      else parts.push(`${ident(k)}::text ${{ eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" }[m[1]]} $${vals.push(m[2])}`);
    }
    return parts.length ? " where " + parts.join(" and ") : "";
  }
  const err = (e) => { const code = e.code || ""; const status = /row-level security/.test(e.message) || code === "42501" ? 403 : code === "23505" ? 409 : 400; return json(status, { code, message: e.message }); };

  async function handle(method, url, headers, body) {
    const u = new URL(url, "http://fake");
    if (headers.apikey !== anon && headers.apikey !== service) return json(401, { message: "Invalid API key" });
    const bearer = String(headers.authorization || "").replace(/^Bearer /, "");
    if (u.pathname === "/auth/v1/signup") {
      const id = randomUUID();
      try { await serial(() => pg.query("insert into auth.users (id, email, password) values ($1, $2, $3)", [id, body.email, body.password])); } catch (_) { return json(422, { msg: "User already registered" }); }
      return json(200, issue(id));
    }
    if (u.pathname === "/auth/v1/token") {
      if (u.searchParams.get("grant_type") === "refresh_token") { const uid = refresh.get(body.refresh_token); return uid ? json(200, issue(uid)) : json(400, { error_description: "Invalid refresh token" }); }
      const r = await serial(() => pg.query("select id from auth.users where email = $1 and password = $2", [body.email, body.password]));
      return r.rows[0] ? json(200, issue(r.rows[0].id)) : json(400, { error_description: "Invalid login credentials" });
    }
    if (u.pathname === "/auth/v1/user") { const uid = tokens.get(bearer); if (!uid) return json(401, { msg: "invalid JWT" }); const r = await serial(() => pg.query("select id, email from auth.users where id = $1", [uid])); return json(200, r.rows[0]); }
    if (u.pathname === "/auth/v1/logout") { tokens.delete(bearer); return { status: 204, body: null }; }
    const m = u.pathname.match(/^\/rest\/v1\/(rpc\/)?([a-z_]+)$/);
    if (!m) return json(404, { message: "not found" });
    const uid = headers.apikey === service && bearer === service ? "service" : tokens.get(bearer);
    if (!uid) return json(401, { message: "JWT required" });
    const table = `public.${ident(m[2])}`;
    try {
      if (m[1]) { const args = Object.values(body || {}); const r = await asRole(uid, () => pg.query(`select * from public.${ident(m[2])}(${args.map((_, i) => "$" + (i + 1)).join(",")})`, args)); return json(200, r.rows); }
      const vals = [];
      if (method === "GET") {
        const sel = (u.searchParams.get("select") || "*").split(",").map((c) => (c === "*" ? "*" : ident(c))).join(",");
        const ord = u.searchParams.get("order"); const lim = u.searchParams.get("limit");
        const sql = `select ${sel} from ${table}${where(u.searchParams, vals)}${ord ? ` order by ${ident(ord.split(".")[0])} ${ord.endsWith(".desc") ? "desc" : "asc"}` : ""}${lim ? ` limit ${Number(lim)}` : ""}`;
        return json(200, (await asRole(uid, () => pg.query(sql, vals))).rows);
      }
      if (method === "POST") {
        const rows = Array.isArray(body) ? body : [body];
        const out = [];
        const upsert = /merge-duplicates/.test(headers.prefer || ""), conflict = u.searchParams.get("on_conflict");
        for (const row of rows) {
          const cols = Object.keys(row); const v = cols.map((c) => (row[c] !== null && typeof row[c] === "object" && !Array.isArray(row[c]) ? JSON.stringify(row[c]) : Array.isArray(row[c]) && c !== "events" ? JSON.stringify(row[c]) : row[c]));
          const sql = `insert into ${table} (${cols.map(ident).join(",")}) values (${cols.map((_, i) => "$" + (i + 1)).join(",")})${upsert && conflict ? ` on conflict (${conflict.split(",").map(ident).join(",")}) do update set ${cols.filter((c) => !conflict.split(",").includes(c)).map((c) => `${ident(c)} = excluded.${ident(c)}`).join(",")}` : ""} returning *`;
          out.push(...(await asRole(uid, () => pg.query(sql, v))).rows);
        }
        return json(201, out);
      }
      if (method === "PATCH") {
        const cols = Object.keys(body);
        const v = cols.map((c) => (body[c] !== null && typeof body[c] === "object" ? JSON.stringify(body[c]) : body[c]));
        const sql = `update ${table} set ${cols.map((c, i) => `${ident(c)} = $${i + 1}`).join(",")}${where(u.searchParams, v)} returning *`;
        return json(200, (await asRole(uid, () => pg.query(sql, v))).rows);
      }
      if (method === "DELETE") { await asRole(uid, () => pg.query(`delete from ${table}${where(u.searchParams, vals)}`, vals)); return { status: 204, body: null }; }
    } catch (e) { return err(e); }
    return json(405, {});
  }

  /** fetch-compatible function for unit tests */
  const fetchImpl = async (url, init = {}) => {
    const h = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const r = await handle(init.method || "GET", url, h, init.body ? JSON.parse(init.body) : undefined);
    return { status: r.status, ok: r.status < 400, headers: { get: () => null }, body: null, json: async () => r.body };
  };
  return { pg, handle, fetchImpl, anon, service };
}
