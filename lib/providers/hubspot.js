// HubSpot contact sync with a private app token (HUBSPOT_TOKEN, scope crm.objects.contacts.write).
// Each contact is updated by email (PATCH /crm/v3/objects/contacts/{email}?idProperty=email) and
// created when it doesn't exist (POST /crm/v3/objects/contacts). Contacts without an email are skipped.
import { ProviderError, retryAfterSeconds } from "./errors.js";
import { withRetry, boundedJson } from "../retry.js";

const BASE = () => (process.env.HUBSPOT_BASE_URL || "https://api.hubapi.com").replace(/\/$/, "");

export async function call(method, path, token, body, fetchImpl) {
  return withRetry(async () => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 15000);
    let r;
    try { r = await fetchImpl(`${BASE()}${path}`, { method, signal: ctl.signal, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); }
    catch (_) { throw Object.assign(new ProviderError(504, "timeout", "HubSpot didn't answer in time."), { retryable: true }); }
    finally { clearTimeout(t); }
    const j = await boundedJson(r).catch(() => ({}));
    if (r.status === 429) throw Object.assign(new ProviderError(429, "rate_limited", "HubSpot's rate limit was hit.", retryAfterSeconds(r.headers) || 2), { retryable: true });
    if (r.status === 401 || r.status === 403) throw new ProviderError(502, "provider_auth", "HubSpot refused the request. Check the token and that the private app has the scopes listed in INTEGRATIONS.md.");
    if (r.status >= 500) throw Object.assign(new ProviderError(502, "provider_error", `HubSpot error ${r.status}`), { retryable: true });
    return { status: r.status, body: j };
  }, { retries: process.env.NODE_ENV === "test" ? 0 : 3, maxMs: 8000 });
}

const props = (c) => Object.fromEntries(Object.entries({
  email: c.email, firstname: c.firstName || String(c.name || "").split(" ")[0] || undefined, lastname: c.lastName || String(c.name || "").split(" ").slice(1).join(" ") || undefined,
  jobtitle: c.title, company: c.company, website: c.domain ? `https://${c.domain}` : undefined,
}).filter(([, v]) => v != null && v !== "").map(([k, v]) => [k, String(v).slice(0, 250)]));

export async function syncContacts(contacts, { token = process.env.HUBSPOT_TOKEN, fetchImpl = fetch } = {}) {
  if (!token) throw new ProviderError(400, "provider_unconfigured", "HubSpot isn't set up on this server. Add HUBSPOT_TOKEN.");
  const results = [];
  for (const c of contacts.slice(0, 50)) {
    if (!c.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email)) { results.push({ key: c.key, status: "skipped", error: "No email from a provider" }); continue; }
    try {
      const up = await call("PATCH", `/crm/v3/objects/contacts/${encodeURIComponent(c.email)}?idProperty=email`, token, { properties: props(c) }, fetchImpl);
      if (up.status === 404) {
        const cr = await call("POST", "/crm/v3/objects/contacts", token, { properties: props(c) }, fetchImpl);
        results.push(cr.status < 300 ? { key: c.key, status: "created", hubspotId: cr.body.id } : { key: c.key, status: "failed", error: (cr.body && cr.body.message) || `HubSpot ${cr.status}` });
      } else results.push(up.status < 300 ? { key: c.key, status: "updated", hubspotId: up.body.id } : { key: c.key, status: "failed", error: (up.body && up.body.message) || `HubSpot ${up.status}` });
    } catch (e) {
      if (e.code === "provider_auth") throw e;
      results.push({ key: c.key, status: "failed", error: e.message });
      if (e.code === "rate_limited") break;
    }
  }
  return { results };
}

/* ---------- full CRM sync ---------- */
// Matching: companies by normalized domain, contacts by email (or a provider-id property if you map one).
// Writes happen only after a dry run that the user approves; the server checks that the approved plan
// is exactly the previewed one. Only mapped properties that exist in the portal are written, and by
// default only into empty fields, so unrelated data in HubSpot isn't overwritten.

