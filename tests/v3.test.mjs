// V3 features in single-user mode: HubSpot dry run and approved sync, webhooks (signatures, replay,
// retries, n8n compatibility), usage tracking and cost, ROI, pipeline/A-B metrics, evaluation, demo isolation.
// Everything runs against scripted fetches. No live service is called.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { fakeReq, fakeRes, scriptedFetch } from "./helpers.mjs";
import { resetLimits } from "../lib/guard.js";
import integrations from "../api/integrations.js";
import webhooksApi from "../api/webhooks.js";
import usageApi, { cleanPrice } from "../api/usage.js";
import research from "../api/research.js";
import { planSync, applyPlan, DEFAULT_MAPPING } from "../lib/providers/hubspot.js";
import { sign, verify, deliver, rememberEvent, validateDestination } from "../lib/webhooks.js";
import { costOf, summarizeUsage, roi, priceFor } from "../lib/costs.js";
import { record, memUsage, tracker } from "../lib/usage.js";
import { ask } from "../lib/anthropic.js";
import { pipelineMetrics, abTest } from "../lib/metrics.js";
import { autoVerdicts, extract, summarizeEval, reportMarkdown, citationStats } from "../lib/eval.js";

const env = { ...process.env };
const realFetch = globalThis.fetch;
test.beforeEach(() => { process.env.NODE_ENV = "test"; delete process.env.ACCESS_CODE; delete process.env.SUPABASE_URL; delete process.env.PUBLIC_DEMO; });
test.afterEach(() => { process.env = { ...env }; globalThis.fetch = realFetch; resetLimits(); });
const call = async (h, body, headers = {}, extra = {}) => { const res = fakeRes(); await h(Object.assign(fakeReq(body, Object.assign({ "x-pb-client": "1" }, headers)), extra), res, extra.deps); return res; };

/* ---------- HubSpot ---------- */
function hubspotMock({ dupDomain = "dup.test", existing = {}, failCreate = false } = {}) {
  return scriptedFetch((url, init) => {
    const u = new URL(url), b = init.body ? JSON.parse(init.body) : null;
    if (u.pathname.startsWith("/crm/v3/properties/")) return { json: { results: (u.pathname.endsWith("companies") ? ["name", "domain", "website", "description"] : ["email", "firstname", "lastname", "jobtitle", "company"]).map((name) => ({ name })) } };
    if (u.pathname.endsWith("/search")) {
      const v = b.filterGroups[0].filters[0].value;
      if (v === dupDomain) return { json: { results: [{ id: "1", properties: {} }, { id: "2", properties: {} }] } };
      return { json: { results: existing[v] ? [existing[v]] : [] } };
    }
    if (init.method === "POST" && u.pathname === "/crm/v3/objects/companies") return failCreate ? { status: 400, json: { message: "Property values were not valid" } } : { status: 201, json: { id: "new-co" } };
    if (init.method === "POST" && u.pathname === "/crm/v3/objects/contacts") return { status: 201, json: { id: "new-ct" } };
    if (init.method === "PATCH") return { json: { id: u.pathname.split("/").pop() } };
    if (init.method === "PUT") return { json: {} };
    return { status: 404, json: {} };
  });
}

test("hubspot dry run: duplicates skipped, missing custom properties listed, filled fields kept", async () => {
  const f = hubspotMock({ existing: { "keep.test": { id: "c9", properties: { name: "Keep Co", domain: "keep.test", description: "Written by a rep" } } } });
  const plan = await planSync({ companies: [
    { key: "a", name: "New Co", domain: "new.test", summary: "Venue", icpFit: 80 },
    { key: "b", name: "Dup", domain: "dup.test" },
    { key: "c", name: "Keep Co", domain: "keep.test", summary: "AI summary" },
    { key: "d", name: "No domain" },
  ] }, { token: "t", fetchImpl: f });
  const by = Object.fromEntries(plan.items.map((i) => [i.key, i]));
  assert.equal(by.a.action, "create");
  assert.ok(by.a.skippedFields.some((s) => /prospect_icp_fit \(not in your HubSpot\)/.test(s)), "custom property not assumed to exist");
  assert.equal(by.b.action, "skip");
  assert.match(by.b.reason, /2 HubSpot companies/);
  assert.equal(by.c.action, "unchanged", "a rep's description is not overwritten");
  assert.ok(by.c.skippedFields.some((s) => /description \(already set\)/.test(s)));
  assert.equal(by.d.action, "skip");
  assert.equal(f.calls.filter((c) => ["POST", "PATCH", "PUT"].includes(c.init.method) && !c.url.endsWith("/search")).length, 0, "dry run writes nothing");
});

