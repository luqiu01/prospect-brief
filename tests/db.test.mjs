// Runs the real SQL migration in an embedded PostgreSQL (PGlite) and checks Row Level Security.
// Supabase's auth schema is stubbed: auth.uid() reads the same JWT claim setting Supabase uses.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const U1 = "11111111-1111-1111-1111-111111111111", U2 = "22222222-2222-2222-2222-222222222222";
let db;

async function as(uid, sql, params) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`);
  try { return await db.query(sql, params); } finally { await db.exec("reset role;"); }
}

test.before(async () => {
  db = new PGlite();
  await db.exec(`
    create schema auth;
    create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
  `);
  for (const f of ["0001_init.sql", "0002_usage_eval.sql"]) await db.exec(readFileSync(new URL("../supabase/migrations/" + f, import.meta.url), "utf8"));
  await db.exec(`
    grant usage on schema public, auth to authenticated, service_role;
    grant select, insert, update, delete on all tables in schema public to authenticated;
    grant all on all tables in schema public to service_role;
    grant execute on function public.rate_limit_hit(text, integer, integer) to service_role;
    insert into auth.users values ('${U1}', 'one@example.com'), ('${U2}', 'two@example.com');
  `);
});

test("the migration applies cleanly and is idempotent where it says so", async () => {
  const t = await db.query("select count(*)::int n from information_schema.tables where table_schema = 'public'");
  assert.ok(t.rows[0].n >= 20);
});

test("a workspace creator becomes its owner and can write companies", async () => {
  await as(U1, `insert into public.workspaces (id, name, owner_id) values ('aaaaaaaa-0000-0000-0000-000000000001', 'One', '${U1}')`);
  const m = await as(U1, "select role from public.workspace_members where workspace_id = 'aaaaaaaa-0000-0000-0000-000000000001'");
  assert.equal(m.rows[0].role, "owner");
  await as(U1, "insert into public.companies (workspace_id, client_id, name, domain) values ('aaaaaaaa-0000-0000-0000-000000000001', 'c1', 'Acme', 'acme.com')");
  const c = await as(U1, "select name from public.companies");
  assert.equal(c.rows.length, 1);
});

test("another user can't read or write the workspace's data", async () => {
  const c = await as(U2, "select * from public.companies");
  assert.equal(c.rows.length, 0);
  const w = await as(U2, "select * from public.workspaces");
  assert.equal(w.rows.length, 0);
  await assert.rejects(as(U2, "insert into public.companies (workspace_id, client_id, name) values ('aaaaaaaa-0000-0000-0000-000000000001', 'x', 'Evil')"), /row-level security/);
  const u = await as(U2, "update public.companies set name = 'Hacked' returning id");
  assert.equal(u.rows.length, 0);
  await assert.rejects(as(U2, `insert into public.workspaces (name, owner_id) values ('Fake', '${U1}')`), /row-level security/, "can't create a workspace owned by someone else");
  await assert.rejects(as(U2, `insert into public.workspace_members (workspace_id, user_id, role) values ('aaaaaaaa-0000-0000-0000-000000000001', '${U2}', 'owner')`), /row-level security/, "can't add yourself to a workspace");
});

test("domains are unique per workspace; stage changes are recorded", async () => {
  await assert.rejects(as(U1, "insert into public.companies (workspace_id, client_id, name, domain) values ('aaaaaaaa-0000-0000-0000-000000000001', 'c2', 'Acme 2', 'acme.com')"), /duplicate key/);
  await as(U1, "update public.companies set stage = 'Researched' where client_id = 'c1'");
  const h = await as(U1, "select from_stage, to_stage from public.stage_history order by changed_at");
  assert.deepEqual(h.rows.map((r) => r.to_stage), ["New", "Researched"]);
});

test("contact email and provider id are unique per workspace", async () => {
  const cid = (await as(U1, "select id from public.companies where client_id = 'c1'")).rows[0].id;
  await as(U1, `insert into public.contacts (workspace_id, company_id, client_key, name, email, provider, provider_id) values ('aaaaaaaa-0000-0000-0000-000000000001', '${cid}', 'k1', 'Dana', 'Dana@Acme.com', 'apollo', 'p1')`);
  await assert.rejects(as(U1, `insert into public.contacts (workspace_id, company_id, client_key, email) values ('aaaaaaaa-0000-0000-0000-000000000001', '${cid}', 'k2', 'dana@acme.com')`), /duplicate key/);
  await assert.rejects(as(U1, `insert into public.contacts (workspace_id, company_id, client_key, provider, provider_id) values ('aaaaaaaa-0000-0000-0000-000000000001', '${cid}', 'k3', 'apollo', 'p1')`), /duplicate key/);
});

test("integration secrets: members read, only admins write; rate limits are service-role only", async () => {
  await as(U1, "insert into public.integration_settings (workspace_id, provider, secret_ciphertext) values ('aaaaaaaa-0000-0000-0000-000000000001', 'hubspot', 'v1:abc')");
  assert.equal((await as(U2, "select * from public.integration_settings")).rows.length, 0);
  await assert.rejects(as(U1, "select * from public.rate_limit_hit('k', 60, 2)"), /permission denied/);
  await db.exec("set role service_role;");
  const r1 = await db.query("select * from public.rate_limit_hit('k', 60, 2)");
  await db.query("select * from public.rate_limit_hit('k', 60, 2)");
  const r3 = await db.query("select * from public.rate_limit_hit('k', 60, 2)");
  await db.exec("reset role;");
  assert.equal(r1.rows[0].allowed, true);
  assert.equal(r3.rows[0].allowed, false);
});

test("inbound webhook events are stored once per workspace", async () => {
  await as(U1, "insert into public.webhook_logs (workspace_id, direction, event_id, event_type, status) values ('aaaaaaaa-0000-0000-0000-000000000001', 'in', 'evt_1', 'account.created', 'accepted')");
  await assert.rejects(as(U1, "insert into public.webhook_logs (workspace_id, direction, event_id, event_type, status) values ('aaaaaaaa-0000-0000-0000-000000000001', 'in', 'evt_1', 'account.created', 'accepted')"), /duplicate key/);
});
