// V3 features in signed-in mode, against the fake Supabase (real migrations in embedded Postgres,
// RLS enforced): distributed rate limiting, usage and evaluation isolation, stage history,
// encrypted integration secrets, signed inbound webhooks with database replay protection, weekly report.
import test from "node:test";
import assert from "node:assert/strict";
import { createFakeSupabase } from "./fakeSupabase.mjs";
import authApi from "../api/auth.js";
import dataApi from "../api/data.js";
import usageApi from "../api/usage.js";
import webhooksApi from "../api/webhooks.js";
import integrations from "../api/integrations.js";
import { hit, resetLimits } from "../lib/guard.js";
import { record } from "../lib/usage.js";
import { sign } from "../lib/webhooks.js";
import { encrypt } from "../lib/crypto.js";
import { fakeRes } from "./helpers.mjs";

let fake;
const hsWrites = [];
// Minimal HubSpot stand-in for the automation sync test.
async function hubspot(url, init) {
  const u = new URL(url), body = init.body ? JSON.parse(init.body) : null, j = (status, x) => new Response(JSON.stringify(x), { status, headers: { "content-type": "application/json" } });
  if (init.headers && init.headers.authorization !== "Bearer pat-secret-value") return j(401, { message: "bad token" });
  if (u.pathname.startsWith("/crm/v3/properties/")) return j(200, { results: ["name", "domain", "website", "description", "email", "firstname", "lastname"].map((name) => ({ name })) });
  if (u.pathname.endsWith("/search")) return j(200, { results: [] });
  if (["POST", "PATCH"].includes(init.method)) { hsWrites.push([init.method, u.pathname, body]); return j(201, { id: "hs-" + hsWrites.length }); }
  return j(200, {});
}
const env = { ...process.env };
const realFetch = globalThis.fetch;
test.before(async () => {
  fake = await createFakeSupabase();
  Object.assign(process.env, { SUPABASE_URL: "http://fake.supabase", SUPABASE_ANON_KEY: "anon-key", SUPABASE_SERVICE_ROLE_KEY: "service-key", SESSION_SECRET: "y".repeat(40), INTEGRATION_ENC_KEY: "z".repeat(40), NODE_ENV: "test" });
  delete process.env.ACCESS_CODE; delete process.env.HUBSPOT_TOKEN; delete process.env.PUBLIC_DEMO;
  globalThis.fetch = (url, init) => (String(url).startsWith("http://fake.supabase") ? fake.fetchImpl(String(url).replace("http://fake.supabase", ""), init) : String(url).startsWith("https://api.hubapi.com/") ? hubspot(String(url), init || {}) : Promise.reject(new Error("no network in tests")));
});
test.after(() => { process.env = env; globalThis.fetch = realFetch; });
test.afterEach(() => resetLimits());

const req = (method, { body, cookie, headers = {}, url = "/api/x" } = {}) => ({ method, url, body, headers: Object.assign({ "x-pb-client": "1" }, cookie ? { cookie } : {}, headers), socket: { remoteAddress: "10.1.0." + Math.floor(Math.random() * 200) } });
const cookieOf = (res) => String(res.headers["set-cookie"] || "").split(";")[0];
async function call(h, r) { const res = fakeRes(); await h(r, res); return res; }
async function user(email) {
  const r = await call(authApi, req("POST", { body: { action: "signup", email, password: "password-123456" } }));
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  return { cookie: cookieOf(r), ws: r.body.workspaces[0].id, id: r.body.user.id };
}
let A, B;
test("setup two users", async () => { A = await user("a3@example.com"); B = await user("b3@example.com"); });

test("rate limits are shared through Postgres when the service role is configured", async () => {
  const k = "rl:test:" + Date.now();
  assert.equal((await hit(k, 60, 2)).allowed, true);
  assert.equal((await hit(k, 60, 2)).allowed, true);
  const third = await hit(k, 60, 2);
  assert.equal(third.allowed, false);
  resetLimits(); // clears only in-memory buckets; the counter lives in the database
  assert.equal((await hit(k, 60, 2)).allowed, false, "a second server instance would see the same count");
  const rows = await fake.pg.query("select count(*)::int n from public.rate_limits where key = $1", [k]);
  assert.equal(rows.rows[0].n, 1);
});

