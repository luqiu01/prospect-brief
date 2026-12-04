/* ---------- discover leads ---------- */
const PROV = { apollo: "Apollo", web: "Web search", csv: "CSV file", demo: "Demo" };
const DF0 = () => ({ industry: "", country: "", state: "", city: "", locations: [], sizes: [], employees: [], empMin: null, empMax: null, funding: [], keywords: [], tech: [], titles: [], perPage: 25 });
S.disc = {
  provider: local.get("pb2.discProvider", null),
  filters: Object.assign(DF0(), local.get("pb2.discFilters", {})),
  enrich: local.get("pb2.discEnrich", true),
  results: [], pagination: null, warnings: [], ran: null, used: null, demo: false,
  loading: false, error: null, retryUntil: 0, ctl: null,
  selected: new Map(), q: "", sort: "provider", hideMismatch: true, onlyConfirmed: false, cache: new Map(), csvRecords: [], csvName: "",
};
const provOk = (p) => p === "demo" || p === "csv" || Boolean(S.server && S.server.discovery && S.server.discovery[p]);
const provWhy = (p) => {
  if (provOk(p)) return "";
  if (!S.server) return "Needs the deployed version. API keys live on the server, never in this page.";
  return p === "apollo" ? "Not set up. Add APOLLO_API_KEY to the server's environment." : "Not set up. Needs ANTHROPIC_API_KEY with web search on.";
};
function currentProvider() {
  const d = S.disc;
  if (d.provider && provOk(d.provider)) return d.provider;
  return provOk("apollo") ? "apollo" : provOk("web") ? "web" : "demo";
}
const keyOfRec = (r) => r.domain || r.id;
const accountDomains = () => new Set(all().map((a) => normalizeDomain(a.website)).filter(Boolean));
const unk = '<span class="unk">Unknown</span>';
const splitList = (v, sep) => String(v || "").split(sep).map((x) => x.trim()).filter(Boolean);

