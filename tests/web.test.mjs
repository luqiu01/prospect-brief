import test from "node:test";
import assert from "node:assert/strict";
import { webDiscover, buildDiscoveryPrompt } from "../lib/providers/web.js";
import { cleanFilters } from "../lib/leads.js";

process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || "test";
const filters = cleanFilters({ industry: "events", locations: ["Bay Area"], funding: ["seed"], perPage: 50 });

const reply = (companies, resultUrls) => async () => ({ lastText: JSON.stringify({ companies }), text: "", resultUrls, sources: [] });
const identifyOnly = (ok) => async (d) => (ok.includes(d) ? { reachable: true, nameOnSite: true } : { reachable: false });

test("prompt asks for sourced facts only and lists exclusions", () => {
  const p = buildDiscoveryPrompt(filters, 15, ["seen.com"]);
  assert.match(p, /Never add a company from memory/);
  assert.match(p, /Do not estimate/);
  assert.match(p, /Do not include people, contact names or email addresses/);
  assert.match(p, /seen\.com/);
});

test("keeps only companies backed by a real search result; homepage check sets verification", async () => {
  const companies = [
    { name: "Real Venue", domain: "https://www.realvenue.com", industry: "Events", location: null, employees: "51-200", funding_stage: "Seed", sources: ["https://directory.org/venues/"] },
    { name: "Made Up", domain: "madeup.com", sources: ["https://not-searched.com/page"] },
    { name: "No Domain", domain: "", sources: ["https://directory.org/venues"] },
    { name: "Dead Domain", domain: "dead-domain.com", sources: ["https://directory.org/venues"] },
    { name: "Real Venue again", domain: "realvenue.com", sources: ["https://directory.org/venues"] },
  ];
  const out = await webDiscover({ filters, exclude: [] }, { ask: reply(companies, ["https://directory.org/venues"]), identify: identifyOnly(["realvenue.com"]) });
  assert.equal(out.records.length, 2, "an unreachable site is kept but flagged, not treated as proof either way");
  const r = out.records[0];
  assert.equal(r.verification, "name_on_site");
  assert.equal(out.records[1].verification, "site_unreachable");
  assert.equal(r.domain, "realvenue.com");
  assert.equal(r.location, null);
  assert.equal(r.employeesRange, "51-200");
  assert.equal(r.employees, null);
  assert.equal(r.fundingMatch, true);
  assert.equal(r.provider, "web");
  assert.ok(out.warnings[0].includes("2 results"));
  assert.equal(out.pagination.perPage, 15, "web search is capped at 15 per call");
});

test("skips excluded domains for Find more", async () => {
  const companies = [{ name: "A", domain: "a.com", sources: ["https://x.com/1"] }, { name: "B", domain: "b.com", sources: ["https://x.com/1"] }];
  const out = await webDiscover({ filters, exclude: ["https://www.a.com/"] }, { ask: reply(companies, ["https://x.com/1"]), identify: identifyOnly(["a.com", "b.com"]) });
  assert.deepEqual(out.records.map((r) => r.domain), ["b.com"]);
});

test("garbled model output is an error, not empty or demo data", async () => {
  await assert.rejects(webDiscover({ filters }, { ask: async () => ({ lastText: "sorry", text: "sorry", resultUrls: [] }), identify: identifyOnly([]) }), (e) => e.code === "provider_error");
});

test("needs a server key", async () => {
  const k = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  await assert.rejects(webDiscover({ filters }, { ask: reply([], []) }), (e) => e.code === "provider_unconfigured");
  process.env.ANTHROPIC_API_KEY = k;
});