test("hubspot apply: partial failure is reported per record", async () => {
  const plan = { items: [{ kind: "company", key: "a", action: "create", properties: { name: "A" } }, { kind: "contact", key: "p", companyKey: "a", action: "create", properties: { email: "p@a.test" } }] };
  const ok = await applyPlan(plan, { token: "t", fetchImpl: hubspotMock() });
  assert.equal(ok.status, "succeeded");
  assert.ok(ok.results.some((r) => r.kind === "association" && r.status === "associated"));
  const part = await applyPlan(plan, { token: "t", fetchImpl: hubspotMock({ failCreate: true }) });
  assert.equal(part.status, "partial");
  assert.equal(part.results.find((r) => r.key === "a").status, "failed");
  assert.equal(part.results.find((r) => r.key === "p").status, "created");
});

test("hubspot API: writes need an approved, unmodified preview", async () => {
  process.env.HUBSPOT_TOKEN = "hs-test"; process.env.ANTHROPIC_API_KEY = "k";
  const deps = { fetchImpl: hubspotMock() };
  const plan = await call(integrations, { action: "hubspot_plan", companies: [{ key: "a", name: "New Co", domain: "new.test" }] }, {}, { deps });
  assert.equal(plan.statusCode, 200, JSON.stringify(plan.body));
  const approval = plan.body.approval; const p = { items: plan.body.items, summary: plan.body.summary };
  const noApprove = await call(integrations, { action: "hubspot_apply", plan: p, approval }, {}, { deps });
  assert.equal(noApprove.body.code, "approval_required");
  const tampered = JSON.parse(JSON.stringify(p)); tampered.items[0].properties.name = "Other Co";
  const bad = await call(integrations, { action: "hubspot_apply", approved: true, plan: tampered, approval }, {}, { deps });
  assert.equal(bad.body.code, "plan_mismatch");
  const good = await call(integrations, { action: "hubspot_apply", approved: true, plan: p, approval }, {}, { deps });
  assert.equal(good.statusCode, 200);
  assert.equal(good.body.status, "succeeded");
  const hist = await call(integrations, { action: "hubspot_history" });
  assert.deepEqual(hist.body.runs.slice(0, 2).map((r) => r.mode), ["write", "dry_run"]);
});

/* ---------- Webhooks ---------- */
test("webhook signatures: valid, stale, tampered", () => {
  const body = JSON.stringify({ a: 1 });
  const h = sign("s3cret", body);
  assert.equal(verify("s3cret", h, body).ok, true);
  assert.equal(verify("s3cret", h, body + " ").reason, "bad_signature");
  assert.equal(verify("other", h, body).reason, "bad_signature");
  assert.equal(verify("s3cret", sign("s3cret", body, Math.floor(Date.now() / 1000) - 600), body).reason, "stale");
  assert.equal(verify(null, h, body).reason, "no_secret");
});

test("webhook destinations must be public https", () => {
  process.env.NODE_ENV = "production";
  assert.ok(validateDestination("https://localhost/x"));
  assert.ok(validateDestination("https://10.1.2.3/x"));
  assert.ok(validateDestination("http://example.com/x"));
  assert.ok(validateDestination("https://127.0.0.1/x"));
  assert.equal(validateDestination("https://hooks.example.com/x"), null);
});

test("webhook delivery retries server errors but not client errors", async () => {
  let n = 0;
  const flaky = scriptedFetch(() => (++n < 3 ? { status: 503, json: {} } : { status: 200, json: {} }));
  const r = await deliver({ url: "https://hooks.example.com/a", secret: "s" }, { id: "evt_1", type: "ping" }, { fetchImpl: flaky, sleep: async () => {} });
  assert.equal(r.status, "delivered"); assert.equal(r.attempts, 3);
  const sig = flaky.calls[0].init.headers["x-pb-signature"];
  assert.equal(verify("s", sig, flaky.calls[0].init.body).ok, true, "outbound payload is signed");
  const four = scriptedFetch(() => ({ status: 410, json: {} }));
  const r2 = await deliver({ url: "https://hooks.example.com/a", secret: "s" }, { id: "evt_2", type: "ping" }, { fetchImpl: four, sleep: async () => {} });
  assert.equal(r2.status, "failed"); assert.equal(four.calls.length, 1);
});

