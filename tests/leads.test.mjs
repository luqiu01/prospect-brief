import test from "node:test";
import assert from "node:assert/strict";
import { normalizeDomain, clean, normalizeRecord, dedupeByDomain, fundingMatch, cleanFilters, runDemo, inRanges, DEMO_COMPANIES } from "../lib/leads.js";

test("normalizeDomain strips protocol, www, paths, ports, emails and case", () => {
  assert.equal(normalizeDomain("https://www.Acme.com/about?x=1"), "acme.com");
  assert.equal(normalizeDomain("http://acme.com:8080"), "acme.com");
  assert.equal(normalizeDomain("WWW2.acme.co.uk/"), "acme.co.uk");
  assert.equal(normalizeDomain("sales@acme.io"), "acme.io");
  assert.equal(normalizeDomain("acme.com."), "acme.com");
  assert.equal(normalizeDomain("app.acme.com"), "app.acme.com");
});

test("normalizeDomain rejects things that aren't domains", () => {
  for (const bad of ["", null, undefined, "acme", "not a domain", "-acme.com", "http://", "acme..com"]) assert.equal(normalizeDomain(bad), null, String(bad));
});

test("clean turns placeholders into null", () => {
  for (const v of ["", " ", "unknown", "Unknown", "N/A", "n/a", "none", "null", "-", "not disclosed", null, undefined, NaN]) assert.equal(clean(v), null, String(v));
  assert.equal(clean(" Series A "), "Series A");
  assert.equal(clean(0), 0);
});

test("normalizeRecord keeps unknowns as null and only https sources", () => {
  const r = normalizeRecord({ name: "Acme", website: "http://www.acme.com", industry: "unknown", employees: "", funding: { stage: "N/A" }, sources: ["http://insecure.com", "https://acme.com/about", "javascript:alert(1)", { url: "https://acme.com/about" }] }, "web");
  assert.equal(r.domain, "acme.com");
  assert.equal(r.website, "https://acme.com");
  assert.equal(r.industry, null);
  assert.equal(r.employees, null);
  assert.equal(r.funding.stage, null);
  assert.deepEqual(r.sources.map((s) => s.url), ["https://acme.com/about"]);
  assert.equal(r.provider, "web");
});

test("dedupeByDomain merges duplicates and fills gaps", () => {
  const a = normalizeRecord({ name: "Acme", domain: "acme.com", sources: ["https://a.com/1"] }, "web");
  const b = normalizeRecord({ name: "ACME Inc", domain: "https://www.acme.com/", industry: "Software", employees: 40, sources: ["https://a.com/2"] }, "web");
  const c = normalizeRecord({ name: "Other", domain: "other.com" }, "web");
  const out = dedupeByDomain([a, b, c]);
  assert.equal(out.length, 2);
  assert.equal(out[0].name, "Acme");
  assert.equal(out[0].industry, "Software");
  assert.equal(out[0].employees, 40);
  assert.equal(out[0].sources.length, 2);
});

test("fundingMatch is true, false, or null when unknown", () => {
  assert.equal(fundingMatch("Series A", ["a"]), true);
  assert.equal(fundingMatch("Series B", ["a"]), false);
  assert.equal(fundingMatch("Series D", ["c"]), true);
  assert.equal(fundingMatch(null, ["a"]), null);
  assert.equal(fundingMatch("Seed", []), null);
});

test("inRanges handles unknown sizes", () => {
  assert.equal(inRanges(30, ["11,50"]), true);
  assert.equal(inRanges(300, ["11,50"]), false);
  assert.equal(inRanges(null, ["11,50"]), null);
  assert.equal(inRanges(null, []), true);
});

