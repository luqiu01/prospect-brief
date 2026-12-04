// Lead discovery logic shared by the server and the page (build.mjs inlines it).
// Pure functions only: no network, no Node or browser APIs.

export const EMPLOYEE_BUCKETS = [
  { v: "1,10", l: "1–10" }, { v: "11,50", l: "11–50" }, { v: "51,200", l: "51–200" },
  { v: "201,500", l: "201–500" }, { v: "501,1000", l: "501–1,000" }, { v: "1001,5000", l: "1,001–5,000" },
  { v: "5001,10000", l: "5,001–10,000" }, { v: "10001,1000000", l: "10,001+" },
];

// Funding stages as people say them, matched against the provider's free-text stage.
export const FUNDING_STAGES = [
  { v: "seed", l: "Seed or angel", re: /seed|angel/i },
  { v: "a", l: "Series A", re: /series\s*a\b/i },
  { v: "b", l: "Series B", re: /series\s*b\b/i },
  { v: "c", l: "Series C+", re: /series\s*[c-j]\b/i },
  { v: "pe", l: "Private equity", re: /private equity|buyout/i },
  { v: "public", l: "Public", re: /public|ipo/i },
  { v: "other", l: "Other venture", re: /venture|debt|grant|convertible|undisclosed/i },
];

export const COMPANY_SIZES = [
  { v: "small", l: "Small (1–50)", ranges: ["1,10", "11,50"] },
  { v: "mid", l: "Mid-market (51–1,000)", ranges: ["51,200", "201,500", "501,1000"] },
  { v: "enterprise", l: "Enterprise (1,001+)", ranges: ["1001,5000", "5001,10000", "10001,1000000"] },
];
export const PER_PAGE = [10, 25, 50, 100];
export const WEB_MAX_PER_CALL = 15;

/** "https://www.Acme.com/about" -> "acme.com". Returns null for anything that isn't a domain. */
export function normalizeDomain(input) {
  let s = String(input == null ? "" : input).trim().toLowerCase();
  if (!s) return null;
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/^mailto:/, "");
  s = s.split(/[/?#\s]/)[0].replace(/^.*@/, "").replace(/:\d+$/, "").replace(/\.+$/, "");
  s = s.replace(/^www\d*\./, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s)) return null;
  if (s.split(".").some((p) => !p || p.startsWith("-") || p.endsWith("-"))) return null;
  return s;
}

const UNKNOWN = /^(unknown|n\/?a|none|null|not (available|found|stated|disclosed)|-|—|\?)$/i;
/** Empty-ish or placeholder values become null so the UI shows "Unknown". */
export function clean(v) {
  if (v == null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v).trim();
  return !s || UNKNOWN.test(s) ? null : s;
}

const https = (u) => (typeof u === "string" && /^https:\/\/[^\s]+$/i.test(u.trim()) ? u.trim() : null);

/** Every record leaves here with the same keys; unknown values are null. */
export function normalizeRecord(r, provider) {
  r = r && typeof r === "object" ? r : {};
  const f = r.funding && typeof r.funding === "object" ? r.funding : {};
  const emp = r.employees == null || r.employees === "" ? null : Number(String(r.employees).replace(/[^\d.]/g, ""));
  const sources = [];
  const seen = new Set();
  for (const s of Array.isArray(r.sources) ? r.sources : []) {
    const url = https(typeof s === "string" ? s : s && s.url);
    if (url && !seen.has(url)) { seen.add(url); sources.push({ url, label: clean(s && s.label) || labelFor(url) }); }
  }
  const domain = normalizeDomain(r.domain) || normalizeDomain(r.website);
  return {
    id: clean(r.id) || (domain ? "d:" + domain : "n:" + String(r.name || "").toLowerCase()),
    name: clean(r.name),
    domain,
    website: domain ? "https://" + domain : null,
    industry: clean(r.industry),
    location: clean(r.location),
    employees: Number.isFinite(emp) && emp > 0 ? Math.round(emp) : null,
    employeesRange: clean(r.employeesRange),
    funding: { stage: clean(f.stage), total: clean(f.total), lastRound: clean(f.lastRound) },
    description: clean(r.description),
    productCategory: clean(r.productCategory),
    tech: (Array.isArray(r.tech) ? r.tech : []).map(clean).filter(Boolean).slice(0, 30),
    buyingSignals: (Array.isArray(r.buyingSignals) ? r.buyingSignals : []).map((b) => ({ text: clean(b && b.text), when: clean(b && b.when), url: https(b && b.url) })).filter((b) => b.text).slice(0, 8),
    linkedin: https(r.linkedin),
    sources,
    fieldSources: r.fieldSources && typeof r.fieldSources === "object" ? r.fieldSources : {},
    verification: clean(r.verification) || null,
    enrichment: clean(r.enrichment) || null,
    lastUpdated: clean(r.lastUpdated) || null,
    provider: provider || clean(r.provider) || "unknown",
  };
}

