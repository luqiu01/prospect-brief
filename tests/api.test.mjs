// API handlers, including the features that existed before discovery (research, batch, health).
import test from "node:test";
import assert from "node:assert/strict";
import discover from "../api/discover.js";
import research from "../api/research.js";
import batch from "../api/batch.js";
import health from "../api/health.js";
import http from "node:http";
import { fakeReq, fakeRes, scriptedFetch } from "./helpers.mjs";
import { resetLimits } from "../lib/guard.js";

const env = { ...process.env };
test.afterEach(() => { process.env = { ...env }; globalThis.fetch = realFetch; resetLimits(); });
const realFetch = globalThis.fetch;

test("discover: demo mode works without any keys and is labeled", async () => {
  delete process.env.APOLLO_API_KEY; delete process.env.ANTHROPIC_API_KEY;
  const res = fakeRes();
  await discover(fakeReq({ provider: "demo", filters: { perPage: 10 }, page: 2 }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.demo, true);
  assert.equal(res.body.pagination.page, 2);
});

test("discover: unconfigured Apollo is an error and never falls back to demo", async () => {
  delete process.env.APOLLO_API_KEY;
  const res = fakeRes();
  await discover(fakeReq({ provider: "apollo", filters: {} }), res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.code, "provider_unconfigured");
  assert.equal(res.body.records, undefined);
  assert.equal(res.body.demo, undefined);
});

test("discover: rate limit passes through with Retry-After", async () => {
  process.env.APOLLO_API_KEY = "k";
  const fetchImpl = scriptedFetch(async () => ({ status: 429, headers: { "retry-after": "30" }, json: {} }));
  const res = fakeRes();
  await discover(fakeReq({ provider: "apollo", filters: {} }), res, { apollo: { key: "k", fetchImpl } });
  assert.equal(res.statusCode, 429);
  assert.equal(res.headers["retry-after"], "30");
  assert.equal(res.body.code, "rate_limited");
  assert.equal(res.body.retryAfter, 30);
});

test("discover: access code, method and provider checks", async () => {
  process.env.ACCESS_CODE = "secret";
  let res = fakeRes();
  await discover(fakeReq({ provider: "demo" }), res);
  assert.equal(res.statusCode, 401);
  res = fakeRes();
  await discover(fakeReq({ provider: "demo" }, { "x-access-code": "secret" }), res);
  assert.equal(res.statusCode, 200);
  res = fakeRes();
  await discover(fakeReq({ provider: "nope" }, { "x-access-code": "secret" }), res);
  assert.equal(res.statusCode, 400);
  res = fakeRes();
  await discover(fakeReq(null, {}, "GET"), res);
  assert.equal(res.statusCode, 405);
});

test("health reports capabilities but never key values", async () => {
  process.env.APOLLO_API_KEY = "apollo-secret-123"; process.env.ANTHROPIC_API_KEY = "sk-secret-456";
  const res = fakeRes();
  health(fakeReq(null, {}, "GET"), res);
  assert.equal(res.body.discovery.apollo, true);
  assert.equal(res.body.discovery.web, true);
  assert.ok(!res.raw.includes("secret"));
});

// ---- existing features ----
test("research: reads the site, searches news, checks quotes, returns v3 research", async () => {
  process.env.ANTHROPIC_API_KEY = "k"; process.env.TEST_ALLOW_PRIVATE_NET = "127.0.0.1";
  const site = await new Promise((r) => { const s = http.createServer((q, a) => { a.writeHead(200, { "content-type": "text/html" }); a.end("<html><title>Jade</title><body>Seated banquets up to 500 guests.</body></html>"); }).listen(0, "127.0.0.1", () => r(s)); });
  let calls = 0;
  globalThis.fetch = scriptedFetch(async (url, init) => {
    const body = JSON.parse(init.body);
    calls++;
    if (body.tools) return { json: { content: [{ type: "web_search_tool_result", content: [{ url: "https://news.example.com/x", title: "News", page_age: "October 2026" }] }, { type: "text", text: "Opened a second ballroom.", citations: [{ url: "https://news.example.com/x", title: "News", cited_text: "Jade opened a second ballroom in October 2026." }] }] } };
    assert.match(body.messages[0].content, /UNTRUSTED/);
    return { json: { content: [{ type: "text", text: JSON.stringify({ claims: [{ id: "C1", type: "fact", text: "Seats 500", evidence: [{ source: "W1", quote: "Seated banquets up to 500 guests" }] }, { id: "C2", type: "fact", text: "Second ballroom", evidence: [{ source: "N1", quote: "opened a second ballroom" }] }], assessments: [{ criterion: "Typical guest count", assessment: "strong", claim_ids: ["C1"] }], signals: [{ type: "expansion", when: "2026-10", signal: "Second ballroom", observed: true, claim_ids: ["C2"] }] }) }] } };
  });
  const res = fakeRes();
  await research(fakeReq({ input: { company: "Jade", website: `http://127.0.0.1:${site.address().port}` } }), res);
  site.close();
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(calls, 2, "news search, then extraction");
  const b = res.body.brief;
  assert.equal(b.v, 3);
  assert.deepEqual(b.sources.map((s) => s.id), ["W1", "N1"]);
  assert.deepEqual(b.claims.map((c) => c.status), ["verified", "verified"]);
  assert.equal(b.assessments.find((x) => x.criterion === "Typical guest count").evidenceType, "verified");
  assert.equal(b.signals[0].observed, true);
});

test("research: company is required", async () => {
  process.env.ANTHROPIC_API_KEY = "k";
  const res = fakeRes();
  await research(fakeReq({ input: {} }), res);
  assert.equal(res.statusCode, 400);
});

test("batch: scores with the shared engine, reports skipped rows as missing", async () => {
  process.env.ANTHROPIC_API_KEY = "k";
  globalThis.fetch = scriptedFetch(async (url) => {
    if (url.includes("/v1/messages")) return { json: { content: [{ type: "text", text: JSON.stringify([{ row_id: "1", one_liner: "A co", criteria: [{ criterion: "Seated events per month", assessment: "strong", basis: "notes" }, { criterion: "Typical guest count", assessment: "strong", basis: "notes" }, { criterion: "Who does seating today", assessment: "partial", basis: "inference" }], signals: [], opener: "Hi", opener_basis: "inference" }]) }] } };
    return { status: 404, json: {} };
  });
  const res = fakeRes();
  await batch(fakeReq({ rows: [{ row_id: "1", company: "A", notes: "x" }, { row_id: "2", company: "B" }] }), res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const r = res.body.results[0];
  assert.equal(typeof r.fit_score, "number");
  assert.equal(r.intent, 0);
  assert.equal(r.opener, "", "openers without a stated fact are dropped");
  assert.deepEqual(res.body.missing, ["2"]);
});