function vDiscover() {
  const d = S.disc, f = d.filters, prov = currentProvider();
  const chip = (k, v, l) => `<button type="button" data-act="dfChip" data-k="${k}" data-v="${esc(v)}" aria-pressed="${f[k].includes(v)}">${esc(l)}</button>`;
  const waiting = d.retryUntil > Date.now();
  const credits = prov === "apollo" ? `About ${1 + (d.enrich ? f.perPage : 0)} Apollo credits per page${d.enrich ? " (1 for the search, 1 per company for details)" : ""}.` : "";
  return `<div class="top"><div><h1>Discover leads</h1><p class="lede">Find companies that fit, check what's known about them, and send the good ones to Accounts or straight into ICP scoring. Nothing is filled in by guesswork: if a fact can't be verified, it says Unknown.</p></div></div>
  <div class="disc">
  <form class="panel fpanel" id="discForm" autocomplete="off">
    <div class="f"><label>Source</label><div class="seg" role="group" aria-label="Source">${["apollo", "web", "csv", "demo"].map((p) => `<button type="button" data-act="dprov" data-v="${p}" aria-pressed="${prov === p}" ${provOk(p) ? "" : "disabled"} title="${esc(provWhy(p))}">${PROV[p]}</button>`).join("")}</div>
      <p class="provnote">${prov === "apollo" ? "Apollo's company database. Uses your Apollo credits." : prov === "web" ? "Claude searches the web. Slower, up to 15 at a time, more Unknowns. Each company must come from a page the search returned, and its own website is checked for its name." : prov === "csv" ? "Your own list. Fields are marked as provided by you. Filters below are checked against what the file contains." : "<b>Demo mode.</b> Fictional companies for trying the flow. Not real leads."}${!provOk("apollo") && prov !== "apollo" ? `<br>Apollo: ${esc(provWhy("apollo"))}` : ""}</p></div>
    <div class="f"><label for="df-industry">Industry</label><input id="df-industry" data-df="industry" value="${esc(f.industry)}" placeholder="hospitality">${prov === "apollo" ? '<p class="hint">Apollo matches its own industry names exactly, such as "hospitality" or "events services".</p>' : ""}</div>
    ${prov === "csv" ? `<div class="f"><label for="df-csv">CSV file</label><input type="file" id="df-csv" accept=".csv,text/csv"><p class="hint">${d.csvName ? `${esc(d.csvName)}: ${d.csvRecords.length} companies after removing duplicates.` : "Needs a company or domain column. Industry, location, employees, funding and description columns are used if present."}</p></div>` : ""}
    <div class="g3" style="gap:0 8px"><div class="f"><label for="df-country">Country</label><input id="df-country" data-df="country" value="${esc(f.country)}" placeholder="United States"></div><div class="f"><label for="df-state">State</label><input id="df-state" data-df="state" value="${esc(f.state)}" placeholder="California"></div><div class="f"><label for="df-city">City</label><input id="df-city" data-df="city" value="${esc(f.city)}" placeholder="San Jose"></div></div>
    <div class="f"><label for="df-locations">More locations</label><input id="df-locations" data-df="locations" data-sep=";" value="${esc(f.locations.join("; "))}" placeholder="Oakland, California; Austin, Texas"><p class="hint">Optional. Separate with a semicolon.</p></div>
    <div class="f"><label>Company size</label><div class="chips">${COMPANY_SIZES.map((x) => chip("sizes", x.v, x.l)).join("")}</div></div>
    <div class="f"><label>Employee count</label><div class="g2" style="gap:0 8px"><input id="df-empMin" data-df="empMin" inputmode="numeric" value="${f.empMin ?? ""}" placeholder="Min" aria-label="Minimum employees"><input id="df-empMax" data-df="empMax" inputmode="numeric" value="${f.empMax ?? ""}" placeholder="Max" aria-label="Maximum employees"></div>
      <details style="margin-top:8px"><summary class="hint" style="margin:0;cursor:pointer">Exact ranges</summary><div class="chips" style="margin-top:8px">${EMPLOYEE_BUCKETS.map((b) => chip("employees", b.v, b.l)).join("")}</div></details></div>
    <div class="f"><label>Latest funding</label><div class="chips">${FUNDING_STAGES.map((s) => chip("funding", s.v, s.l)).join("")}</div>${prov === "apollo" && f.funding.length ? `<p class="hint">Apollo can't search by stage, so it's checked on the details${d.enrich ? "" : ". Turn details on below"}.</p>` : ""}</div>
    <div class="f"><label for="df-keywords">Company keywords</label><input id="df-keywords" data-df="keywords" data-sep="," value="${esc(f.keywords.join(", "))}" placeholder="banquet, wedding venue"></div>
    <div class="f"><label for="df-tech">Technology used</label><input id="df-tech" data-df="tech" data-sep="," value="${esc(f.tech.join(", "))}" placeholder="salesforce, hubspot">${prov === "apollo" ? '<p class="hint">Apollo technology IDs, lowercase with underscores (google_analytics).</p>' : prov === "csv" || prov === "demo" ? "" : '<p class="hint">Matched only when a page states it.</p>'}</div>
    <div class="f"><label for="df-titles">Target buyer titles</label><input id="df-titles" data-df="titles" data-sep="," value="${esc(f.titles.join(", "))}" placeholder="Banquet manager, Director of events"><p class="hint">Saved on each account you add and used when you build plans. No people are looked up.</p></div>
    <div class="g2"><div class="f"><label for="df-per">Results per page</label><select id="df-per" data-df="perPage">${PER_PAGE.map((n) => `<option ${f.perPage === n ? "selected" : ""}>${n}</option>`).join("")}</select></div></div>
    ${prov === "web" && f.perPage > WEB_MAX_PER_CALL ? `<p class="hint" style="margin-top:-8px">Web search returns up to ${WEB_MAX_PER_CALL} at a time. Use Find more for the rest.</p>` : ""}
    ${prov === "apollo" ? `<label class="tog" style="margin-bottom:6px"><input type="checkbox" id="df-enrich" ${d.enrich ? "checked" : ""}>Load industry, size, location and funding</label><p class="hint" style="margin-bottom:14px">${esc(credits)}</p>` : ""}
    <div class="row"><button class="btn" type="submit" id="discGo" ${d.loading || waiting ? "disabled" : ""}>${d.loading ? "Searching…" : waiting ? `Wait ${Math.ceil((d.retryUntil - Date.now()) / 1000)}s` : "Find companies"}</button><button class="btn sec" type="button" data-act="dReset">Clear filters</button></div>
    <button class="btn sec sm" type="button" data-act="dUsePb" style="margin-top:10px">Fill from playbook: ${esc(PB().name)}</button>
  </form>
  <div id="dres">${resultsHtml()}</div></div>`;
}

