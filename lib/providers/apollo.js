// Apollo.io company discovery.
// Search:  POST /api/v1/mixed_companies/search   (1 credit per page, up to 100 per page, 50,000 record cap)
// Enrich:  POST /api/v1/organizations/bulk_enrich (1 credit per company, 10 per call)
// The search response has no industry, size, location or funding, so those come from enrichment.
// Without enrichment they stay null and the page shows "Unknown".
import { normalizeRecord, dedupeByDomain, fundingMatch, normalizeDomain, bucketLabel, allLocations, allRanges } from "../leads.js";
import { ProviderError, retryAfterSeconds } from "./errors.js";
import { withRetry, boundedJson } from "../retry.js";

const BASE = () => (process.env.APOLLO_BASE_URL || "https://api.apollo.io/api/v1").replace(/\/$/, "");
const MAX_PAGES = 500; // Apollo's display limit: 50,000 records at 100 per page

export function searchParams(filters, page) {
  const q = new URLSearchParams();
  q.set("page", String(page));
  q.set("per_page", String(filters.perPage));
  if (filters.industry) q.append("organization_industries[]", filters.industry.toLowerCase());
  for (const l of allLocations(filters)) q.append("organization_locations[]", l);
  for (const r of allRanges(filters)) q.append("organization_num_employees_ranges[]", r);
  for (const k of filters.keywords) q.append("q_organization_keyword_tags[]", k);
  // Apollo technology UIDs use underscores, e.g. google_analytics.
  for (const t of filters.tech || []) q.append("currently_using_any_of_technology_uids[]", t.trim().toLowerCase().replace(/[\s.-]+/g, "_"));
  return q;
}

async function call(path, key, fetchImpl, timeoutMs = 20000) {
  return withRetry(() => callOnce(path, key, fetchImpl, timeoutMs), { retries: process.env.NODE_ENV === "test" ? 0 : 2 });
}

async function callOnce(path, key, fetchImpl, timeoutMs) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  let r;
  try {
    r = await fetchImpl(`${BASE()}${path}`, {
      method: "POST",
      signal: ctl.signal,
      headers: { "x-api-key": key, "content-type": "application/json", accept: "application/json", "cache-control": "no-cache" },
      body: "{}",
    });
  } catch (e) {
    throw new ProviderError(504, "timeout", e && e.name === "AbortError" ? "Apollo didn't answer in time. Try again." : "Couldn't reach Apollo.");
  } finally {
    clearTimeout(t);
  }
  const j = await boundedJson(r).catch(() => ({}));
  const msg = (j && (j.error || j.message)) ? String(j.error || j.message) : "";
  if (r.status === 429) throw Object.assign(new ProviderError(429, "rate_limited", `Apollo's rate limit was hit.${msg ? " " + msg : ""}`, retryAfterSeconds(r.headers)), { retryable: Boolean(retryAfterSeconds(r.headers)) });
  if (r.status === 401 || r.status === 403) throw new ProviderError(502, "provider_auth", permissionHelp(path, msg));
  if (r.status === 402) throw new ProviderError(402, "provider_credits", `Apollo says this account is out of credits for this request.${msg ? " Apollo said: " + msg : ""}`);
  if (r.status === 422 || r.status === 400) throw new ProviderError(400, "bad_request", `Apollo didn't accept these filters.${msg ? " " + msg : ""}`);
  if (!r.ok) throw new ProviderError(r.status >= 500 ? 502 : 400, "provider_error", `Apollo returned an error (${r.status}).`);
  return j;
}

export function permissionHelp(path, msg) {
  const ep = (path.match(/^\/([a-z_/]+)/) || [])[1] || "this endpoint";
  return `Apollo refused the request to api/v1/${ep}. The API key needs access to that endpoint (or must be a master key), and the Apollo plan must include it. Apollo also requires an account registered with a work email for some search endpoints.${msg ? " Apollo said: " + msg : ""}`;
}