export const DEFAULT_MAPPING = {
  company: { name: "name", domain: "domain", website: "website", summary: "description", icpFit: "prospect_icp_fit", intent: "prospect_buying_intent", coverage: "prospect_evidence_coverage", recommendation: "prospect_recommendation" },
  contact: { email: "email", firstName: "firstname", lastName: "lastname", title: "jobtitle", company: "company", committeeRole: "prospect_committee_role", providerId: "" },
  fillEmptyOnly: true,
  alwaysUpdate: ["prospect_icp_fit", "prospect_buying_intent", "prospect_evidence_coverage", "prospect_recommendation", "prospect_committee_role"],
};

const propCache = new Map();
export async function properties(objectType, { token, fetchImpl = fetch } = {}) {
  const k = objectType + ":" + token.slice(-6);
  const c = propCache.get(k);
  if (c && Date.now() - c.at < 300000) return c.names;
  const r = await call("GET", `/crm/v3/properties/${objectType}`, token, null, fetchImpl);
  if (r.status === 403) throw new ProviderError(403, "provider_auth", `The HubSpot token can't read ${objectType} properties. Add the crm.schemas.${objectType}.read scope.`);
  const names = new Set(((r.body && r.body.results) || []).filter((p) => !p.modificationMetadata || !p.modificationMetadata.readOnlyValue).map((p) => p.name));
  propCache.set(k, { names, at: Date.now() });
  return names;
}

export async function testConnection({ token, fetchImpl = fetch } = {}) {
  if (!token) return { ok: false, error: "No token" };
  const out = { ok: true, checks: [] };
  for (const [obj, scope] of [["companies", "crm.objects.companies.read"], ["contacts", "crm.objects.contacts.read"]]) {
    try {
      const r = await call("GET", `/crm/v3/objects/${obj}?limit=1`, token, null, fetchImpl);
      const ok = r.status < 300;
      out.checks.push({ name: `Read ${obj}`, ok, detail: ok ? "OK" : r.status === 403 ? `Missing scope ${scope}` : `HubSpot ${r.status}` });
      if (!ok) out.ok = false;
    } catch (e) { out.ok = false; out.checks.push({ name: `Read ${obj}`, ok: false, detail: e.message }); if (e.code === "provider_auth") break; }
  }
  for (const obj of ["companies", "contacts"]) {
    try { const p = await properties(obj, { token, fetchImpl }); out.checks.push({ name: `${obj} properties`, ok: true, detail: `${p.size} writable properties` }); }
    catch (e) { out.ok = false; out.checks.push({ name: `${obj} properties`, ok: false, detail: e.message }); }
  }
  return out;
}

async function search(objectType, propertyName, value, props, token, fetchImpl) {
  const r = await call("POST", `/crm/v3/objects/${objectType}/search`, token, { filterGroups: [{ filters: [{ propertyName, operator: "EQ", value }] }], properties: props, limit: 3 }, fetchImpl);
  if (r.status >= 300) throw new ProviderError(r.status === 403 ? 403 : 502, r.status === 403 ? "provider_auth" : "provider_error", r.status === 403 ? `The token can't search ${objectType}.` : `HubSpot search failed (${r.status}).`);
  return (r.body && r.body.results) || [];
}

const empty = (v) => v == null || v === "";
function propsFor(fields, map, existing, current, opts) {
  const set = {}, skipped = [];
  for (const [field, prop] of Object.entries(map)) {
    if (!prop || empty(fields[field])) continue;
    if (!existing.has(prop)) { skipped.push(`${prop} (not in your HubSpot)`); continue; }
    const cur = current ? current[prop] : null;
    if (current && opts.fillEmptyOnly && !empty(cur) && !opts.alwaysUpdate.includes(prop)) { if (String(cur) !== String(fields[field])) skipped.push(`${prop} (already set)`); continue; }
    if (current && String(cur ?? "") === String(fields[field])) continue;
    set[prop] = String(fields[field]).slice(0, 65000);
  }
  return { set, skipped };
}

/**
 * Dry run: what would be created, updated or skipped. No writes.
 * input: {companies:[{key, name, domain, website, summary, icpFit, intent, coverage, recommendation}],
 *         contacts:[{key, companyKey, email, firstName, lastName, title, company, committeeRole, providerId}]}
 */