test("usage logs, prices and evaluation records stay in their workspace", async () => {
  await record({ mode: "user", workspaceId: A.ws, token: null, user: { id: A.id } }, { provider: "anthropic", model: "m", operation: "research", input_tokens: 5, status: "ok" }).catch(() => {});
  const p = await call(usageApi, req("POST", { cookie: A.cookie, body: { action: "price_save", price: { provider: "anthropic", model: "m", input: 3, output: 15, effectiveFrom: "2026-01-01", sourceUrl: "https://example.com/pricing" } } }));
  assert.equal(p.statusCode, 200, JSON.stringify(p.body));
  assert.equal(p.body.persistent, true);
  const e = await call(usageApi, req("POST", { cookie: A.cookie, body: { action: "eval_save", records: [{ dataset: "real-1", taskId: "t1", field: "identity", verdict: "correct" }, { dataset: "real-1", taskId: "t1", field: "_run", researchSeconds: 60, metrics: { citationAccuracy: 1 } }] } }));
  assert.equal(e.body.saved, 2);
  const get = (cookie, entity) => call(usageApi, req("GET", { cookie, url: `/api/usage?entity=${entity}` }));
  assert.equal((await get(A.cookie, "prices")).body.records.length, 1);
  const ev = (await get(A.cookie, "evaluations")).body.records;
  assert.equal(ev.length, 2); assert.equal(ev.find((r) => r.field === "_run").citationAccuracy, 1);
  assert.equal((await get(B.cookie, "prices")).body.records.length, 0, "workspace B sees none of A's prices");
  assert.equal((await get(B.cookie, "evaluations")).body.records.length, 0);
  const steal = await call(usageApi, req("GET", { cookie: B.cookie, url: "/api/usage?entity=prices", headers: { "x-workspace-id": A.ws } }));
  assert.equal(steal.statusCode, 403);
});

test("stage changes are recorded with timestamps", async () => {
  const save = (stage) => call(dataApi, req("POST", { cookie: A.cookie, body: { action: "upsert", entity: "companies", records: [{ id: "st1", company: "Stage Co", website: "stageco.test", stage }] } }));
  await save("New"); await save("In sequence"); await save("Meeting");
  const h = await fake.pg.query("select from_stage, to_stage from public.stage_history h join public.companies c on c.id = h.company_id where c.client_id = 'st1' order by h.changed_at, h.id");
  assert.deepEqual(h.rows.map((r) => r.to_stage), ["New", "In sequence", "Meeting"]);
});

test("research results get relational copies: run, evidence, scorecard, sequence", async () => {
  const brief = { read: "Work it", model: "m", claims: [{ id: "C1", type: "fact", text: "Seats 500", status: "verified", evidence: [{ source: "W1", url: "https://x.test/", title: "Home", quote: "Seats 500", matched: true }] }, { id: "C2", type: "inference", text: "Likely busy", status: "inference", evidence: [] }], assessments: [{ criterion: "Size", assessment: "strong", evidenceType: "verified", claim_ids: ["C1"] }], sequence: [{ day: 1, channel: "email", subject: "hi", body: "b" }], sources: [] };
  const rec = { id: "rs1", company: "Research Co", website: "researchco.test", stage: "Researched", brief, researchedAt: Date.parse("2026-11-30T10:00:00Z"), _scores: { fit: 77, intent: 20, coverage: 65, rec: "research" } };
  for (let i = 0; i < 2; i++) await call(dataApi, req("POST", { cookie: A.cookie, body: { action: "upsert", entity: "companies", records: [rec] } }));
  const q = async (sql) => (await fake.pg.query(sql)).rows[0].n;
  assert.equal(await q("select count(*)::int n from public.research_runs r join public.companies c on c.id = r.company_id where c.client_id = 'rs1'"), 1, "saved once per research time");
  assert.equal(await q("select count(*)::int n from public.evidence e join public.research_runs r on r.id = e.research_run_id join public.companies c on c.id = r.company_id where c.client_id = 'rs1'"), 2);
  assert.equal(await q("select s.icp_fit n from public.scorecards s join public.companies c on c.id = s.company_id where c.client_id = 'rs1'"), 77);
  assert.equal(await q("select count(*)::int n from public.sequences s join public.companies c on c.id = s.company_id where c.client_id = 'rs1'"), 1);
});

test("HubSpot tokens are stored encrypted, scoped to the workspace and never returned", async () => {
  const s = await call(integrations, req("POST", { cookie: A.cookie, body: { action: "hubspot_save", token: "pat-secret-value" } }));
  assert.equal(s.statusCode, 200, JSON.stringify(s.body));
  const row = await fake.pg.query("select secret_ciphertext from public.integration_settings where provider = 'hubspot'");
  assert.ok(row.rows[0].secret_ciphertext.startsWith("v1:") && !row.rows[0].secret_ciphertext.includes("pat-secret"));
  const st = await call(integrations, req("POST", { cookie: A.cookie, body: { action: "status" } }));
  assert.equal(st.body.hubspot.configured, true);
  assert.ok(!JSON.stringify(st.body).includes("pat-secret"), "the token never goes back to the browser");
  const other = await call(integrations, req("POST", { cookie: B.cookie, body: { action: "status" } }));
  assert.equal(other.body.hubspot.configured, false);
});