function resultsHtml() {
  const d = S.disc;
  const parts = [];
  if (d.demo && d.results.length) parts.push(`<div class="demoband"><span>Demo mode: these companies are fictional. Use Apollo or Web search for real leads.</span></div>`);
  if (d.error) parts.push(errorHtml(d.error));
  if (d.loading) return parts.join("") + loadingHtml();
  if (!d.ran && !d.error) return parts.join("") + `<div class="empty"><b>Set your filters and search</b>Results show here. Pick companies, then add them to Accounts or score them against your ICP.</div>`;
  if (d.ran && !d.results.length && !d.error) return parts.join("") + `<div class="empty"><b>No companies matched</b>Try fewer filters: drop a keyword, widen the location, or pick more employee ranges.${d.used === "apollo" && d.filters.industry ? " Apollo needs its exact industry name; try leaving Industry empty and using a keyword instead." : ""}</div>`;
  if (!d.results.length) return parts.join("");
  for (const w of d.warnings) parts.push(`<div class="warn">${esc(w)}</div>`);
  const have = accountDomains();
  const rows = visibleResults();
  const hidden = d.results.length - rows.length;
  const selN = d.selected.size;
  const pg = d.pagination || {};
  parts.push(`<div class="tools" style="margin-bottom:10px">
    <input id="dq" type="search" placeholder="Filter these results" value="${esc(d.q)}" aria-label="Filter results">
    <select id="dsort" aria-label="Sort">${[["provider", "Provider order"], ["name", "Name A to Z"], ["empDesc", "Most employees"], ["empAsc", "Fewest employees"], ["funded", "Most recently funded"]].map(([v, l]) => `<option value="${v}" ${d.sort === v ? "selected" : ""}>${l}</option>`).join("")}</select>
    <label class="tog" style="min-height:40px;padding:6px 10px"><input type="checkbox" id="dhide" ${d.hideMismatch ? "checked" : ""}>Hide filter mismatches</label>
    <label class="tog" style="min-height:40px;padding:6px 10px"><input type="checkbox" id="dconf" ${d.onlyConfirmed ? "checked" : ""}>Only confirmed matches</label>
  </div>
  <div class="bulk"><label class="tog" style="border:0;padding:0;min-height:0"><input type="checkbox" id="selAll" ${rows.length && rows.every((r) => d.selected.has(keyOfRec(r)) || (r.domain && have.has(r.domain))) ? "checked" : ""}>Select shown</label>
    <b>${selN} selected</b>
    <button class="btn sm" data-act="dAdd" ${selN ? "" : "disabled"}>Add to Accounts</button>
    <button class="btn sec sm" data-act="dScore" ${selN && S.mode !== "static" ? "" : "disabled"} title="${S.mode === "static" ? "Scoring needs Claude" : ""}">Score with ICP</button>
    <button class="btn sec sm" data-act="dResearch" ${selN && S.mode !== "static" ? "" : "disabled"}>Add and research</button>
    ${selN ? '<button class="btn sec sm" data-act="dClear">Clear</button>' : ""}
    <span class="hint" style="margin:0 0 0 auto">${pg.total != null ? `${Number(pg.total).toLocaleString()} found` : `${d.results.length} found`}${hidden ? `, ${hidden} hidden by your filters` : ""}</span></div>
  <div class="scroll"><table class="stack lt"><thead><tr><th style="width:28px"><span class="unk" style="font-style:normal">Pick</span></th><th>Company</th><th>Industry and location</th><th>Employees</th><th>Funding</th><th>Sources</th></tr></thead><tbody>
  ${rows.length ? rows.map((r) => rowHtml(r, have)).join("") : `<tr><td colspan="6" class="muted">All results are hidden by the filters above. <button class="btn sec sm" data-act="dShowAll">Show all</button></td></tr>`}
  </tbody></table></div>
  ${pagerHtml()}`);
  return parts.join("");
}