test("inbound webhook: signature required, replays ignored", async () => {
  process.env.WEBHOOK_INBOUND_SECRET = "inbound-secret";
  const body = JSON.stringify({ type: "account.created", data: { company: "Acme" } });
  const req = (sig, id) => Object.assign(fakeReq(body, { "x-pb-signature": sig, "x-pb-event-id": id }), { url: "/api/webhooks?inbound=1" });
  let res = fakeRes(); await webhooksApi(req("t=1,v1=00", "evt_abcdefgh"), res);
  assert.equal(res.statusCode, 401);
  res = fakeRes(); await webhooksApi(req(sign("inbound-secret", body), "evt_abcdefgh"), res);
  assert.equal(res.body.status, "accepted");
  res = fakeRes(); await webhooksApi(req(sign("inbound-secret", body), "evt_abcdefgh"), res);
  assert.equal(res.body.status, "duplicate", "the same event id is processed once");
  assert.equal(await rememberEvent({}, "evt_zzzzzzzz", "x"), true);
  assert.equal(await rememberEvent({}, "evt_zzzzzzzz", "x"), false);
});

test("inbound weekly report needs a workspace database", async () => {
  process.env.WEBHOOK_INBOUND_SECRET = "inbound-secret";
  const body = JSON.stringify({ type: "report.weekly", data: {} });
  const res = fakeRes(); await webhooksApi(Object.assign(fakeReq(body, { "x-pb-signature": sign("inbound-secret", body), "x-pb-event-id": "evt_report01" }), { url: "/api/webhooks?inbound=1" }), res);
  assert.equal(res.statusCode, 409);
});

test("n8n workflows: JSON is well formed and the signature node accepts our signatures", async () => {
  for (const f of ["01-lead-qualification.json", "02-crm-automation.json", "03-weekly-gtm-report.json"]) {
    const w = JSON.parse(readFileSync(new URL("../n8n/" + f, import.meta.url), "utf8"));
    const names = new Set(w.nodes.map((n) => n.name));
    for (const [from, c] of Object.entries(w.connections)) { assert.ok(names.has(from)); for (const o of c.main) for (const x of o) assert.ok(names.has(x.node), `${f}: ${x.node}`); }
  }
  const wf = (f) => JSON.parse(readFileSync(new URL("../n8n/" + f, import.meta.url), "utf8"));
  const w = wf("02-crm-automation.json");
  const code = w.nodes.find((n) => n.name === "Verify signature").parameters.jsCode;
  const event = { id: "evt_x1", type: "research.completed", data: { company: "A", scores: { fit: 80 } } };
  const raw = JSON.stringify(event);
  const run = (headers, rawBody, store = {}) => vm.runInNewContext(`(async function(){ ${code} }).call(self)`, {
    require: (m) => (m === "crypto" ? require_crypto : null), $env: { PB_WEBHOOK_SECRET: "wsec" }, Buffer, Date, JSON, Number, Math, Object, String, Error,
    $input: { first: () => ({ json: { headers, body: event } }) }, $getWorkflowStaticData: () => store,
    self: { helpers: { getBinaryDataBuffer: async () => Buffer.from(rawBody) } },
  });
  const store = {};
  const out = await run({ "x-pb-signature": sign("wsec", raw) }, raw, store);
  assert.equal(out[0].json.id, "evt_x1");
  assert.equal((await run({ "x-pb-signature": sign("wsec", raw) }, raw, store)).length, 0, "n8n side drops replays too");
  await assert.rejects(run({ "x-pb-signature": sign("wrong", raw) }, raw, {}), /Bad signature/);
  // the signing node produces signatures our server accepts
  const signCode = wf("03-weekly-gtm-report.json").nodes.find((n) => n.name === "Sign report request").parameters.jsCode;
  const signed = vm.runInNewContext(`(function(){ ${signCode} })()`, { require: () => require_crypto, $env: { PB_INBOUND_SECRET: "isec" }, Date, JSON, Math, $input: { all: () => [{ json: { request: { type: "report.weekly", data: { days: 7 } } } }] } });
  assert.equal(verify("isec", signed[0].json.signature, signed[0].json.raw).ok, true);
  // lead form validation node
  const val = wf("01-lead-qualification.json").nodes.find((n) => n.name === "Validate lead").parameters.jsCode;
  const runVal = (body) => vm.runInNewContext(`(function(){ ${val} })()`, { String, $input: { first: () => ({ json: { body } }) } })[0].json;
  assert.equal(runVal({ company: "Acme", website: "https://www.Acme.com/about" }).lead.website, "acme.com");
  assert.equal(runVal({ company: "Acme", email: "jo@acme.io" }).lead.website, "acme.io", "domain from a work email");
  assert.equal(runVal({ website: "not a domain" }).errors.length, 2);
  // weekly metrics node: n/a instead of 0% when nothing was sent
  const calc = wf("03-weekly-gtm-report.json").nodes.find((n) => n.name === "Calculate metrics").parameters.jsCode;
  const rep = { status: "ok", period: { days: 7 }, newAccounts: 1, pipeline: { totalAccounts: 3, qualified: 1, counts: { meetings: 0, opportunities: 0 }, stageConversion: [{ from: "New", to: "Researched", reached: 3, advanced: 1 }] }, lastPeriod: { outreachVolume: 0, accountsContacted: 0, replyRate: null, meetingRate: null }, usage: { requests: 2, failed: 0, inputTokens: 10, outputTokens: 5, apolloCreditsEst: 0 } };
  const m = vm.runInNewContext(`(function(){ ${calc} })()`, { Math, JSON, Error, $input: { first: () => ({ json: { body: rep } }) } })[0].json.metrics;
  assert.equal(m.reply_rate, "n/a"); assert.equal(m.stage_conversion, "New→Researched: 1/3");
});
import * as require_crypto from "node:crypto";