export const VERIFICATION_LABEL = {
  provider_reported: "Provider-reported", name_on_site: "Name found on its website", name_not_on_site: "Website doesn't name this company",
  site_unreachable: "Website didn't load", user_provided: "From your file", demo: "Demo, fictional",
};

/** Does the domain plausibly belong to the company name? A hint, not proof. */
export function nameDomainCheck(name, domain) {
  if (!name || !domain) return "unknown";
  const label = domain.split(".").slice(0, -1).join("").replace(/[^a-z0-9]/g, "");
  const words = String(name).toLowerCase().replace(/&/g, "and").replace(/\b(inc|llc|ltd|co|corp|corporation|company|the|group|gmbh|plc|holdings)\b\.?/g, " ").split(/[^a-z0-9]+/).filter(Boolean);
  if (!words.length || !label) return "unknown";
  const joined = words.join(""), initials = words.map((w) => w[0]).join("");
  if (label.includes(joined) || joined.includes(label) || (initials.length > 1 && label.startsWith(initials))) return "consistent";
  return words.some((w) => w.length > 2 && label.includes(w)) ? "consistent" : "unclear";
}

/** Check one record against the filters the user asked for. Unknown is never counted as a match. */
export function checkFilters(r, f) {
  const out = [];
  const add = (filter, status, detail) => out.push({ filter, status, detail });
  const has = (hay, n) => String(hay || "").toLowerCase().includes(String(n).toLowerCase());
  if (f.industry) add("Industry", r.industry == null ? "unknown" : has(r.industry, f.industry) ? "match" : "mismatch", r.industry || "Unknown");
  const locs = allLocations(f);
  if (locs.length) {
    const parts = (l) => String(l).split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
    add("Location", r.location == null ? "unknown" : locs.some((l) => parts(l).every((p) => has(r.location, p))) ? "match" : "mismatch", r.location || "Unknown");
  }
  const ranges = allRanges(f);
  if (ranges.length) { const m = inRanges(r.employees, ranges); add("Employees", m == null ? (r.employeesRange ? "unknown" : "unknown") : m ? "match" : "mismatch", r.employees != null ? String(r.employees) : r.employeesRange || "Unknown"); }
  if (f.funding.length) { const m = fundingMatch(r.funding.stage, f.funding); add("Funding stage", m == null ? "unknown" : m ? "match" : "mismatch", r.funding.stage || "Unknown"); }
  if (f.keywords.length) {
    const hay = [r.name, r.description, r.industry, r.productCategory].join(" ");
    const stem = (k) => (k.length > 4 && /s$/i.test(k) ? k.replace(/(es|s)$/i, "") : k);
    const m = f.keywords.some((k) => has(hay, k) || has(hay, stem(k)));
    // Apollo matches keywords on data we don't receive, so a provider result is never marked a mismatch on keywords alone.
    add("Keywords", m ? "match" : (r.description || r.industry) && r.provider !== "apollo" ? "mismatch" : "unknown", "");
  }
  if (f.tech.length) { const m = r.tech.length ? f.tech.some((t) => r.tech.some((x) => has(x.replace(/_/g, " "), t.replace(/_/g, " ")))) : null; add("Technology", m == null ? "unknown" : m ? "match" : "mismatch", r.tech.join(", ") || "Unknown"); }
  return { checks: out, match: out.filter((c) => c.status === "match").length, mismatch: out.filter((c) => c.status === "mismatch").length, unknown: out.filter((c) => c.status === "unknown").length };
}

/** City, state and country fields become one location; plus any extra locations. */
export function allLocations(f) {
  const one = [f.city, f.state, f.country].filter(Boolean).join(", ");
  return (one ? [one] : []).concat(f.locations || []);
}
/** Size presets, ticked ranges and a custom min/max become Apollo-style "min,max" ranges. */
export function allRanges(f) {
  const set = new Set(f.employees || []);
  for (const s of f.sizes || []) { const p = COMPANY_SIZES.find((x) => x.v === s); if (p) p.ranges.forEach((r) => set.add(r)); }
  if (f.empMin != null || f.empMax != null) set.add(`${f.empMin ?? 1},${f.empMax ?? 1000000}`);
  return [...set];
}

function labelFor(url) {
  try {
    const h = new URL(url).hostname.replace(/^www\./, "");
    if (/linkedin\.com$/.test(h)) return "LinkedIn";
    if (/crunchbase\.com$/.test(h)) return "Crunchbase";
    return h;
  } catch (_) { return "Source"; }
}