function rowHtml(r, have) {
  const k = keyOfRec(r), inAcc = r.domain && have.has(r.domain);
  const fund = [r.funding.stage, r.funding.total && `${r.funding.total} total`, r.funding.lastRound && `last round ${r.funding.lastRound}`].filter(Boolean);
  const match = r.fundingMatch === false ? ' <span class="chip" style="color:var(--red)">Stage doesn\'t match</span>' : r.fundingMatch == null && S.disc.filters.funding.length ? ' <span class="chip inferred">Stage unverified</span>' : "";
  const emp = r.employees != null ? `${r.employees.toLocaleString()}${r.employeesRange ? `<span class="dom" style="display:block">${esc(r.employeesRange)}</span>` : ""}` : r.employeesRange ? esc(r.employeesRange) : unk;
  return `<tr><td data-l="Pick"><input type="checkbox" data-sel="${esc(k)}" aria-label="Select ${esc(r.name || r.domain)}" ${S.disc.selected.has(k) ? "checked" : ""} ${inAcc ? "disabled" : ""}></td>
  <td><div class="acct">${mono(r.name || r.domain || "?", 32)}<div><b>${r.name ? esc(r.name) : unk}${inAcc ? ' <span class="chip notes">In Accounts</span>' : ""}</b>
    <span class="dom">${r.domain ? `<a href="https://${esc(r.domain)}" target="_blank" rel="noopener">${esc(r.domain)}</a>` : "Domain unknown"}</span>
    <span class="desc">${r.description ? esc(r.description) : "No description found."}</span>${badges(r)}${detailsHtml(r)}</div></div></td>
  <td data-l="Industry">${r.industry ? esc(r.industry) : unk}<span class="dom" style="display:block;margin-top:2px">${r.location ? esc(r.location) : "Location unknown"}</span></td>
  <td data-l="Employees">${emp}</td>
  <td data-l="Funding">${fund.length ? esc(fund.join(", ")) : unk}${match}</td>
  <td data-l="Sources" class="srcs">${r.sources.length ? r.sources.slice(0, 3).map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener" title="${esc(s.url)}">${esc(s.label)}</a>`).join("") : r.provider === "demo" ? '<span class="unk">Demo</span>' : unk}</td></tr>`;
}

function visibleResults() {
  const d = S.disc, q = d.q.trim().toLowerCase();
  let rows = d.results.filter((r) => { const c = checkFilters(r, d.filters); return (!q || [r.name, r.domain, r.industry, r.location, r.description].some((x) => String(x || "").toLowerCase().includes(q))) && !(d.hideMismatch && c.mismatch > 0) && !(d.onlyConfirmed && (c.unknown > 0 || c.mismatch > 0)); });
  const n = (x) => (x == null ? -1 : x);
  if (d.sort === "name") rows = rows.slice().sort((a, b) => String(a.name || "~").localeCompare(String(b.name || "~")));
  if (d.sort === "empDesc") rows = rows.slice().sort((a, b) => n(b.employees) - n(a.employees));
  if (d.sort === "empAsc") rows = rows.slice().sort((a, b) => (a.employees ?? Infinity) - (b.employees ?? Infinity));
  if (d.sort === "funded") rows = rows.slice().sort((a, b) => String(b.funding.lastRound || "").localeCompare(String(a.funding.lastRound || "")));
  return rows;
}

function pagerHtml() {
  const d = S.disc, pg = d.pagination;
  if (!pg) return "";
  const busy = d.loading || d.retryUntil > Date.now();
  if (d.used === "web") return `<div class="pager"><span class="muted">${d.results.length} companies so far. Each search skips the ones already found.</span>${pg.hasMore ? `<button class="btn sec" data-act="dMore" ${busy ? "disabled" : ""}>Find more</button>` : '<span class="muted">No more verified results for these filters.</span>'}</div>`;
  return `<div class="pager"><span class="muted">Page ${pg.page} of ${Number(pg.totalPages || 1).toLocaleString()}${d.used === "apollo" && pg.totalPages >= 500 ? " (Apollo shows at most 500 pages; add filters to narrow)" : ""}</span>
  <div class="row"><button class="btn sec sm" data-act="dPage" data-p="${pg.page - 1}" ${pg.page <= 1 || busy ? "disabled" : ""}>Previous</button><button class="btn sec sm" data-act="dPage" data-p="${pg.page + 1}" ${pg.page >= (pg.totalPages || 1) || busy ? "disabled" : ""}>Next</button></div></div>`;
}

function loadingHtml() {
  const d = S.disc;
  const what = d.loadingProv === "apollo" ? "Searching Apollo" + (d.enrich ? " and loading company details" : "") : d.loadingProv === "web" ? "Searching the web and checking each company. This can take a minute." : "Filtering demo companies";
  return `<div class="bulk"><span class="spin" style="width:20px;height:20px;border-width:3px" aria-hidden="true"></span><b>${what}…</b>${d.loadingProv !== "demo" ? '<button class="btn sec sm" data-act="dStop" style="margin-left:auto">Stop</button>' : ""}</div>
  <table class="lt skel" aria-hidden="true"><tbody>${Array.from({ length: 6 }, () => `<tr><td style="width:28px"><div style="width:18px"></div></td><td><div style="width:60%"></div><div style="width:85%;margin-top:8px"></div></td><td><div></div></td><td><div></div></td><td><div style="width:50%"></div></td><td><div></div></td></tr>`).join("")}</tbody></table>`;
}

const ERRTITLE = { rate_limited: "Rate limit reached", provider_auth: "The provider refused the request", provider_unconfigured: "This source isn't set up", access: "Access code missing or wrong", bad_request: "The filters weren't accepted", timeout: "The provider didn't answer in time", provider_error: "Something went wrong at the provider", server: "Something went wrong on the server" };
function errorHtml(e) {
  const d = S.disc, wait = Math.max(0, Math.ceil((d.retryUntil - Date.now()) / 1000));
  return `<div class="errbox" role="alert"><b>${esc(ERRTITLE[e.code] || ERRTITLE.server)}</b><p>${esc(e.message || "")}${e.code === "rate_limited" ? ` <span id="retryTxt">${wait ? `You can retry in ${wait}s.` : "You can retry now."}</span>` : ""}${e.code === "access" ? ' Add it on the <a href="#playbook">Playbook</a> page.' : ""}</p>
  <p class="hint" style="margin:0 0 10px">Nothing was loaded in place of these results. Demo data only appears when you pick Demo.</p>
  ${["rate_limited", "timeout", "provider_error", "server"].includes(e.code) ? `<button class="btn sec sm" data-act="dRetry" ${wait ? "disabled" : ""}>Retry</button>` : ""}</div>`;
}

let dTick;
function rerenderResults() { const el = $("#dres"); if (el) el.innerHTML = resultsHtml(); else if (S.route.v === "discover") render(); }

async function discover(page = 1, append = false) {
  const d = S.disc, prov = currentProvider();
  if (d.loading || d.retryUntil > Date.now()) return;
  d.filters = cleanFilters(d.filters);
  local.set("pb2.discFilters", d.filters);
  const cacheKey = JSON.stringify([prov, d.filters, prov === "apollo" ? d.enrich : 0, page]);
  d.error = null;
  if (!append && d.cache.has(cacheKey)) return applyDiscover(d.cache.get(cacheKey), prov, append);
  d.loading = true; d.loadingProv = prov;
  if (!append) { d.results = []; d.pagination = null; d.warnings = []; d.demo = false; }
  render();
  const ctl = new AbortController(); d.ctl = ctl;
  try {
    let out;
    if (prov === "demo") { await new Promise((r) => setTimeout(r, 250)); out = runDemo(d.filters, page); }
    else if (prov === "csv") out = runLocal(d.csvRecords, d.filters, page);
    else out = await callServer("api/discover", { provider: prov, filters: d.filters, page, enrich: d.enrich, exclude: append ? d.results.map((r) => r.domain).filter(Boolean) : [] }, ctl.signal);
    if (!append) d.cache.set(cacheKey, out);
    applyDiscover(out, prov, append);
  } catch (e) {
    d.loading = false;
    if (e && e.name === "AbortError") { d.error = null; d.ran = d.ran || null; render(); return; }
    d.error = { code: (e && e.code) || "server", message: (e && e.message) || "Discovery failed.", retryAfter: e && e.retryAfter };
    if (d.error.code === "rate_limited") {
      d.retryUntil = Date.now() + (Number(e.retryAfter) || 60) * 1000;
      clearInterval(dTick);
      dTick = setInterval(() => {
        const left = Math.ceil((d.retryUntil - Date.now()) / 1000);
        if (left <= 0) { clearInterval(dTick); d.retryUntil = 0; if (S.route.v === "discover") render(); return; }
        const t = $("#retryTxt"); if (t) t.textContent = `You can retry in ${left}s.`;
        const g = $("#discGo"); if (g) g.textContent = `Wait ${left}s`;
      }, 1000);
    }
    render();
  }
}
function applyDiscover(out, prov, append) {
  const d = S.disc;
  const recs = (Array.isArray(out.records) ? out.records : []).map((r) => Object.assign(normalizeRecord(r, out.provider || prov), { fundingMatch: r.fundingMatch ?? null, employeesRange: r.employeesRange || null }));
  d.results = dedupeByDomain(append ? d.results.concat(recs) : recs);
  d.pagination = out.pagination || null;
  d.warnings = (append ? d.warnings : []).concat(Array.isArray(out.warnings) ? out.warnings : []).slice(-4);
  d.demo = Boolean(out.demo) || prov === "demo";
  d.used = out.provider || prov;
  d.ran = Date.now();
  d.loading = false;
  render();
}

function badges(r) {
  const c = checkFilters(r, S.disc.filters), b = [];
  if (r.verification) b.push(`<span class="chip ${r.verification === "name_on_site" || r.verification === "provider_reported" ? "website" : r.verification === "user_provided" ? "notes" : r.verification === "demo" ? "news" : "inferred"}">${esc(VERIFICATION_LABEL[r.verification] || r.verification)}</span>`);
  if (nameDomainCheck(r.name, r.domain) === "unclear") b.push('<span class="chip inferred" title="The domain doesn\'t obviously match the company name. Check it.">Name and domain differ</span>');
  if (c.checks.length) b.push(`<span class="chip ${c.mismatch ? "" : c.unknown ? "inferred" : "notes"}" title="${esc(c.checks.map((x) => `${x.filter}: ${x.status}`).join(", "))}">Filters: ${c.match} match${c.mismatch ? `, ${c.mismatch} don't` : ""}${c.unknown ? `, ${c.unknown} unknown` : ""}</span>`);
  if (r.enrichment === "failed" || r.enrichment === "no_provider_data") b.push(`<span class="chip inferred">${r.enrichment === "failed" ? "Details failed to load" : "No provider details"}</span>`);
  return b.length ? `<span class="row" style="gap:4px;margin-top:6px">${b.join("")}</span>` : "";
}
const SRC_LABEL = { apollo: "Apollo search", apollo_enrichment: "Apollo enrichment", web_search: "Web search", user: "Your file", demo: "Demo" };
function detailsHtml(r) {
  const fs = r.fieldSources || {};
  const fields = [["Industry", r.industry, "industry"], ["Headquarters", r.location, "location"], ["Employees", r.employees ?? r.employeesRange, "employees"], ["Funding stage", r.funding.stage, "funding.stage"], ["Funding total", r.funding.total, "funding.total"], ["Product category", r.productCategory, "productCategory"], ["Technology", r.tech.join(", ") || null, "tech"]];
  const src = (k) => { const x = fs[k] || fs[k.split(".")[0]]; if (!x) return ""; const l = SRC_LABEL[x.source] || x.source; return x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(l)}</a>` : esc(l); };
  return `<details class="hint" style="margin-top:6px"><summary style="cursor:pointer">Details and sources</summary>
    <table style="margin-top:6px;font-size:13px">${fields.map(([l, v, k]) => `<tr><td class="muted" style="padding:2px 10px 2px 0;border:0">${l}</td><td style="padding:2px 10px 2px 0;border:0">${v == null || v === "" ? unk : esc(v)}</td><td style="padding:2px 0;border:0">${v == null || v === "" ? "" : src(k)}</td></tr>`).join("")}</table>
    ${r.buyingSignals.length ? `<div style="margin-top:6px"><b>Signals reported:</b> ${r.buyingSignals.map((x) => `${esc(x.text)}${x.when ? ` (${esc(x.when)})` : ""}${x.url ? ` <a href="${esc(x.url)}" target="_blank" rel="noopener">source</a>` : ""}`).join("; ")}</div>` : ""}
    <div style="margin-top:4px">Updated ${r.lastUpdated ? esc(new Date(r.lastUpdated).toLocaleString()) : "unknown"}. ${r.provider === "csv" ? "Values come from your file and haven't been checked." : ""}</div></details>`;
}
const CSV_COLS = { company: /^(company|company name|account|account name|organization|name)$/i, website: /(website|domain|url)/i, industry: /industry/i, location: /(location|headquarters|hq|city)/i, employees: /(employees|headcount|employee count|company size|size)/i, funding: /(funding stage|stage|latest funding)/i, description: /(description|about|summary)/i, tech: /(technolog|tech stack)/i };
function csvToRecords(text) {
  const rows = parseCSV(String(text).replace(/^\uFEFF/, ""));
  if (rows.length < 2) return [];
  const h = rows[0].map((x) => x.trim());
  const col = Object.fromEntries(Object.entries(CSV_COLS).map(([k, re]) => [k, h.findIndex((x) => re.test(x))]));
  const g = (r, k) => (col[k] >= 0 ? String(r[col[k]] || "").trim() : "");
  const at = new Date().toISOString();
  return dedupeByDomain(rows.slice(1, 2001).map((r) => {
    const emp = g(r, "employees");
    const fsrc = {}; for (const k of ["industry", "location", "employees", "description", "tech"]) if (g(r, k)) fsrc[k] = { source: "user" };
    if (g(r, "funding")) fsrc["funding.stage"] = { source: "user" };
    return normalizeRecord({ name: g(r, "company"), domain: g(r, "website"), industry: g(r, "industry"), location: g(r, "location"), employees: /^\s*[\d,]+\s*$/.test(emp) ? emp : null, employeesRange: /^\s*[\d,]+\s*$/.test(emp) ? null : emp, funding: { stage: g(r, "funding") }, description: g(r, "description"), tech: g(r, "tech").split(/[;,]/), fieldSources: Object.assign({ name: { source: "user" } }, fsrc), verification: "user_provided", enrichment: "user_provided", lastUpdated: at }, "csv");
  }).filter((x) => x.name || x.domain));
}
function runLocal(records, filters, page) {
  const f = cleanFilters(filters), per = f.perPage, p = Math.max(1, page || 1);
  const all = records.filter((r) => checkFilters(r, f).mismatch === 0).map((r) => Object.assign({}, r, { fundingMatch: fundingMatch(r.funding.stage, f.funding) }));
  return { provider: "csv", records: all.slice((p - 1) * per, p * per), pagination: { page: p, perPage: per, total: all.length, totalPages: Math.max(1, Math.ceil(all.length / per)) }, warnings: records.length && !all.length ? ["Nothing in your file matches these filters."] : [] };
}