/* ---------- Usage, cost, ROI ---------- */
test("ask() records model, tokens, searches, latency and retries for each call", async () => {
  process.env.ANTHROPIC_API_KEY = "k"; process.env.ANTHROPIC_MODEL = "test-model";
  let n = 0;
  globalThis.fetch = scriptedFetch(() => (++n === 1 ? { status: 529, json: { error: { type: "overloaded_error" } }, headers: { "retry-after": "0" } } : { json: { model: "test-model", content: [{ type: "text", text: "ok" }], usage: { input_tokens: 1200, output_tokens: 300, cache_read_input_tokens: 50, server_tool_use: { web_search_requests: 2 } } } }));
  const rows = [];
  const out = await ask("hi", { maxTokens: 10, track: async (u) => rows.push(u) });
  assert.equal(out.text, "ok");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].model, "test-model");
  assert.equal(rows[0].input_tokens, 1200); assert.equal(rows[0].output_tokens, 300); assert.equal(rows[0].web_searches, 2);
  assert.equal(rows[0].status, "ok"); assert.ok(rows[0].retries >= 1); assert.ok(rows[0].latency_ms >= 0);
});

test("usage records land in memory in single-user mode with operation and account", async () => {
  const before = memUsage().logs.length;
  await tracker(null, { operation: "research", researchType: "account", companyId: "acct1" })({ provider: "anthropic", model: "m", input_tokens: 10, output_tokens: 5, status: "ok" });
  await record(null, { provider: "apollo", operation: "discovery", apollo_credits_est: 3, status: "ok" });
  assert.equal(memUsage().logs.length, before + 2);
  assert.equal(memUsage().logs[1].company_client_id, "acct1");
});

test("cost: computed only from entered prices in force at the time; unpriced otherwise", () => {
  const prices = [{ provider: "anthropic", model: "m", input: 3, output: 15, webSearch: 10, effectiveFrom: "2026-01-01" }, { provider: "anthropic", model: "m", input: 1, output: 5, effectiveFrom: "2026-06-01" }];
  const early = { provider: "anthropic", model: "m", input_tokens: 1e6, output_tokens: 1e5, web_searches: 2, created_at: "2026-03-01T00:00:00Z" };
  assert.equal(costOf(early, prices), 3 + 1.5 + 0.02);
  assert.equal(priceFor(prices, "anthropic", "m", "2026-07-01").input, 1);
  assert.equal(costOf(Object.assign({}, early, { created_at: "2026-07-01T00:00:00Z" }), prices), null, "web search price missing in the newer row -> unpriced");
  assert.equal(costOf(Object.assign({}, early, { model: "other" }), prices), null);
  assert.equal(costOf(early, []), null);
  const s = summarizeUsage([early, Object.assign({}, early, { status: "error", model: "other" })].map((r) => Object.assign({ status: "ok", company_client_id: "a" }, r)), prices);
  assert.equal(s.unpricedRequests, 1);
  assert.equal(s.successRate, 0.5);
});

