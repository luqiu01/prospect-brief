// Apollo people search (0 credits) and bulk people enrichment (credits per match).
// Search returns first names, obfuscated last names and titles, no emails. Emails and profile
// URLs come only from enrichment, only when Apollo has them, and personal emails are never requested.
import { ProviderError, retryAfterSeconds } from "./errors.js";
import { withRetry, boundedJson } from "../retry.js";
import { permissionHelp } from "./apollo.js";
import { normalizeDomain } from "../leads.js";
import { departmentFromTitle } from "../contacts.js";

const BASE = () => (process.env.APOLLO_BASE_URL || "https://api.apollo.io/api/v1").replace(/\/$/, "");
const SENIORITIES = new Set(["owner", "founder", "c_suite", "partner", "vp", "head", "director", "manager", "senior", "entry", "intern"]);

async function post(path, key, body, fetchImpl) {
  return withRetry(async () => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 20000);
    let r;
    try {
      r = await fetchImpl(`${BASE()}${path}`, { method: "POST", signal: ctl.signal, headers: { "x-api-key": key, "content-type": "application/json", accept: "application/json", "cache-control": "no-cache" }, body: JSON.stringify(body || {}) });
    } catch (e) { throw Object.assign(new ProviderError(504, "timeout", "Apollo didn't answer in time."), { retryable: true }); }
    finally { clearTimeout(t); }
    const j = await boundedJson(r).catch(() => ({}));
    const msg = String((j && (j.error || j.message)) || "");
    if (r.status === 429) throw Object.assign(new ProviderError(429, "rate_limited", `Apollo's rate limit was hit.${msg ? " " + msg : ""}`, retryAfterSeconds(r.headers)), { retryable: Boolean(retryAfterSeconds(r.headers)) });
    if (r.status === 401 || r.status === 403) throw new ProviderError(502, "provider_auth", permissionHelp(path, msg));
    if (r.status === 402) throw new ProviderError(402, "provider_credits", `Apollo says there aren't enough credits for this.${msg ? " Apollo said: " + msg : ""}`);
    if (r.status === 422 || r.status === 400) throw new ProviderError(400, "bad_request", `Apollo didn't accept this search.${msg ? " " + msg : ""}`);
    if (!r.ok) throw Object.assign(new ProviderError(502, "provider_error", `Apollo returned an error (${r.status}).`), { retryable: r.status >= 500 });
    return j;
  }, { retries: process.env.NODE_ENV === "test" ? 0 : 2 });
}

export async function searchPeople(q, { key = process.env.APOLLO_API_KEY, fetchImpl = fetch } = {}) {
  if (!key) throw new ProviderError(400, "provider_unconfigured", "Apollo isn't set up on this server. Add APOLLO_API_KEY.");
  const p = new URLSearchParams();
  p.set("page", String(Math.min(500, Math.max(1, q.page || 1))));
  p.set("per_page", String(Math.min(100, Math.max(1, q.perPage || 25))));
  for (const d of q.domains || []) { const n = normalizeDomain(d); if (n) p.append("q_organization_domains_list[]", n); }
  for (const t of (q.titles || []).slice(0, 90)) p.append("person_titles[]", t);
  for (const s of q.seniorities || []) if (SENIORITIES.has(s)) p.append("person_seniorities[]", s);
  for (const l of q.locations || []) p.append("person_locations[]", l);
  if (q.strictTitles) p.set("include_similar_titles", "false");
  const j = await post(`/mixed_people/api_search?${p}`, key, {}, fetchImpl);
  const people = (Array.isArray(j.people) ? j.people : []).map((x) => ({
    id: "apollo:" + x.id, apolloId: x.id,
    name: [x.first_name, x.last_name_obfuscated].filter(Boolean).join(" ") || null,
    nameObfuscated: Boolean(x.last_name_obfuscated),
    title: x.title || null, company: (x.organization && x.organization.name) || null, domain: (q.domains || []).length === 1 ? normalizeDomain(q.domains[0]) : null,
    seniority: null, department: departmentFromTitle(x.title), linkedin: null, email: null, emailStatus: null,
    hasEmail: Boolean(x.has_email), source: "apollo_search", verification: "provider_reported", lastRefreshed: x.last_refreshed_at || null,
  }));
  const total = Number(j.total_entries || (j.pagination && j.pagination.total_entries)) || people.length;
  return { people, pagination: { page: Number(p.get("page")), perPage: Number(p.get("per_page")), total, totalPages: Math.min(500, Math.ceil(total / Number(p.get("per_page"))) || 1) } };
}

/** Enrich up to 10 people by Apollo id. Business emails only. */
export async function enrichPeople(ids, { key = process.env.APOLLO_API_KEY, fetchImpl = fetch } = {}) {
  if (!key) throw new ProviderError(400, "provider_unconfigured", "Apollo isn't set up on this server. Add APOLLO_API_KEY.");
  const list = ids.filter(Boolean).slice(0, 10);
  const j = await post("/people/bulk_match", key, { details: list.map((id) => ({ id })), reveal_personal_emails: false, reveal_phone_number: false }, fetchImpl);
  const matches = Array.isArray(j.matches) ? j.matches : [];
  const out = list.map((id, i) => {
    const m = matches.find((x) => x && x.id === id) || matches[i];
    if (!m || (m.id && m.id !== id)) return { apolloId: id, matched: false };
    return {
      apolloId: id, matched: true, name: m.name || [m.first_name, m.last_name].filter(Boolean).join(" ") || null, title: m.title || null,
      seniority: m.seniority || null, department: Array.isArray(m.departments) && m.departments.length ? String(m.departments[0]).replace(/^master_/, "").replace(/_/g, " ") : departmentFromTitle(m.title),
      linkedin: /^https?:\/\/(www\.)?linkedin\.com\//i.test(m.linkedin_url || "") ? m.linkedin_url.replace(/^http:/, "https:") : null,
      email: m.email && /@/.test(m.email) ? String(m.email) : null, emailStatus: m.email_status || null,
      company: (m.organization && m.organization.name) || null, domain: normalizeDomain(m.organization && m.organization.primary_domain),
      location: [m.city, m.state, m.country].filter(Boolean).join(", ") || null, source: "apollo_enrichment", verification: "provider_reported",
    };
  });
  return { people: out, credits: Number(j.credits_consumed) || null, missing: out.filter((x) => !x.matched).length };
}