function factsText(r, prov, titles) {
  const L = [];
  if (prov === "demo") L.push("DEMO DATA: fictional company from demo mode, not a real lead.");
  if (prov === "csv") L.push("These details come from an uploaded file (user-provided, not checked).");
  L.push(`Found with ${PROV[prov] || prov} discovery on ${new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}.`);
  if (r.industry) L.push(`Industry: ${r.industry}`);
  if (r.location) L.push(`Location: ${r.location}`);
  if (r.employees != null) L.push(`Employees: about ${r.employees.toLocaleString()}${prov === "apollo" ? " (Apollo estimate)" : ""}`);
  else if (r.employeesRange) L.push(`Employees: ${r.employeesRange}`);
  const fund = [r.funding.stage, r.funding.total && `${r.funding.total} total`, r.funding.lastRound && `last round ${r.funding.lastRound}`].filter(Boolean);
  if (fund.length) L.push(`Funding: ${fund.join(", ")}`);
  if (r.description) L.push(`About: ${r.description}`);
  if (r.productCategory) L.push(`Product category: ${r.productCategory}`);
  if (r.tech.length) L.push(`Technology: ${r.tech.join(", ")}`);
  for (const b of r.buyingSignals) L.push(`Reported signal: ${b.text}${b.when ? ` (${b.when})` : ""}${b.url ? ` ${b.url}` : ""}`);
  if (titles.length) L.push(`Buyer titles we want to reach: ${titles.join(", ")}`);
  if (r.sources.length) L.push(`Sources: ${r.sources.map((s) => s.url).join(" ")}`);
  return L.join("\n");
}
function selectedFresh() {
  const have = accountDomains();
  const pick = [...S.disc.selected.values()];
  return { fresh: pick.filter((r) => !(r.domain && have.has(r.domain))), dupes: pick.filter((r) => r.domain && have.has(r.domain)).length };
}
function discAdd(quiet) {
  const d = S.disc, prov = d.used || currentProvider(), { fresh, dupes } = selectedFresh();
  const added = [];
  for (const r of fresh) added.push(addAccount({ company: r.name || r.domain, website: r.domain || "", notes: factsText(r, prov, d.filters.titles), targetTitles: d.filters.titles.slice(), discovered: { provider: prov, at: Date.now() }, demo: prov === "demo", playbookId: PB().id, discovery: { provider: prov, record: r } }));
  d.selected.clear();
  toast(`Added ${fresh.length} to Accounts${dupes ? `, skipped ${dupes} already there` : ""}${quiet ? ". Research queued." : ""}`);
  render();
  return added;
}
function discScore() {
  const d = S.disc, prov = d.used || currentProvider(), { fresh, dupes } = selectedFresh();
  if (!fresh.length) { toast("Everything selected is already in Accounts"); return; }
  S.imp = { headers: ["Company", "Website", "Notes"], rows: fresh.map((r) => [r.name || r.domain, r.domain || "", factsText(r, prov, d.filters.titles).slice(0, 400)]), map: { company: 0, website: 1, first: -1, last: -1, title: -1, email: -1, notes: 2 }, results: [], running: false, ctl: null, status: dupes ? `Skipped ${dupes} already in Accounts.` : "", demo: prov === "demo" };
  d.selected.clear();
  S.route = { v: "import" };
  location.hash = "import";
  runImport();
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b || S.route.v !== "discover") return;
  const d = S.disc, k = b.dataset.act;
  if (k === "dprov") { d.provider = b.dataset.v; local.set("pb2.discProvider", d.provider); d.error = null; render(); }
  else if (k === "dfChip") { const arr = d.filters[b.dataset.k]; const i = arr.indexOf(b.dataset.v); if (i >= 0) arr.splice(i, 1); else arr.push(b.dataset.v); render(); }
  else if (k === "dReset") { d.filters = Object.assign(DF0(), { perPage: d.filters.perPage }); local.set("pb2.discFilters", d.filters); render(); }
  else if (k === "dPage") discover(Number(b.dataset.p));
  else if (k === "dUsePb") { applyPlaybookFilters(PB()); render(); }
  else if (k === "dMore") discover((d.pagination ? d.pagination.page : 1) + 1, true);
  else if (k === "dRetry") discover(d.pagination ? d.pagination.page : 1);
  else if (k === "dStop") { if (d.ctl) d.ctl.abort(); }
  else if (k === "dAdd") discAdd();
  else if (k === "dScore") discScore();
  else if (k === "dResearch") { const added = discAdd(true); if (added.length) queueResearch(added); }
  else if (k === "dClear") { d.selected.clear(); rerenderResults(); }
  else if (k === "dShowAll") { d.q = ""; d.hideMismatch = false; rerenderResults(); }
});
document.addEventListener("submit", (e) => { if (e.target.id === "discForm") { e.preventDefault(); discover(1); } });
document.addEventListener("input", (e) => {
  const t = e.target, d = S.disc;
  if (t.dataset && t.dataset.df) {
    const k = t.dataset.df;
    d.filters[k] = k === "perPage" ? Number(t.value) : k === "empMin" || k === "empMax" ? (t.value.trim() === "" ? null : Number(t.value.replace(/[^\d]/g, "")) || null) : t.dataset.sep ? splitList(t.value, t.dataset.sep === ";" ? /[;\n]/ : ",") : t.value;
  }
  if (t.id === "dq") { d.q = t.value; const caret = t.selectionStart; rerenderResults(); const n = $("#dq"); if (n) { n.focus(); n.setSelectionRange(caret, caret); } }
});
document.addEventListener("change", (e) => {
  const t = e.target, d = S.disc;
  if (S.route.v !== "discover") return;
  if (t.id === "df-per") { d.filters.perPage = Number(t.value); render(); }
  else if (t.id === "df-enrich") { d.enrich = t.checked; local.set("pb2.discEnrich", d.enrich); render(); }
  else if (t.id === "dsort") { d.sort = t.value; rerenderResults(); }
  else if (t.id === "dhide") { d.hideMismatch = t.checked; rerenderResults(); }
  else if (t.id === "dconf") { d.onlyConfirmed = t.checked; rerenderResults(); }
  else if (t.id === "df-csv" && t.files[0]) { const file = t.files[0]; file.text().then((txt) => { d.csvRecords = csvToRecords(txt); d.csvName = file.name; d.cache.clear(); render(); }); }
  else if (t.dataset.sel != null) { const r = d.results.find((x) => keyOfRec(x) === t.dataset.sel); if (!r) return; if (t.checked) d.selected.set(t.dataset.sel, r); else d.selected.delete(t.dataset.sel); rerenderResults(); }
  else if (t.id === "selAll") { const have = accountDomains(); for (const r of visibleResults()) { if (r.domain && have.has(r.domain)) continue; if (t.checked) d.selected.set(keyOfRec(r), r); else d.selected.delete(keyOfRec(r)); } rerenderResults(); }
});
