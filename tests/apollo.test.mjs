import test from "node:test";
import assert from "node:assert/strict";
import { apolloDiscover, searchParams } from "../lib/providers/apollo.js";
import { cleanFilters } from "../lib/leads.js";
import { scriptedFetch } from "./helpers.mjs";

const filters = cleanFilters({ industry: "Hospitality", locations: ["San Jose, California"], employees: ["51,200"], keywords: ["banquet"], funding: ["a"], perPage: 25 });
const ORGS = [
  { id: "o1", name: "Copper Oak", website_url: "http://www.copperoak.com", primary_domain: "copperoak.com", linkedin_url: "http://www.linkedin.com/company/copperoak" },
  { id: "o2", name: "Lantern Hall", website_url: "https://lanternhall.com", primary_domain: "lanternhall.com" },
  { id: "o3", name: "Copper Oak (dup)", website_url: "https://copperoak.com/", primary_domain: null },
];
const searchOk = { status: 200, json: { organizations: ORGS, pagination: { page: 2, per_page: 25, total_entries: 1234, total_pages: 900 } } };

test("search params follow Apollo's documented names", () => {
  const q = searchParams(filters, 3);
  assert.equal(q.get("page"), "3");
  assert.equal(q.get("per_page"), "25");
  assert.deepEqual(q.getAll("organization_industries[]"), ["hospitality"]);
  assert.deepEqual(q.getAll("organization_locations[]"), ["San Jose, California"]);
  assert.deepEqual(q.getAll("organization_num_employees_ranges[]"), ["51,200"]);
  assert.deepEqual(q.getAll("q_organization_keyword_tags[]"), ["banquet"]);
});

test("search without enrichment: Unknown fields stay null, duplicates merged, page cap applied", async () => {
  const f = scriptedFetch(async (url) => (url.includes("mixed_companies/search") ? searchOk : { status: 500, json: {} }));
  const out = await apolloDiscover({ filters, page: 2, enrich: false }, { key: "k", fetchImpl: f });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].init.headers["x-api-key"], "k");
  assert.equal(out.records.length, 2, "copperoak.com deduped");
  const c = out.records[0];
  assert.equal(c.domain, "copperoak.com");
  assert.equal(c.industry, null);
  assert.equal(c.location, null);
  assert.equal(c.employees, null);
  assert.equal(c.funding.stage, null);
  assert.equal(c.fundingMatch, null);
  assert.equal(out.pagination.total, 1234);
  assert.equal(out.pagination.totalPages, 500, "Apollo display limit");
  assert.ok(out.warnings.some((w) => /Funding stage/.test(w)));
});

test("enrichment fills real fields, leaves unmatched companies Unknown, and counts credits", async () => {
  const f = scriptedFetch(async (url) => {
    if (url.includes("mixed_companies/search")) return searchOk;
    if (url.includes("bulk_enrich")) {
      assert.ok(url.includes("domains%5B%5D=copperoak.com"));
      return { status: 200, json: { organizations: [{ primary_domain: "copperoak.com", industry: "hospitality", city: "Fremont", state: "California", country: "United States", estimated_num_employees: 85, latest_funding_stage: "Series A", total_funding_printed: "18M", latest_funding_round_date: "2026-02-01T00:00:00.000+00:00", short_description: "Banquet venue.", funding_events: [{ news_url: "https://news.example.com/a" }] }], missing_records: 1 } };
    }
    return { status: 500, json: {} };
  });
  const out = await apolloDiscover({ filters, page: 1, enrich: true }, { key: "k", fetchImpl: f });
  const [c, l] = out.records;
  assert.equal(c.industry, "hospitality");
  assert.equal(c.location, "Fremont, California, United States");
  assert.equal(c.employees, 85);
  assert.equal(c.employeesRange, "51–200");
  assert.equal(c.funding.stage, "Series A");
  assert.equal(c.funding.lastRound, "2026-02");
  assert.equal(c.fundingMatch, true);
  assert.ok(c.sources.some((s) => s.url === "https://news.example.com/a"));
  assert.equal(l.industry, null, "no enrichment match means Unknown, not a guess");
  assert.equal(out.credits, 3);
  assert.ok(out.warnings.some((w) => /no details for 1 of 2/.test(w)));
});

test("429 on search becomes rate_limited with Retry-After", async () => {
  const f = scriptedFetch(async () => ({ status: 429, headers: { "retry-after": "42" }, json: { message: "The maximum number of api calls allowed is 600 times per hour." } }));
  await assert.rejects(apolloDiscover({ filters, enrich: false }, { key: "k", fetchImpl: f }), (e) => e.code === "rate_limited" && e.status === 429 && e.retryAfter === 42);
});

test("429 during enrichment keeps the search results and warns", async () => {
  const f = scriptedFetch(async (url) => (url.includes("bulk_enrich") ? { status: 429, json: {} } : searchOk));
  const out = await apolloDiscover({ filters, enrich: true }, { key: "k", fetchImpl: f });
  assert.equal(out.records.length, 2);
  assert.ok(out.warnings.some((w) => /rate limit/.test(w)));
  assert.equal(out.records[0].industry, null);
});

test("401/403 becomes provider_auth; missing key becomes provider_unconfigured", async () => {
  const f = scriptedFetch(async () => ({ status: 403, json: { error: "api/v1/mixed_companies/search is not accessible with this api_key" } }));
  await assert.rejects(apolloDiscover({ filters }, { key: "k", fetchImpl: f }), (e) => e.code === "provider_auth" && /not accessible/.test(e.message));
  await assert.rejects(apolloDiscover({ filters }, { key: "", fetchImpl: f }), (e) => e.code === "provider_unconfigured");
});

test("422 becomes bad_request", async () => {
  const f = scriptedFetch(async () => ({ status: 422, json: { error: "Invalid industry" } }));
  await assert.rejects(apolloDiscover({ filters }, { key: "k", fetchImpl: f }), (e) => e.code === "bad_request" && e.status === 400);
});