const keyOf = (r) => r.domain || (r.name ? "name:" + r.name.toLowerCase().replace(/\s+/g, " ").trim() : null);

/** Keeps the first record per domain and fills its gaps from later duplicates. */
export function dedupeByDomain(records) {
  const out = new Map();
  for (const r of records) {
    const k = keyOf(r);
    if (!k) continue;
    const have = out.get(k);
    if (!have) { out.set(k, r); continue; }
    for (const f of ["name", "industry", "location", "employees", "employeesRange", "description", "linkedin"]) if (have[f] == null && r[f] != null) have[f] = r[f];
    for (const f of ["stage", "total", "lastRound"]) if (have.funding[f] == null && r.funding[f] != null) have.funding[f] = r.funding[f];
    const urls = new Set(have.sources.map((s) => s.url));
    for (const s of r.sources) if (!urls.has(s.url)) have.sources.push(s);
  }
  return [...out.values()];
}

/** true / false when the stage is known, null when it isn't (or no stage filter is set). */
export function fundingMatch(stage, wanted) {
  if (!Array.isArray(wanted) || !wanted.length) return null;
  if (!stage) return null;
  return wanted.some((w) => { const f = FUNDING_STAGES.find((x) => x.v === w); return f ? f.re.test(stage) : false; });
}

export function inRanges(n, ranges) {
  if (!Array.isArray(ranges) || !ranges.length) return true;
  if (n == null) return null;
  return ranges.some((r) => { const [a, b] = String(r).split(",").map(Number); return n >= a && n <= b; });
}

export function bucketLabel(n) {
  if (n == null) return null;
  const b = EMPLOYEE_BUCKETS.find((x) => { const [a, c] = x.v.split(",").map(Number); return n >= a && n <= c; });
  return b ? b.l : null;
}

/** Trim and bound user filters the same way on both sides. */
export function cleanFilters(f) {
  f = f && typeof f === "object" ? f : {};
  const list = (v, n = 20) => (Array.isArray(v) ? v : String(v || "").split(","))
    .map((x) => String(x).trim()).filter(Boolean).slice(0, n).map((x) => x.slice(0, 80));
  const perPage = PER_PAGE.includes(Number(f.perPage)) ? Number(f.perPage) : 25;
  const n = (v) => (v === "" || v == null || !Number.isFinite(Number(v)) ? null : Math.max(1, Math.min(1000000, Math.round(Number(v)))));
  let empMin = n(f.empMin), empMax = n(f.empMax);
  if (empMin != null && empMax != null && empMin > empMax) [empMin, empMax] = [empMax, empMin];
  return {
    industry: String(f.industry || "").trim().slice(0, 80),
    country: String(f.country || "").trim().slice(0, 60),
    state: String(f.state || "").trim().slice(0, 60),
    city: String(f.city || "").trim().slice(0, 60),
    sizes: list(f.sizes).filter((v) => COMPANY_SIZES.some((s) => s.v === v)),
    empMin, empMax,
    tech: list(f.tech, 15).map((t) => t.toLowerCase()),
    locations: list(f.locations),
    employees: list(f.employees).filter((v) => EMPLOYEE_BUCKETS.some((b) => b.v === v)),
    funding: list(f.funding).filter((v) => FUNDING_STAGES.some((s) => s.v === v)),
    keywords: list(f.keywords),
    titles: list(f.titles, 10),
    perPage,
  };
}