export async function planSync(input, { token, mapping = DEFAULT_MAPPING, fetchImpl = fetch } = {}) {
  const m = Object.assign({}, DEFAULT_MAPPING, mapping || {});
  const opts = { fillEmptyOnly: m.fillEmptyOnly !== false, alwaysUpdate: m.alwaysUpdate || [] };
  const [cProps, pProps] = await Promise.all([properties("companies", { token, fetchImpl }), properties("contacts", { token, fetchImpl })]);
  const items = [];
  for (const c of (input.companies || []).slice(0, 100)) {
    const domain = String(c.domain || "").toLowerCase();
    if (!domain) { items.push({ kind: "company", key: c.key, label: c.name, action: "skip", reason: "No domain to match on" }); continue; }
    try {
      const found = await search("companies", "domain", domain, Object.values(m.company).filter(Boolean), token, fetchImpl);
      if (found.length > 1) { items.push({ kind: "company", key: c.key, label: c.name, action: "skip", reason: `${found.length} HubSpot companies already use ${domain}. Merge them in HubSpot first.` }); continue; }
      const cur = found[0];
      const { set, skipped } = propsFor(c, m.company, cProps, cur ? cur.properties : null, opts);
      items.push({ kind: "company", key: c.key, label: c.name, domain, action: cur ? (Object.keys(set).length ? "update" : "unchanged") : "create", hubspotId: cur ? cur.id : null, properties: cur ? set : Object.assign({ domain }, set), skippedFields: skipped });
    } catch (e) { if (e.code === "provider_auth") throw e; items.push({ kind: "company", key: c.key, label: c.name, action: "error", reason: e.message }); }
  }
  for (const p of (input.contacts || []).slice(0, 300)) {
    const email = String(p.email || "").toLowerCase();
    try {
      let found = [];
      if (email) found = await search("contacts", "email", email, Object.values(m.contact).filter(Boolean), token, fetchImpl);
      else if (m.contact.providerId && p.providerId && pProps.has(m.contact.providerId)) found = await search("contacts", m.contact.providerId, p.providerId, Object.values(m.contact).filter(Boolean), token, fetchImpl);
      if (!email && !found.length) { items.push({ kind: "contact", key: p.key, label: p.firstName ? `${p.firstName} ${p.lastName || ""}`.trim() : p.key, action: "skip", reason: "No verified email to match or create on" }); continue; }
      if (found.length > 1) { items.push({ kind: "contact", key: p.key, label: email, action: "skip", reason: "More than one HubSpot contact matches. Resolve the duplicate first." }); continue; }
      const cur = found[0];
      const { set, skipped } = propsFor(Object.assign({}, p, { email }), m.contact, pProps, cur ? cur.properties : null, opts);
      items.push({ kind: "contact", key: p.key, companyKey: p.companyKey || null, label: email || p.key, action: cur ? (Object.keys(set).length ? "update" : "unchanged") : "create", hubspotId: cur ? cur.id : null, properties: set, skippedFields: skipped });
    } catch (e) { if (e.code === "provider_auth") throw e; items.push({ kind: "contact", key: p.key, label: email || p.key, action: "error", reason: e.message }); }
  }
  const count = (a) => items.filter((i) => i.action === a).length;
  return { items, summary: { create: count("create"), update: count("update"), unchanged: count("unchanged"), skip: count("skip"), error: count("error") } };
}

