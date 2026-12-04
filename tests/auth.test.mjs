// Sign-in, sessions, workspace isolation and persistence through the real API handlers,
// against a fake Supabase that runs the real migration in embedded Postgres.
import test from "node:test";
import assert from "node:assert/strict";
import { createFakeSupabase } from "./fakeSupabase.mjs";
import authApi from "../api/auth.js";
import dataApi from "../api/data.js";
import researchApi from "../api/research.js";
import { resetLimits } from "../lib/guard.js";
import { fakeRes } from "./helpers.mjs";

let fake;
const env = { ...process.env };
const realFetch = globalThis.fetch;
test.before(async () => {
  fake = await createFakeSupabase();
  Object.assign(process.env, { SUPABASE_URL: "http://fake.supabase", SUPABASE_ANON_KEY: "anon-key", SESSION_SECRET: "x".repeat(40), NODE_ENV: "test" });
  delete process.env.ACCESS_CODE; delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  globalThis.fetch = (url, init) => (String(url).startsWith("http://fake.supabase") ? fake.fetchImpl(String(url).replace("http://fake.supabase", ""), init) : realFetch(url, init));
});
test.after(() => { process.env = env; globalThis.fetch = realFetch; });
test.afterEach(() => resetLimits());

const req = (method, { body, cookie, headers = {}, url = "/api/x" } = {}) => ({ method, url, body, headers: Object.assign({ "x-pb-client": "1" }, cookie ? { cookie } : {}, headers), socket: { remoteAddress: "10.0.0." + Math.floor(Math.random() * 200) } });
const cookieOf = (res) => String(res.headers["set-cookie"] || "").split(";")[0];
async function call(h, r) { const res = fakeRes(); await h(r, res); return res; }

let A, B, wsA;
test("sign up creates a session cookie and a workspace; tokens never reach the browser", async () => {
  const r = await call(authApi, req("POST", { body: { action: "signup", email: "a@example.com", password: "password-a-123" } }));
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  A = cookieOf(r);
  assert.match(r.headers["set-cookie"], /HttpOnly/);
  assert.match(r.headers["set-cookie"], /SameSite=Lax/);
  assert.ok(!r.raw.includes("at-") && !r.raw.includes("rt-"), "access and refresh tokens are not in the response body");
  assert.equal(r.body.workspaces.length, 1);
  wsA = r.body.workspaces[0].id;
  const s = await call(authApi, req("GET", { cookie: A }));
  assert.equal(s.body.user.email, "a@example.com");
});

test("wrong password and missing CSRF header are refused", async () => {
  const bad = await call(authApi, req("POST", { body: { action: "login", email: "a@example.com", password: "nope-nope-nope" } }));
  assert.equal(bad.statusCode, 400);
  assert.match(bad.body.error, /Invalid login|Wrong email/);
  const noHdr = await call(authApi, { method: "POST", url: "/api/auth", headers: {}, body: { action: "login" } });
  assert.equal(noHdr.statusCode, 403);
});

test("data persists to the workspace, with relational copies for contacts and activities", async () => {
  const account = { id: "lq1", company: "Acme", website: "https://www.acme.com", stage: "Researched", contacts: [{ key: "a:p1", name: "Dana", email: "Dana@acme.com", apolloId: "p1", committeeRole: "Champion" }], outreach: { history: [{ id: "h1", at: Date.now(), channel: "email", type: "Email sent", outcome: "replied" }] }, _scores: { fit: 80, intent: 40, coverage: 70, rec: "prioritize" } };
  const w = await call(dataApi, req("POST", { cookie: A, body: { action: "upsert", entity: "companies", records: [account, { id: "s1", company: "Sample", sample: true }] } }));
  assert.equal(w.statusCode, 200, JSON.stringify(w.body));
  assert.deepEqual(w.body.companies.map((x) => x.status), ["saved", "skipped"], "sample/demo records are kept out");
  const g = await call(dataApi, req("GET", { cookie: A, url: "/api/data?entity=companies" }));
  assert.equal(g.body.records.length, 1);
  assert.equal(g.body.records[0].company, "Acme");
  const rows = await fake.pg.query("select c.domain, c.icp_fit, (select count(*)::int from public.contacts k where k.company_id = c.id) n, (select count(*)::int from public.activities x where x.company_id = c.id) acts from public.companies c");
  assert.deepEqual(rows.rows[0], { domain: "acme.com", icp_fit: 80, n: 1, acts: 1 });
  const dup = await call(dataApi, req("POST", { cookie: A, body: { action: "upsert", entity: "companies", records: [{ id: "lq2", company: "Acme again", website: "acme.com" }] } }));
  assert.equal(dup.body.companies[0].status, "failed", "one company per domain per workspace");
});

test("another user sees nothing and can't use the first user's workspace", async () => {
  const r = await call(authApi, req("POST", { body: { action: "signup", email: "b@example.com", password: "password-b-123" } }));
  B = cookieOf(r);
  const g = await call(dataApi, req("GET", { cookie: B, url: "/api/data?entity=companies" }));
  assert.equal(g.body.records.length, 0);
  const steal = await call(dataApi, req("GET", { cookie: B, url: "/api/data?entity=companies", headers: { "x-workspace-id": wsA } }));
  assert.equal(steal.statusCode, 403);
});

test("importing browser data needs explicit confirmation", async () => {
  const no = await call(dataApi, req("POST", { cookie: B, body: { action: "import", accounts: [{ id: "x1", company: "Imported" }] } }));
  assert.equal(no.statusCode, 400);
  const yes = await call(dataApi, req("POST", { cookie: B, body: { action: "import", confirm: true, accounts: [{ id: "x1", company: "Imported" }], playbooks: [{ id: "pb1", name: "Mine", status: "active", version: 2, history: [{ version: 1, data: { name: "Mine" } }] }] } }));
  assert.equal(yes.body.companies[0].status, "saved");
  assert.equal(yes.body.playbooks[0].status, "saved");
  const v = await fake.pg.query("select count(*)::int n from public.playbook_versions");
  assert.equal(v.rows[0].n, 1);
});

test("paid endpoints need a session in multi-user mode; logout ends it", async () => {
  const anon = await call(researchApi, { method: "POST", url: "/api/research", headers: { "x-pb-client": "1" }, body: { input: { company: "X" } }, socket: { remoteAddress: "1.1.1.1" } });
  assert.equal(anon.statusCode, 401);
  assert.equal(anon.body.code, "auth_required");
  const out = await call(authApi, req("POST", { cookie: A, body: { action: "logout" } }));
  assert.match(out.headers["set-cookie"], /Max-Age=0/);
});