function fromSearch(o) {
  return normalizeRecord({
    id: o.id ? "apollo:" + o.id : null,
    name: o.name,
    domain: o.primary_domain || o.website_url,
    linkedin: o.linkedin_url,
    // Search results carry no industry, size, location or funding.
    funding: { stage: o.publicly_traded_symbol ? `Public (${[o.publicly_traded_exchange, o.publicly_traded_symbol].filter(Boolean).join(": ")})` : null },
    sources: [o.website_url, o.linkedin_url, o.crunchbase_url].map((u) => (u && /^http:\/\//i.test(u) ? u.replace(/^http:/i, "https:") : u)),
    fieldSources: { name: { source: "apollo" }, domain: { source: "apollo" } },
    verification: "provider_reported", enrichment: "not_requested", lastUpdated: new Date().toISOString(),
  }, "apollo");
}

function mergeEnriched(rec, o) {
  const money = o.total_funding_printed || (Number(o.total_funding) > 0 ? "$" + Number(o.total_funding).toLocaleString("en-US") : null);
  const e = normalizeRecord({
    name: o.name, domain: o.primary_domain || o.website_url,
    industry: o.industry, location: [o.city, o.state, o.country].filter(Boolean).join(", "),
    employees: o.estimated_num_employees,
    funding: { stage: o.latest_funding_stage, total: money, lastRound: o.latest_funding_round_date ? String(o.latest_funding_round_date).slice(0, 7) : null },
    description: o.short_description || o.seo_description,
    linkedin: o.linkedin_url,
    sources: [o.crunchbase_url].concat((o.funding_events || []).map((f) => f && f.news_url)),
    tech: (Array.isArray(o.current_technologies) ? o.current_technologies : []).map((t) => t && (t.name || t.uid)),
    buyingSignals: (Array.isArray(o.funding_events) ? o.funding_events : []).slice(0, 3).map((f) => f && ({ text: [f.type, f.amount ? `${f.currency || ""}${f.amount}` : ""].filter(Boolean).join(" ") || "Funding event", when: f.date ? String(f.date).slice(0, 10) : null, url: f.news_url })),
  }, "apollo");
  for (const k of ["industry", "location", "employees", "description", "linkedin"]) if (e[k] != null) { rec[k] = e[k]; rec.fieldSources[k] = { source: "apollo_enrichment" }; }
  for (const k of ["stage", "total", "lastRound"]) if (e.funding[k] != null) { rec.funding[k] = e.funding[k]; rec.fieldSources["funding." + k] = { source: "apollo_enrichment" }; }
  if (e.tech.length) { rec.tech = e.tech; rec.fieldSources.tech = { source: "apollo_enrichment" }; }
  if (e.buyingSignals.length) { rec.buyingSignals = e.buyingSignals; rec.fieldSources.buyingSignals = { source: "apollo_enrichment" }; }
  const have = new Set(rec.sources.map((s) => s.url));
  for (const s of e.sources) if (!have.has(s.url)) rec.sources.push(s);
  rec.enrichment = "enriched";
  rec.lastUpdated = new Date().toISOString();
  return rec;
}

/**
 * @returns {Promise<{provider, records, pagination, warnings, credits}>}
 */
export async function apolloDiscover({ filters, page = 1, enrich = true }, { key = process.env.APOLLO_API_KEY, fetchImpl = fetch } = {}) {
  if (!key) throw new ProviderError(400, "provider_unconfigured", "Apollo isn't set up on this server. Add APOLLO_API_KEY.");
  const p = Math.min(MAX_PAGES, Math.max(1, Math.floor(Number(page) || 1)));
  const j = await call(`/mixed_companies/search?${searchParams(filters, p)}`, key, fetchImpl);
  const raw = [].concat(Array.isArray(j.organizations) ? j.organizations : [], Array.isArray(j.accounts) ? j.accounts : []);
  const records = dedupeByDomain(raw.map(fromSearch));
  const warnings = [];
  let credits = 1;

  if (enrich && records.length) {
    const domains = records.map((r) => r.domain).filter(Boolean);
    const byDomain = new Map(records.filter((r) => r.domain).map((r) => [r.domain, r]));
    let matched = 0;
    for (let i = 0; i < domains.length; i += 10) {
      const chunk = domains.slice(i, i + 10);
      const q = new URLSearchParams();
      for (const d of chunk) q.append("domains[]", d);
      try {
        const e = await call(`/organizations/bulk_enrich?${q}`, key, fetchImpl);
        credits += chunk.length;
        for (const o of Array.isArray(e.organizations) ? e.organizations : []) {
          const d = o && normalizeDomain(o.primary_domain || o.website_url);
          const rec = d && byDomain.get(d);
          if (rec) { mergeEnriched(rec, o); matched++; }
        }
      } catch (err) {
        for (const d of domains.slice(i)) { const r = byDomain.get(d); if (r && r.enrichment !== "enriched") r.enrichment = "failed"; }
        warnings.push(err.code === "rate_limited"
          ? `Details stopped after ${matched} companies: Apollo's rate limit was hit. The rest show Unknown.`
          : `Details couldn't be loaded for some companies (${err.message}). They show Unknown.`);
        break;
      }
    }
    for (const r of records) if (r.enrichment === "not_requested") r.enrichment = r.domain ? "no_provider_data" : "no_domain";
    const missing = records.length - matched;
    if (missing > 0 && !warnings.length) warnings.push(`Apollo had no details for ${missing} of ${records.length} companies. Their fields show Unknown.`);
  }
  for (const r of records) {
    r.employeesRange = bucketLabel(r.employees);
    r.fundingMatch = fundingMatch(r.funding.stage, filters.funding);
  }
  if (filters.funding.length && !enrich) warnings.push("Funding stage can only be checked with details turned on. Apollo's search doesn't filter by stage.");
  const pg = j.pagination || {};
  const total = Number(pg.total_entries) || records.length;
  return {
    provider: "apollo", records, warnings, credits,
    pagination: { page: p, perPage: filters.perPage, total, totalPages: Math.min(MAX_PAGES, Number(pg.total_pages) || Math.ceil(total / filters.perPage) || 1) },
  };
}