test("signed inbound webhook creates an account once per event id; wrong secret refused", async () => {
  await fake.pg.query("insert into public.integration_settings (workspace_id, provider, secret_ciphertext) values ($1, 'n8n', $2)", [A.ws, encrypt("n8n-secret")]);
  const body = JSON.stringify({ type: "account.created", data: { company: "Hook Co", website: "hookco.test", source: "n8n" } });
  const inb = (secret, id, ws = A.ws) => call(webhooksApi, { method: "POST", url: "/api/webhooks?inbound=1", body, headers: { "x-pb-signature": sign(secret, body), "x-pb-event-id": id, "x-pb-workspace": ws } });
  assert.equal((await inb("wrong", "evt_inbound_1")).statusCode, 401);
  assert.equal((await inb("n8n-secret", "evt_inbound_1", B.ws)).statusCode, 401, "another workspace's secret doesn't match");
  const ok = await inb("n8n-secret", "evt_inbound_1");
  assert.equal(ok.body.created, true, JSON.stringify(ok.body));
  assert.equal((await inb("n8n-secret", "evt_inbound_1")).body.status, "duplicate");
  const n = await fake.pg.query("select count(*)::int n from public.companies where workspace_id = $1 and name = 'Hook Co'", [A.ws]);
  assert.equal(n.rows[0].n, 1);
  const g = await call(dataApi, req("GET", { cookie: B.cookie, url: "/api/data?entity=companies" }));
  assert.ok(!g.body.records.some((r) => r.company === "Hook Co"));
});

test("n8n-approved CRM sync: needs an approver, writes once, recorded in history", async () => {
  const send = (data, id) => { const body = JSON.stringify({ type: "crm.sync.request", data }); return call(webhooksApi, { method: "POST", url: "/api/webhooks?inbound=1", body, headers: { "x-pb-signature": sign("n8n-secret", body), "x-pb-event-id": id, "x-pb-workspace": A.ws } }); };
  const noApprover = await send({ companyId: "rs1" }, "evt_crm_00001");
  assert.equal(noApprover.body.code, "approval_required");
  assert.equal(hsWrites.length, 0);
  const ok = await send({ companyId: "rs1", approvedBy: "Sam" }, "evt_crm_00002");
  assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.status, "succeeded");
  assert.ok(hsWrites.some(([m, p, b]) => m === "POST" && p === "/crm/v3/objects/companies" && b.properties.domain === "researchco.test"));
  const again = await send({ companyId: "rs1", approvedBy: "Sam" }, "evt_crm_00002");
  assert.equal(again.body.status, "duplicate");
  const runs = await fake.pg.query("select summary from public.crm_sync_runs where workspace_id = $1 and mode = 'write' order by started_at desc limit 1", [A.ws]);
  assert.equal(runs.rows[0].summary.approvedBy, "Sam");
  assert.equal(runs.rows[0].summary.via, "n8n");
  assert.equal((await send({ companyId: "nope", approvedBy: "Sam" }, "evt_crm_00003")).statusCode, 404);
});

test("weekly report computes from stored activities only", async () => {
  await call(dataApi, req("POST", { cookie: A.cookie, body: { action: "upsert", entity: "companies", records: [{ id: "wk1", company: "Week Co", website: "weekco.test", stage: "Replied", variant: "A", outreach: { history: [{ id: "o1", at: Date.now() - 864e5, channel: "email", type: "Email sent", outcome: "sent" }, { id: "o2", at: Date.now() - 3600e3, channel: "email", type: "Reply received", outcome: "replied" }] }, _scores: { fit: 82, rec: "prioritize" } }] } }));
  const body = JSON.stringify({ type: "report.weekly", data: { days: 7 } });
  const r = await call(webhooksApi, { method: "POST", url: "/api/webhooks?inbound=1", body, headers: { "x-pb-signature": sign("n8n-secret", body), "x-pb-event-id": "evt_week_0001", "x-pb-workspace": A.ws } });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal(r.body.lastPeriod.outreachVolume, 1);
  assert.equal(r.body.lastPeriod.replyRate, 1);
  assert.ok(r.body.pipeline.totalAccounts >= 2);
});
