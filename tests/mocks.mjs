// Local stand-ins for end-to-end tests. No real APIs are called.
//   :4101  fake Claude Messages API (briefs, batch scoring, web discovery)
//   :4102  fake Apollo API (organization search + bulk enrich)
//   :4103  fake company website
import http from "node:http";

const json = (res, status, obj, headers = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(JSON.stringify(obj)); };
const body = async (req) => { let raw = ""; for await (const c of req) raw += c; return raw; };

const RESEARCH = {
  company: { name: "Jade Palace Banquet", one_liner: "Banquet restaurant <b>test</b> for weddings.", segment: "Banquet restaurant", location: "Milpitas, CA", cites: ["C1"] },
  read: "Work it now. Second ballroom doubles seating work.",
  claims: [
    { id: "C1", type: "fact", text: "Seats up to 500 guests", evidence: [{ source: "W1", quote: "Seated banquets up to 500 guests" }] },
    { id: "C2", type: "fact", text: "Opened a second ballroom in October 2026", evidence: [{ source: "N1", quote: "opened a second ballroom in October 2026" }] },
    { id: "C3", type: "fact", text: "Has 80 staff", evidence: [{ source: "W1", quote: "We have 80 staff" }] },
  ],
  overview: { text: "Banquet restaurant in Milpitas.", claim_ids: ["C1"] },
  assessments: [{ criterion: "Seated events per month", assessment: "strong", claim_ids: ["C1"] }, { criterion: "Typical guest count", assessment: "strong", claim_ids: ["C1"] }, { criterion: "Who does seating today", assessment: "unknown", claim_ids: [] }, { criterion: "Timing", assessment: "strong", claim_ids: ["C2"] }],
  signals: [{ type: "expansion", when: "2026-10", signal: "Second ballroom opened", why: "More events", observed: true, claim_ids: ["C2"] }],
  pains: [{ pain: "Manual seating", basis: "hypothesis", evidence: "Round tables of 10", claim_ids: [] }],
  committee: [{ role: "Champion", title: "Banquet manager", name: "Amy Chen", cares_about: "Fewer mistakes", approach: "Lead with late changes", claim_ids: [] }],
  openers: [{ line: "With the second ballroom open, you're seating two banquets a night.", claim_ids: ["C2"] }, { line: "Loved your talk last week.", claim_ids: ["C2"] }],
  sequence: [{ day: 1, channel: "email", purpose: "Open", subject: "new ballroom", body: "Hi Amy,\n\nWith the second ballroom open, you're seating two banquets a night.\n\nWe seat lists fast.\n\nLu", claim_ids: ["C2"] }, { day: 3, channel: "call", purpose: "Call", subject: "", body: "Ask how seating works.", claim_ids: [] }],
  call: { opener: "Hi Amy, it's Lu.", voicemail: "Hi Amy, Lu here.", discovery: [{ area: "Pain", question: "How do you seat?" }], objections: [{ objection: "We use Excel", response: "How long does it take?" }] },
  strategy: { text: "Lead with the new ballroom.", claim_ids: ["C2"] },
  next_step: "Call Tuesday 2pm.", unknowns: ["Who decides"],
};
const BRIEF = {
  company: { name: "Jade Palace Banquet", website: "jadepalace.test", one_liner: "Banquet restaurant <b>test</b> for weddings.", segment: "Banquet restaurant", size_signal: "Up to 500 guests", location: "Milpitas, CA" },
  read: "Work it now. Second ballroom doubles seating work.",
  scorecard: [{ criterion: "Seated events per month", score: 5, evidence: "Weekly banquets", source: "website" }, { criterion: "Timing", score: 4, evidence: "New room", source: "news" }],
  signals: [{ when: "Oct 2026", signal: "Second ballroom opened", source: "news", why: "More events" }],
  pains: [{ pain: "Manual seating", evidence: "Round tables of 10", confidence: "high" }], risks: ["Planner may own seating"],
  committee: [{ role: "Champion", title: "Banquet manager", name: "Amy Chen", cares_about: "Fewer mistakes", approach: "Lead with late changes" }],
  openers: ["Saw the new ballroom.", "Seating 500 by hand is a lot.", "Busy January ahead."],
  sequence: [{ day: 1, channel: "email", purpose: "Open", subject: "new ballroom", body: "Hi Amy,\n\nSaw the new ballroom.\n\nWe seat lists fast.\n\nLu" }, { day: 3, channel: "call", purpose: "Call", subject: "", body: "Ask how seating works." }],
  call: { opener: "Hi Amy, it's Lu.", voicemail: "Hi Amy, Lu here.", discovery: [{ area: "Pain", question: "How do you seat?" }], objections: [{ objection: "We use Excel", response: "How long does it take?" }] },
  next_step: "Call Tuesday 2pm.", unknowns: ["Who decides"],
};