/* ---------- demo data: fictional companies on the reserved .example domain ---------- */
const DC = (name, domain, industry, location, employees, stage, total, lastRound, description, tech = []) => ({ name, domain, industry, location, employees, funding: { stage, total, lastRound }, description, tech, sources: [] });
export const DEMO_COMPANIES = [
  DC("Lantern Hall Events", "lanternhall.example", "Events services", "San Jose, California, United States", 42, null, null, null, "Banquet hall for weddings and galas, up to 400 guests."),
  DC("Copper Oak Banquets", "copperoak.example", "Hospitality", "Fremont, California, United States", 85, null, null, null, "Two-room banquet venue for weddings and corporate dinners."),
  DC("Bay Crescent Hotel Group", "baycrescent.example", "Hospitality", "San Francisco, California, United States", 640, "Private Equity", "$48M", "2025-03", "Boutique hotels with ballrooms and event teams."),
  DC("Mesa Verde Weddings", "mesaverde.example", "Events services", "Oakland, California, United States", 18, null, null, null, "Wedding planning for 150 to 300 guest weddings."),
  DC("Seatlight", "seatlight.example", "Computer software", "Palo Alto, California, United States", 34, "Seed", "$4.2M", "2025-09", "Floor plan software for event venues.", ["salesforce", "hubspot", "stripe"]),
  DC("Tablegrid", "tablegrid.example", "Computer software", "Austin, Texas, United States", 120, "Series A", "$18M", "2026-02", "Booking and floor management for restaurants.", ["salesforce", "aws", "stripe"]),
  DC("Harborview Catering Co.", "harborviewcatering.example", "Food & beverages", "Sausalito, California, United States", 60, null, null, null, "Full-service catering for weddings and nonprofit galas."),
  DC("Gala Ops", "galaops.example", "Computer software", "New York, New York, United States", 260, "Series B", "$52M", "2025-11", "Event operations platform for nonprofits.", ["hubspot", "aws"]),
  DC("Ridgeline Country Club", "ridgelinecc.example", "Leisure, travel & tourism", "Los Gatos, California, United States", 150, null, null, null, "Private club with member galas and weddings."),
  DC("Jade Garden Seafood", "jadegarden.example", "Restaurants", "Milpitas, California, United States", 55, null, null, null, "Cantonese banquet restaurant, 50 tables."),
  DC("Venuely", "venuely.example", "Computer software", "San Francisco, California, United States", 410, "Series C", "$120M", "2024-06", "Venue sourcing marketplace for corporate events.", ["salesforce", "google analytics"]),
  DC("Pacific Ballroom", "pacificballroom.example", "Events services", "Santa Clara, California, United States", null, null, null, null, "Ballroom rentals for quinceañeras and weddings."),
  DC("Northstar Conference Center", "northstarcc.example", "Events services", "Sacramento, California, United States", 230, null, null, null, "Conference and banquet center, 1,200 seats."),
  DC("Plume Planning", "plumeplanning.example", "Events services", "Seattle, Washington, United States", 9, null, null, null, "Boutique wedding planners."),
  DC("Ember Hospitality", "emberhospitality.example", "Hospitality", "Los Angeles, California, United States", 1800, "Public", null, null, "Hotel operator with 14 properties on the West Coast."),
  DC("RSVPly", "rsvply.example", "Computer software", "Denver, Colorado, United States", 22, "Seed", "$2.5M", "2026-05", "Guest list and RSVP tools for planners.", ["stripe"]),
  DC("Golden Gate Gatherings", "gggatherings.example", "Events services", "San Francisco, California, United States", 14, null, null, null, null),
  DC("Willow Creek Estate", "willowcreek.example", "Events services", "Napa, California, United States", 38, null, null, null, "Vineyard wedding venue, seated dinners for 220."),
  DC("Feastworks", "feastworks.example", "Computer software", "Boston, Massachusetts, United States", 95, "Series A", "$14M", "2025-07", "Catering order management software.", ["hubspot"]),
  DC("Lotus Pavilion", "lotuspavilion.example", "Restaurants", "Cupertino, California, United States", 70, null, null, null, "Banquet restaurant for weddings and red egg parties."),
  DC("Summit Event Partners", "summitevents.example", "Events services", "San Mateo, California, United States", 310, "Private Equity", null, "2023-10", "Corporate event production."),
  DC("Brightside Venues", "brightside.example", "Hospitality", "San Diego, California, United States", 120, null, null, null, "Three waterfront event venues."),
  DC("Cardinal Hall", "cardinalhall.example", "Nonprofit organization management", "Palo Alto, California, United States", 25, null, null, null, "Community hall rented for fundraisers."),
  DC("Ticketvine", "ticketvine.example", "Computer software", "Toronto, Ontario, Canada", 540, "Series B", "$61M", "2024-12", "Ticketing for mid-size events.", ["salesforce", "aws"]),
];

const has = (hay, needle) => String(hay || "").toLowerCase().includes(String(needle).toLowerCase());

/** Filters and pages the demo companies with the same rules the live providers follow. */
export function runDemo(filters, page = 1) {
  const f = cleanFilters(filters);
  const all = DEMO_COMPANIES.map((c) => normalizeRecord(Object.assign({}, c, { verification: "demo", enrichment: "demo" }), "demo")).filter((r) => checkFilters(r, f).mismatch === 0);
  const per = f.perPage, p = Math.max(1, Math.floor(Number(page) || 1));
  const total = all.length, totalPages = Math.max(1, Math.ceil(total / per));
  const records = all.slice((p - 1) * per, p * per).map((r) => Object.assign(r, { fundingMatch: fundingMatch(r.funding.stage, f.funding) }));
  return { provider: "demo", demo: true, records, pagination: { page: p, perPage: per, total, totalPages }, warnings: [] };
}

/** CSV cell that spreadsheets won't run as a formula. */
export function csvSafe(v) {
  let s = String(v == null ? "" : v);
  if (/^[=+\-@\t\r|]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