test("pricing table entries need a source URL and an effective date", () => {
  assert.match(cleanPrice({ provider: "anthropic", model: "m", input: 1 }).errors.join(" "), /Effective date.*https link/);
  assert.equal(cleanPrice({ provider: "anthropic", model: "m", input: 1, effectiveFrom: "2026-01-01", sourceUrl: "https://example.com" }).errors.length, 0);
});

test("usage API: prices saved and listed; logs filtered by date", async () => {
  const bad = await call(usageApi, { action: "price_save", price: { provider: "anthropic", model: "m" } });
  assert.equal(bad.statusCode, 400);
  const ok = await call(usageApi, { action: "price_save", price: { provider: "anthropic", model: "m", input: 2, effectiveFrom: "2026-01-01", sourceUrl: "https://example.com/p" } });
  assert.equal(ok.body.saved, true); assert.equal(ok.body.persistent, false);
  const list = fakeRes(); await usageApi(Object.assign(fakeReq(null, { "x-pb-client": "1" }, "GET"), { url: "/api/usage?entity=prices" }), list);
  assert.ok(list.body.records.some((p) => p.model === "m" && p.input === 2));
  const logs = fakeRes(); await usageApi(Object.assign(fakeReq(null, { "x-pb-client": "1" }, "GET"), { url: "/api/usage?entity=logs&from=2999-01-01T00:00:00Z" }), logs);
  assert.equal(logs.body.records.length, 0);
});

test("ROI uses only the inputs given", () => {
  const r = roi({ accounts: 100, manualMinutes: 30, aiMinutes: 2, reviewMinutes: 3, hourlyCost: 60, apiCost: 20, subscriptionCost: 30 });
  assert.equal(r.manualHours, 50); assert.equal(r.aiHours, 8.33); assert.equal(r.hoursSaved, 41.67);
  assert.equal(r.laborSaved, 2500); assert.equal(r.toolCost, 50); assert.equal(r.net, 2450); assert.equal(r.roiPct, 4900);
  assert.equal(roi({ accounts: 10, manualMinutes: 10, aiMinutes: 1, hourlyCost: 50 }).roiPct, null, "no cost entered -> no ROI percentage");
});

/* ---------- Pipeline metrics and A/B ---------- */
test("pipeline metrics come from logged activity; demo and sample rows excluded", () => {
  const now = Date.parse("2026-12-01T00:00:00Z"), d = 864e5;
  const rows = [
    { id: "a", stage: "Meeting", rec: "prioritize", fit: 80, leadSource: "apollo", campaign: "Q4", stageHistory: [{ to: "New", at: now - 10 * d }, { to: "In sequence", at: now - 8 * d }, { to: "Meeting", at: now - 2 * d }], activities: [{ type: "Email sent", outcome: "sent", at: now - 8 * d, variant: "A", contactKey: "x" }, { type: "Reply received", outcome: "positive reply", at: now - 5 * d, variant: "A", contactKey: "x" }] },
    { id: "b", stage: "In sequence", rec: "nurture", fit: 55, leadSource: "import", campaign: "Q4", stageHistory: [{ to: "In sequence", at: now - 4 * d }], activities: [{ type: "Email sent", outcome: "sent", at: now - 4 * d, variant: "B", contactKey: "y" }] },
    { id: "c", stage: "New", rec: "prioritize", fit: null, leadSource: "manual", activities: [] },
    { id: "s", stage: "Meeting", sample: true, activities: [{ type: "Email sent", outcome: "meeting", at: now }] },
    { id: "dm", stage: "Meeting", demo: true, activities: [{ type: "Email sent", outcome: "meeting", at: now }] },
  ];
  const m = pipelineMetrics(rows, now);
  assert.equal(m.totalAccounts, 3);
  assert.equal(m.qualified, 2);
  assert.equal(m.outreachVolume, 2);
  assert.equal(m.replyRate, 0.5); assert.equal(m.positiveReplyRate, 0.5); assert.equal(m.meetingRate, 0.5);
  assert.equal(m.opportunityConversion, 0);
  assert.equal(m.timeInStage.find((s) => s.stage === "In sequence").avgDays, 5, "(6 days + 4 days) / 2");
  assert.equal(m.campaigns.find((c) => c.key === "Q4").accounts, 2);
  assert.equal(m.icp.find((b) => b.label === "Insufficient evidence").count, 1);
  assert.equal(pipelineMetrics([], now).replyRate, null, "nothing to divide by -> null, not 0%");
});