/** Execute an approved plan. Companies first, then contacts, then company-contact associations. */
export async function applyPlan(plan, { token, fetchImpl = fetch } = {}) {
  const results = [], companyIds = new Map();
  const items = plan.items || [];
  for (const it of items.filter((x) => x.kind === "company")) {
    if (it.hubspotId) companyIds.set(it.key, it.hubspotId);
    if (!["create", "update"].includes(it.action)) { results.push({ key: it.key, kind: it.kind, status: it.action === "unchanged" ? "unchanged" : "skipped", error: it.reason }); continue; }
    try {
      const r = it.action === "create" ? await call("POST", "/crm/v3/objects/companies", token, { properties: it.properties }, fetchImpl) : await call("PATCH", `/crm/v3/objects/companies/${encodeURIComponent(it.hubspotId)}`, token, { properties: it.properties }, fetchImpl);
      if (r.status >= 300) results.push({ key: it.key, kind: it.kind, status: "failed", error: (r.body && r.body.message) || `HubSpot ${r.status}` });
      else { companyIds.set(it.key, r.body.id || it.hubspotId); results.push({ key: it.key, kind: it.kind, status: it.action === "create" ? "created" : "updated", hubspotId: r.body.id || it.hubspotId }); }
    } catch (e) { if (e.code === "provider_auth") throw e; results.push({ key: it.key, kind: it.kind, status: "failed", error: e.message }); }
  }
  for (const it of items.filter((x) => x.kind === "contact")) {
    let id = it.hubspotId;
    if (["create", "update"].includes(it.action)) {
      try {
        const r = it.action === "create" ? await call("POST", "/crm/v3/objects/contacts", token, { properties: it.properties }, fetchImpl) : await call("PATCH", `/crm/v3/objects/contacts/${encodeURIComponent(it.hubspotId)}`, token, { properties: it.properties }, fetchImpl);
        if (r.status >= 300) { results.push({ key: it.key, kind: it.kind, status: "failed", error: (r.body && r.body.message) || `HubSpot ${r.status}` }); continue; }
        id = r.body.id || id;
        results.push({ key: it.key, kind: it.kind, status: it.action === "create" ? "created" : "updated", hubspotId: id });
      } catch (e) { if (e.code === "provider_auth") throw e; results.push({ key: it.key, kind: it.kind, status: "failed", error: e.message }); continue; }
    } else results.push({ key: it.key, kind: it.kind, status: it.action === "unchanged" ? "unchanged" : "skipped", error: it.reason });
    const cid = it.companyKey && companyIds.get(it.companyKey);
    if (id && cid) {
      try {
        const a = await call("PUT", `/crm/v4/objects/contacts/${encodeURIComponent(id)}/associations/default/companies/${encodeURIComponent(cid)}`, token, null, fetchImpl);
        results.push({ key: it.key + "->" + it.companyKey, kind: "association", status: a.status < 300 ? "associated" : "failed", error: a.status < 300 ? null : `HubSpot ${a.status}` });
      } catch (e) { results.push({ key: it.key + "->" + it.companyKey, kind: "association", status: "failed", error: e.message }); }
    }
  }
  const failed = results.filter((r) => r.status === "failed").length, done = results.filter((r) => ["created", "updated", "associated"].includes(r.status)).length;
  return { results, status: failed === 0 ? "succeeded" : done ? "partial" : "failed", summary: { done, failed, skipped: results.filter((r) => r.status === "skipped").length } };
}

/** Read HubSpot records into Prospect Brief shape (import). Paginated with `after`. */
export async function importRecords(objectType, { token, after, limit = 100, fetchImpl = fetch } = {}) {
  const props = objectType === "companies" ? "name,domain,industry,city,state,country,numberofemployees,description" : "email,firstname,lastname,jobtitle,company,hs_linkedin_url";
  const r = await call("GET", `/crm/v3/objects/${objectType}?limit=${Math.min(100, limit)}&properties=${props}${objectType === "contacts" ? "&associations=companies" : ""}${after ? `&after=${encodeURIComponent(after)}` : ""}`, token, null, fetchImpl);
  if (r.status === 403) throw new ProviderError(403, "provider_auth", `The token can't read ${objectType}.`);
  if (r.status >= 300) throw new ProviderError(502, "provider_error", `HubSpot ${r.status}`);
  const rows = ((r.body && r.body.results) || []).map((x) => ({ hubspotId: x.id, properties: x.properties || {}, companyIds: (((x.associations || {}).companies || {}).results || []).map((a) => a.id) }));
  return { records: rows, next: (r.body && r.body.paging && r.body.paging.next && r.body.paging.next.after) || null };
}