test("cleanFilters bounds input and drops unknown values", () => {
  const f = cleanFilters({ industry: "  hospitality ", locations: ["San Jose, California", ""], employees: ["11,50", "bogus"], funding: ["a", "zzz"], keywords: "banquet, wedding", perPage: 7 });
  assert.equal(f.industry, "hospitality");
  assert.deepEqual(f.locations, ["San Jose, California"]);
  assert.deepEqual(f.employees, ["11,50"]);
  assert.deepEqual(f.funding, ["a"]);
  assert.deepEqual(f.keywords, ["banquet", "wedding"]);
  assert.equal(f.perPage, 25);
});

test("demo mode is labeled, fictional, filtered and paged", () => {
  for (const c of DEMO_COMPANIES) assert.match(c.domain, /\.example$/, "demo domains use the reserved .example TLD");
  const all = runDemo({ perPage: 10 }, 1);
  assert.equal(all.demo, true);
  assert.equal(all.provider, "demo");
  assert.equal(all.records.length, 10);
  assert.equal(all.pagination.total, DEMO_COMPANIES.length);
  const p3 = runDemo({ perPage: 10 }, 3);
  assert.equal(p3.records.length, DEMO_COMPANIES.length - 20);
  const sw = runDemo({ industry: "software", funding: ["a"], perPage: 25 }, 1);
  assert.ok(sw.records.length > 0);
  assert.ok(sw.records.every((r) => /software/i.test(r.industry) && r.fundingMatch === true));
  const unknownSize = runDemo({ keywords: ["quinceañeras"], employees: ["1,10"], perPage: 25 }, 1);
  assert.equal(unknownSize.records[0].employees, null, "unknown size is kept and shown as unknown, not guessed");
});

import { checkFilters, nameDomainCheck, allRanges, allLocations } from "../lib/leads.js";
import { searchParams } from "../lib/providers/apollo.js";

test("size presets, exact ranges and min/max all become employee ranges", () => {
  const f = cleanFilters({ sizes: ["small"], employees: ["201,500"], empMin: "900", empMax: "300" });
  assert.deepEqual(f.empMin, 300); assert.deepEqual(f.empMax, 900);
  assert.deepEqual(allRanges(f).sort(), ["1,10", "11,50", "201,500", "300,900"].sort());
});

test("country, state and city combine into one location", () => {
  const f = cleanFilters({ country: "United States", state: "California", city: "San Jose", locations: ["Austin, Texas"] });
  assert.deepEqual(allLocations(f), ["San Jose, California, United States", "Austin, Texas"]);
  const q = searchParams(f, 1);
  assert.deepEqual(q.getAll("organization_locations[]"), ["San Jose, California, United States", "Austin, Texas"]);
});

test("technology filter maps to Apollo technology UIDs", () => {
  const q = searchParams(cleanFilters({ tech: ["Google Analytics", "salesforce"] }), 1);
  assert.deepEqual(q.getAll("currently_using_any_of_technology_uids[]"), ["google_analytics", "salesforce"]);
});

test("filter checks never count unknown as a match", () => {
  const f = cleanFilters({ industry: "software", country: "United States", sizes: ["mid"], funding: ["a"], tech: ["stripe"] });
  const r = normalizeRecord({ name: "Tablegrid", domain: "tablegrid.example", industry: "Computer software", location: "Austin, Texas, United States", employees: 120, funding: { stage: "Series A" }, tech: [] }, "demo");
  const c = checkFilters(r, f);
  assert.equal(c.match, 4);
  assert.equal(c.unknown, 1, "no tech data is unknown, not a match");
  assert.equal(c.mismatch, 0);
  const r2 = normalizeRecord({ name: "X", domain: "x.com", industry: "Restaurants", employees: 5 }, "web");
  const c2 = checkFilters(r2, f);
  assert.ok(c2.mismatch >= 2);
});

test("name and domain consistency hint", () => {
  assert.equal(nameDomainCheck("Copper Oak Banquets", "copperoak.com"), "consistent");
  assert.equal(nameDomainCheck("International Business Machines", "ibm.com"), "consistent");
  assert.equal(nameDomainCheck("Lantern Hall Events", "randomshop.com"), "unclear");
  assert.equal(nameDomainCheck(null, "x.com"), "unknown");
});