http.createServer(async (req, res) => {
  const b = JSON.parse((await body(req)) || "{}");
  const prompt = (b.messages && b.messages[0] && b.messages[0].content) || "";
  if (prompt.includes("COMPANY DISCOVERY TASK")) {
    const skip = (prompt.match(/already found: ([^\n]+)/) || [, ""])[1];
    const pool = [
      { name: "Verified Venue Co", domain: "verifiedvenue.test", industry: "Events services", location: "San Jose, California", employees: "11-50", funding_stage: null, description: "Wedding venue.", sources: ["https://directory.test/venues"] },
      { name: "Second Hall", domain: "secondhall.test", industry: null, location: null, employees: null, description: null, sources: ["https://directory.test/venues"] },
      { name: "Invented Corp", domain: "invented.test", sources: ["https://never-searched.test/x"] },
    ].filter((c) => !skip.includes(c.domain));
    return json(res, 200, { content: [
      { type: "server_tool_use", id: "s1", name: "web_search", input: { query: "venues" } },
      { type: "web_search_tool_result", tool_use_id: "s1", content: [{ type: "web_search_result", url: "https://directory.test/venues", title: "Venue directory" }] },
      { type: "text", text: JSON.stringify({ companies: pool.slice(0, 2).concat(pool.filter((c) => c.name === "Invented Corp")) }) },
    ] });
  }
  if (prompt.includes("\nROWS\n")) {
    const ids = [...prompt.matchAll(/row_id: (\S+)/g)].map((m) => m[1]);
    const crit = [...prompt.matchAll(/^\d+\. (.+?) \(weight/gm)].map((m) => m[1]);
    const levels = ["strong", "partial", "weak", "no_match", "unknown"];
    return json(res, 200, { content: [{ type: "text", text: JSON.stringify(ids.map((id, k) => ({
      row_id: id, one_liner: `Mock company ${id}`,
      criteria: crit.map((c) => ({ criterion: c, assessment: levels[k % levels.length], basis: "notes", why: "from the row notes" })),
      signals: k === 0 ? [{ type: "expansion", description: "Opened a second room", when: new Date().toISOString().slice(0, 7), observed: true, basis: "notes" }] : [],
      pain_hypothesis: "Manual seating", target_title: "Events manager", opener: `Opener for row ${id}, with a "quote"`, opener_basis: "notes", subject: "seating",
    }))) }] });
  }
  if (prompt.includes("Search the web for news and announcements")) {
    return json(res, 200, { content: [
      { type: "web_search_tool_result", tool_use_id: "s1", content: [{ type: "web_search_result", url: "https://news.example.com/jade-palace-expands", title: "Jade Palace adds a second ballroom", page_age: "October 2026" }] },
      { type: "text", text: "Jade Palace opened a second ballroom.", citations: [{ type: "web_search_result_location", url: "https://news.example.com/jade-palace-expands", title: "Jade Palace adds a second ballroom", cited_text: "Jade Palace opened a second ballroom in October 2026, adding 200 seats." }] },
    ] });
  }
  if (prompt.includes('{"variants":[')) {
    return json(res, 200, { content: [{ type: "text", text: JSON.stringify({ variants: [
      { label: "Ballroom angle", subject: "second ballroom", body: "Hi Amy,\n\nWith the second ballroom open, you're likely seating two banquets on some nights. How are you handling the seating charts?\n\nLu", claim_ids: ["C2"] },
      { label: "Familiar", subject: "following up", body: "Great chatting with you last week. As we discussed, here's the info.", claim_ids: [] },
    ] }) }] });
  }
  if (prompt.includes("Build a go-to-market playbook")) {
    return json(res, 200, { content: [{ type: "text", text: JSON.stringify({
      facts: { companyName: { value: "Jade Palace Banquet", sources: ["W1"], excerpt: "Seated banquets up to 500 guests" }, product: { value: "Banquet venue for 500 guests", sources: ["W1"], excerpt: "Seated banquets up to 500 guests" }, pricing: { value: "$99 per guest", sources: ["W1"], excerpt: "Packages from $99 per guest" } },
      recommendations: { icp: "Couples and associations planning 200+ guest banquets", personas: [{ title: "Bride or groom", role: "Decision maker", cares_about: "Price" }], criteria: [{ name: "Guest count", weight: 3, look_for: "200+" }, { name: "Date flexibility", weight: 1, look_for: "weekday" }, { name: "Budget", weight: 2, look_for: "x" }], discover: { industry: "", keywords: ["wedding"], titles: ["Event planner"] } },
    }) }] });
  }
  return json(res, 200, { content: [{ type: "text", text: "```json\n" + JSON.stringify(RESEARCH) + "\n```" }] });
}).listen(4101);

// Apollo: 60 companies; every 7th shares a domain with the one before (to test dedupe);
// only even-numbered companies have enrichment data (to test Unknown).
const org = (n) => ({ id: "org" + n, name: `Mock Venue ${n}`, website_url: `http://www.mockvenue${n % 7 === 0 ? n - 1 : n}.test`, primary_domain: `mockvenue${n % 7 === 0 ? n - 1 : n}.test`, linkedin_url: `http://www.linkedin.com/company/mockvenue${n}` });
http.createServer(async (req, res) => {
  const raw = await body(req);
  const u = new URL(req.url, "http://x");
  // HubSpot companies, properties and associations (local stand-in for e2e)
  if (u.pathname.startsWith("/crm/") && req.headers.authorization !== "Bearer hs-test") return json(res, 401, { message: "bad token" });
  if (u.pathname.startsWith("/crm/v3/properties/")) {
    const names = u.pathname.endsWith("companies") ? ["name", "domain", "website", "description", "industry"] : ["email", "firstname", "lastname", "jobtitle", "company"];
    return json(res, 200, { results: names.map((name) => ({ name, modificationMetadata: { readOnlyValue: false } })).concat([{ name: "hs_object_id", modificationMetadata: { readOnlyValue: true } }]) });
  }
  if (u.pathname.startsWith("/crm/v4/")) return json(res, 200, {});
  if (u.pathname === "/crm/v3/objects/companies/search") {
    const v = JSON.parse(raw).filterGroups[0].filters[0].value;
    return json(res, 200, { results: v === "existing.test" ? [{ id: "c-ex", properties: { name: "Existing Co", domain: "existing.test", description: "Kept as is" } }] : [] });
  }
  if (u.pathname.startsWith("/crm/v3/objects/companies")) {
    if (req.method === "GET") return json(res, 200, { results: [{ id: "c1", properties: { name: "Imported Venue", domain: "importedvenue.test", city: "San Jose", industry: "Events" } }, { id: "c2", properties: { name: "Jade Palace dup", domain: "127.0.0.1" } }], paging: null });
    if (req.method === "PATCH") return json(res, 200, { id: u.pathname.split("/").pop() });
    return json(res, 201, { id: "hc-" + Math.random().toString(36).slice(2, 6) });
  }
  if (u.pathname === "/crm/v3/objects/contacts/search") return json(res, 200, { results: [] });
  if (u.pathname.startsWith("/crm/v3/objects/contacts")) {
    if (req.headers.authorization !== "Bearer hs-test") return json(res, 401, { message: "bad token" });
    if (req.method === "PATCH") return json(res, 404, { message: "not found" });
    return json(res, 201, { id: "hs-" + Math.random().toString(36).slice(2, 6) });
  }
  if (req.headers["x-api-key"] !== "apollo-test-key") return json(res, 401, { error: "Invalid access credentials." });
  if (u.pathname.endsWith("/mixed_companies/search")) {
    const kw = u.searchParams.getAll("q_organization_keyword_tags[]");
    if (kw.includes("ratelimit")) return json(res, 429, { message: "The maximum number of api calls allowed for api/v1/mixed_companies/search is 600 times per hour." }, { "retry-after": "3" });
    if (kw.includes("nothing")) return json(res, 200, { organizations: [], pagination: { page: 1, per_page: 25, total_entries: 0, total_pages: 0 } });
    const page = Number(u.searchParams.get("page")) || 1, per = Number(u.searchParams.get("per_page")) || 25, total = 60;
    const orgs = [];
    for (let i = (page - 1) * per + 1; i <= Math.min(total, page * per); i++) orgs.push(org(i));
    return json(res, 200, { organizations: orgs, pagination: { page, per_page: per, total_entries: total, total_pages: Math.ceil(total / per) } });
  }
  if (u.pathname.endsWith("/mixed_people/api_search")) {
    const people = [["p1", "Dana", "Le***", "Director of Events"], ["p2", "Sam", "Ro***", "Banquet Manager"], ["p3", "Ola", "Ne***", "Owner"]].map(([id, f, l, t]) => ({ id, first_name: f, last_name_obfuscated: l, title: t, has_email: id !== "p3", organization: { name: "Mock Venue 2" } }));
    return json(res, 200, { people, total_entries: 3 });
  }
  if (u.pathname.endsWith("/people/bulk_match")) {
    const ids = (JSON.parse(raw || "{}").details || []).map((d) => d.id);
    return json(res, 200, { matches: ids.map((id) => (id === "p3" ? null : { id, name: id === "p1" ? "Dana Lee" : "Sam Rosen", title: id === "p1" ? "Director of Events" : "Banquet Manager", email: `${id}@mockvenue2.test`, email_status: "verified", seniority: id === "p1" ? "director" : "manager", departments: ["master_operations"], linkedin_url: `http://www.linkedin.com/in/${id}`, organization: { name: "Mock Venue 2", primary_domain: "mockvenue2.test" } })), credits_consumed: 2 });
  }
  if (u.pathname.endsWith("/organizations/bulk_enrich")) {
    const doms = u.searchParams.getAll("domains[]");
    const orgs = doms.map((d) => Number(d.match(/\d+/)[0])).filter((n) => n % 2 === 0).map((n) => ({
      primary_domain: `mockvenue${n}.test`, name: `Mock Venue ${n}`, industry: "events services", city: "San Jose", state: "California", country: "United States",
      estimated_num_employees: 20 + n, latest_funding_stage: n % 4 === 0 ? "Series A" : null, total_funding_printed: n % 4 === 0 ? "12M" : null, latest_funding_round_date: n % 4 === 0 ? "2026-01-15" : null,
      short_description: `Venue number ${n}.`,
    }));
    return json(res, 200, { organizations: orgs, missing_records: doms.length - orgs.length });
  }
  json(res, 404, { error: "not found" });
}).listen(4102);

const pages = {
  "/": `<html><head><title>Jade Palace Banquet</title><meta name="description" content="Milpitas banquet hall"></head><body><a href="/about">About us</a><h1>Welcome &amp; enjoy</h1><p>Seated banquets up to 500 guests.</p></body></html>`,
  "/about": `<html><body><p>Our second ballroom opened in 2026.</p></body></html>`,
};
http.createServer((req, res) => {
  const p = pages[req.url];
  if (!p) { res.statusCode = 404; return res.end("nf"); }
  res.setHeader("content-type", "text/html"); res.end(p);
}).listen(4103);
console.log("mocks ready");
