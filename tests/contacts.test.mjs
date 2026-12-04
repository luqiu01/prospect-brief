import test from "node:test";
import assert from "node:assert/strict";
import { searchPeople, enrichPeople } from "../lib/providers/apolloPeople.js";
import { syncContacts } from "../lib/providers/hubspot.js";
import { committeeGuess, departmentFromTitle, dedupeContacts, contactKey, runDemoPeople, DEMO_PEOPLE } from "../lib/contacts.js";
import contactsApi from "../api/contacts.js";
import hubspotApi from "../api/hubspot.js";
import { resetLimits } from "../lib/guard.js";
import { fakeReq, fakeRes, scriptedFetch } from "./helpers.mjs";

const env = { ...process.env };
test.afterEach(() => { process.env = { ...env }; resetLimits(); });

test("people search uses Apollo's documented params and returns no emails", async () => {
  const f = scriptedFetch(async (url) => {
    assert.match(url, /mixed_people\/api_search/);
    const u = new URL(url);
    assert.deepEqual(u.searchParams.getAll("person_titles[]"), ["Director of Events"]);
    assert.deepEqual(u.searchParams.getAll("person_seniorities[]"), ["director"]);
    assert.deepEqual(u.searchParams.getAll("q_organization_domains_list[]"), ["acme.com"]);
    return { json: { people: [{ id: "p1", first_name: "Dana", last_name_obfuscated: "Le***", title: "Director of Events", has_email: true, organization: { name: "Acme" } }], total_entries: 1 } };
  });
  const out = await searchPeople({ domains: ["https://www.acme.com"], titles: ["Director of Events"], seniorities: ["director", "bogus"] }, { key: "k", fetchImpl: f });
  const p = out.people[0];
  assert.equal(p.name, "Dana Le***"); assert.equal(p.nameObfuscated, true);
  assert.equal(p.email, null); assert.equal(p.hasEmail, true); assert.equal(p.seniority, null);
  assert.equal(p.department, "Operations"); assert.equal(p.domain, "acme.com");
});

test("enrichment returns only provider data and never asks for personal emails", async () => {
  const f = scriptedFetch(async (url, init) => {
    const body = JSON.parse(init.body);
    assert.equal(body.reveal_personal_emails, false);
    assert.deepEqual(body.details, [{ id: "p1" }, { id: "p2" }]);
    return { json: { matches: [{ id: "p1", name: "Dana Lee", title: "Director of Events", email: "dana@acme.com", email_status: "verified", seniority: "director", departments: ["master_operations"], linkedin_url: "http://www.linkedin.com/in/danalee", organization: { name: "Acme", primary_domain: "acme.com" } }, null], credits_consumed: 1 } };
  });
  const out = await enrichPeople(["p1", "p2"], { key: "k", fetchImpl: f });
  assert.equal(out.people[0].email, "dana@acme.com");
  assert.equal(out.people[0].linkedin, "https://www.linkedin.com/in/danalee");
  assert.equal(out.people[1].matched, false);
  assert.equal(out.missing, 1);
});

test("permission and credit errors are explained", async () => {
  const f403 = scriptedFetch(async () => ({ status: 403, json: { error: "api/v1/mixed_people/api_search is not accessible with this api_key" } }));
  await assert.rejects(searchPeople({ titles: ["x"] }, { key: "k", fetchImpl: f403 }), (e) => e.code === "provider_auth" && /master key/.test(e.message));
  const f402 = scriptedFetch(async () => ({ status: 402, json: { error: "insufficient credits" } }));
  await assert.rejects(enrichPeople(["p1"], { key: "k", fetchImpl: f402 }), (e) => e.code === "provider_credits");
});

test("committee roles are hypotheses from titles; dedupe by id, profile, email or name+company", () => {
  assert.equal(committeeGuess("Chief Executive Officer (CEO)"), "Economic Buyer");
  assert.equal(committeeGuess("CTO"), "Technical Buyer");
  assert.equal(committeeGuess("VP Marketing"), "Decision Maker");
  assert.equal(committeeGuess("Events Manager"), "Champion");
  assert.equal(committeeGuess("Event Coordinator"), "End User");
  assert.equal(departmentFromTitle("Head of Security"), "Security");
  const list = dedupeContacts([{ apolloId: "1", name: "A" }, { apolloId: "1", email: "a@x.com" }, { name: "B C", company: "X" }, { name: "b  c", company: "x" }]);
  assert.equal(list.length, 2);
  assert.equal(list[0].email, "a@x.com");
  assert.equal(contactKey({ linkedin: "https://www.linkedin.com/in/x/" }), contactKey({ linkedin: "http://linkedin.com/in/x" }));
});

test("demo people are fictional and have no emails", () => {
  assert.ok(DEMO_PEOPLE.every((p) => p.email === null && /\.example$/.test(p.domain)));
  assert.equal(runDemoPeople({ domains: ["lanternhall.example"] }).length, 2);
});

test("HubSpot: update by email, create on 404, skip without email", async () => {
  const calls = [];
  const f = scriptedFetch(async (url, init) => {
    calls.push(init.method + " " + url);
    assert.equal(init.headers.authorization, "Bearer t");
    if (init.method === "PATCH" && url.includes("new%40acme.com")) return { status: 404, json: {} };
    return { status: 200, json: { id: "123" } };
  });
  const out = await syncContacts([{ key: "1", email: "old@acme.com", name: "Old One" }, { key: "2", email: "new@acme.com", name: "New Two", title: "CTO" }, { key: "3", email: null, name: "No Email" }], { token: "t", fetchImpl: f });
  assert.deepEqual(out.results.map((r) => r.status), ["updated", "created", "skipped"]);
  assert.ok(calls.some((c) => c.startsWith("POST") && c.endsWith("/crm/v3/objects/contacts")));
});

test("APIs: demo contacts need no keys; HubSpot needs explicit confirmation", async () => {
  delete process.env.APOLLO_API_KEY;
  let res = fakeRes();
  await contactsApi(fakeReq({ action: "search", provider: "demo", domains: ["copperoak.example"] }), res);
  assert.equal(res.statusCode, 200); assert.equal(res.body.demo, true); assert.equal(res.body.people.length, 2);
  res = fakeRes();
  await contactsApi(fakeReq({ action: "search", provider: "apollo", titles: ["CTO"] }), res);
  assert.equal(res.body.code, "provider_unconfigured");
  process.env.HUBSPOT_TOKEN = "t";
  res = fakeRes();
  await hubspotApi(fakeReq({ contacts: [{ key: "1", email: "a@b.com" }] }), res);
  assert.equal(res.statusCode, 400);
  process.env.PUBLIC_DEMO = "1";
  res = fakeRes();
  await hubspotApi(fakeReq({ confirm: true, contacts: [{ key: "1", email: "a@b.com" }] }), res);
  assert.equal(res.body.code, "demo_only");
});