test("A/B verdict waits for 30 contacted people per variant", () => {
  const mk = (v, n, replies) => Array.from({ length: n }, (_, i) => ({ id: v + i, activities: [{ type: "Email sent", outcome: "sent", at: 1, variant: v, contactKey: "k" }].concat(i < replies ? [{ type: "Reply received", outcome: "replied", at: 2, variant: v, contactKey: "k" }] : []) }));
  assert.match(abTest(mk("A", 10, 5).concat(mk("B", 10, 1))).verdict, /Not enough data/);
  const big = abTest(mk("A", 60, 24).concat(mk("B", 60, 6)));
  assert.equal(big.arms[0].contacts, 60);
  assert.match(big.verdict, /Variant A has a higher reply rate/);
  assert.match(abTest(mk("A", 40, 5).concat(mk("B", 40, 6))).verdict, /No reliable difference/);
});

/* ---------- Evaluation ---------- */
test("evaluation: auto verdicts, citation accuracy, summary and synthetic labeling", () => {
  const ds = JSON.parse(readFileSync(new URL("../eval/datasets/synthetic-dev.json", import.meta.url), "utf8"));
  assert.equal(ds.synthetic, true);
  assert.ok(ds.tasks.every((t) => t.website.endsWith(".example")), "synthetic companies use reserved .example domains");
  const t = ds.tasks.find((x) => x.id === "syn-02"), out = ds.simulatedOutputs["syn-02"];
  const v = autoVerdicts(t.reference, extract(out, t.website));
  assert.equal(v.identity, "correct"); assert.equal(v.location, "correct"); assert.equal(v.employees, "correct"); assert.equal(v.funding, "correct");
  const cs = citationStats(out);
  assert.equal(cs.citationAccuracy, 0.5); assert.equal(cs.unsupportedRate, 0.5);
  const v4 = autoVerdicts(ds.tasks.find((x) => x.id === "syn-04").reference, extract(ds.simulatedOutputs["syn-04"], "rsvply.example"));
  assert.equal(v4.location, "incorrect", "Boulder is not Denver");
  const recs = [{ dataset: ds.name, isSynthetic: true, taskId: "syn-02", field: "identity", verdict: "correct" }, { dataset: ds.name, isSynthetic: true, taskId: "syn-02", field: "industry", verdict: "incorrect" }, { dataset: ds.name, isSynthetic: true, taskId: "syn-02", field: "funding", verdict: "unknown" },
    { dataset: ds.name, isSynthetic: true, taskId: "syn-02", field: "_run", researchSeconds: 70, reviewSeconds: 50, manualSeconds: 1800, citationAccuracy: 0.5 },
    { dataset: ds.name, isSynthetic: true, taskId: "syn-05", field: "_run", failure: "timeout", researchSeconds: 90 }];
  const s = summarizeEval(recs);
  assert.equal(s.sampleSize, 2); assert.equal(s.accuracy, 0.5); assert.equal(s.successRate, 0.5); assert.equal(s.synthetic, true);
  assert.equal(s.measuredTimeSavedSeconds, 1800 - (80 + 50), "AI time averaged over runs, plus review time");
  const md = reportMarkdown(s, { dataset: ds.name, at: "2026-12-02" });
  assert.match(md, /SYNTHETIC DATA/); assert.match(md, /not real-world performance/); assert.match(md, /small/);
});

/* ---------- Demo isolation ---------- */
test("public demo mode refuses every paid or writing endpoint", async () => {
  process.env.PUBLIC_DEMO = "1"; process.env.ANTHROPIC_API_KEY = "k"; process.env.HUBSPOT_TOKEN = "t";
  let called = 0; globalThis.fetch = async () => { called++; throw new Error("no network in demo"); };
  for (const [h, body] of [[research, { input: { company: "A" } }], [integrations, { action: "hubspot_plan", companies: [] }], [integrations, { action: "model_check" }], [webhooksApi, { action: "test" }]]) {
    const r = await call(h, body, {}, { url: "/api/x" });
    assert.equal(r.statusCode, 403, JSON.stringify(r.body)); assert.equal(r.body.code, "demo_only");
  }
  const inbound = fakeRes(); await webhooksApi(Object.assign(fakeReq("{}", {}), { url: "/api/webhooks?inbound=1" }), inbound);
  assert.equal(inbound.statusCode, 403);
  assert.equal(called, 0, "no outbound calls");
});
