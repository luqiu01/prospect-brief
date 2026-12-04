/* ---------- contacts and buying committee ---------- */
S.ct = { provider: null, acct: "", domains: "", titles: "", dept: "", seniorities: [], locations: "", persona: "", results: [], pagination: null, loading: false, error: null, sel: new Set(), saved: new Set(), q: "", role: "All", sort: "recent", hsConfirm: false, hsResult: null, demo: false, open: null };
const ctProvOk = (p) => p === "demo" || Boolean(S.server && S.server.contacts && S.server.contacts[p]);
const ctProv = () => (S.ct.provider && ctProvOk(S.ct.provider) ? S.ct.provider : ctProvOk("apollo") ? "apollo" : "demo");
const allContacts = () => all().flatMap((a) => (a.contacts || []).map((c) => Object.assign({ _acct: a }, c)));

function vContacts() {
  const c = S.ct, prov = ctProv(), pb = PB();
  const accts = all().filter((a) => a.website);
  const chip = (v) => `<button type="button" data-act="ctSen" data-v="${v}" aria-pressed="${c.seniorities.includes(v)}">${esc(v.replace("_", " "))}</button>`;
  return `<div class="top"><div><h1>Contacts</h1><p class="lede">Find people at your accounts through Apollo, save them, and track the buying committee. Names, titles and emails come only from the provider. Roles in the committee are hypotheses until you confirm them.</p></div></div>
  <div class="disc">
  <form class="panel fpanel" id="ctForm" autocomplete="off">
    <div class="f"><label>Source</label><div class="seg" role="group" aria-label="Source">${["apollo", "demo"].map((p) => `<button type="button" data-act="ctProv" data-v="${p}" aria-pressed="${prov === p}" ${ctProvOk(p) ? "" : "disabled"} title="${ctProvOk(p) ? "" : esc(S.server ? "Not set up. Add APOLLO_API_KEY on the server." : "Needs the deployed version: API keys live on the server.")}">${p === "apollo" ? "Apollo" : "Demo"}</button>`).join("")}</div>
      <p class="provnote">${prov === "apollo" ? "Search is free in Apollo credits but shows first names and partial last names only. Full names, profile URLs and business emails need enrichment, which uses credits." : "<b>Demo mode.</b> Fictional people, no emails."}</p></div>
    <div class="f"><label for="ct-acct">Company</label><select id="ct-acct" data-ct="acct"><option value="">Any account below</option>${accts.map((a) => `<option value="${a.id}" ${c.acct === a.id ? "selected" : ""}>${esc(a.company)}</option>`).join("")}</select></div>
    <div class="f"><label for="ct-domains">Or company domains</label><input id="ct-domains" data-ct="domains" value="${esc(c.domains)}" placeholder="acme.com, example.org"></div>
    <div class="f"><label for="ct-persona">Buyer persona</label><select id="ct-persona" data-ct="persona"><option value="">None</option>${(pb.personas || []).map((p, i) => `<option value="${i}" ${String(c.persona) === String(i) ? "selected" : ""}>${esc(p.title)} (${esc(p.role)})</option>`).join("")}</select><p class="hint">From the ${esc(pb.name)} playbook. Fills the titles.</p></div>
    <div class="f"><label for="ct-titles">Job titles</label><input id="ct-titles" data-ct="titles" value="${esc(c.titles)}" placeholder="Director of Events, Banquet Manager"></div>
    <div class="f"><label for="ct-dept">Department</label><select id="ct-dept" data-ct="dept"><option value="">Any</option>${Object.keys(DEPARTMENTS).map((d) => `<option ${c.dept === d ? "selected" : ""}>${d}</option>`).join("")}</select><p class="hint">Matched on the job title. Apollo's search doesn't filter by department.</p></div>
    <div class="f"><label>Seniority</label><div class="chips">${SENIORITIES.map(chip).join("")}</div></div>
    <div class="f"><label for="ct-loc">Person location</label><input id="ct-loc" data-ct="locations" value="${esc(c.locations)}" placeholder="California, US"></div>
    <button class="btn" type="submit" ${c.loading ? "disabled" : ""}>${c.loading ? "Searching…" : "Find people"}</button>
  </form>
  <div>${ctResults()}${savedHtml()}</div></div>`;
}

function ctResults() {
  const c = S.ct;
  if (c.error) return `<div class="errbox" role="alert"><b>${esc(ERRTITLE[c.error.code] || "Search failed")}</b><p>${esc(c.error.message)}</p><p class="hint" style="margin:0">Nothing was loaded in place of results.</p></div>`;
  if (c.loading) return `<div class="bulk"><span class="spin" style="width:20px;height:20px;border-width:3px"></span><b>Searching…</b></div>`;
  if (!c.pagination) return `<div class="empty" style="margin-bottom:24px"><b>Search for people</b>Pick an account or type a domain, then titles or a persona.</div>`;
  const rows = c.results.filter((p) => !c.dept || departmentFromTitle(p.title) === c.dept);
  if (!rows.length) return `<div class="empty" style="margin-bottom:24px"><b>No people matched</b>Try broader titles or remove the department filter.</div>`;
  const selN = c.sel.size;
  return `${c.demo ? '<div class="demoband">Demo mode: fictional people.</div>' : ""}
  <div class="bulk"><b>${selN} selected</b>
    <label for="ct-to" style="margin:0">Save to</label><select id="ct-to" style="width:auto;min-height:34px;padding:4px 8px">${all().filter((a) => !a.sample).map((a) => `<option value="${a.id}" ${(c.acct || c.lastTo) === a.id ? "selected" : ""}>${esc(a.company)}</option>`).join("") || '<option value="">Add an account first</option>'}</select>
    <button class="btn sm" data-act="ctSave" ${selN ? "" : "disabled"}>Save</button>
    ${ctProv() === "apollo" ? `<button class="btn sec sm" data-act="ctEnrich" ${selN && selN <= 10 ? "" : "disabled"} title="Up to 10 at a time">Get full details (Apollo credits)</button>` : ""}
    <span class="hint" style="margin:0 0 0 auto">${c.pagination.total != null ? `${Number(c.pagination.total).toLocaleString()} found` : `${rows.length} found`}</span></div>
  <div class="scroll"><table class="stack lt"><thead><tr><th style="width:28px"></th><th>Person</th><th>Company</th><th>Seniority</th><th>Department</th><th>Email</th><th>Source</th></tr></thead><tbody>
  ${rows.map((p) => `<tr><td data-l="Pick"><input type="checkbox" data-ctsel="${esc(contactKey(p))}" ${c.sel.has(contactKey(p)) ? "checked" : ""} aria-label="Select ${esc(p.name || "person")}"></td>
    <td><b>${esc(p.name || "Unknown")}</b>${p.nameObfuscated ? ' <span class="chip inferred" title="Apollo hides the last name until enrichment">Partial name</span>' : ""}<span class="dom" style="display:block">${esc(p.title || "Title unknown")}</span>${p.linkedin ? `<a class="dom" href="${esc(p.linkedin)}" target="_blank" rel="noopener">Profile</a>` : ""}</td>
    <td data-l="Company">${esc(p.company || "Unknown")}</td><td data-l="Seniority">${p.seniority ? esc(p.seniority) : unk}</td>
    <td data-l="Department">${p.department ? esc(p.department) : unk}${p.source !== "apollo_enrichment" && p.department ? '<span class="dom" style="display:block">from title</span>' : ""}</td>
    <td data-l="Email">${p.email ? `${esc(p.email)}<span class="dom" style="display:block">${esc(p.emailStatus || "status unknown")}</span>` : p.hasEmail ? '<span class="unk">Available via enrichment</span>' : unk}</td>
    <td data-l="Source"><span class="chip ${p.source === "demo" ? "news" : "website"}">${esc({ apollo_search: "Apollo search", apollo_enrichment: "Apollo enrichment", demo: "Demo" }[p.source] || p.source)}</span></td></tr>`).join("")}</tbody></table></div>
  ${c.pagination.totalPages > 1 ? `<div class="pager"><span class="muted">Page ${c.pagination.page} of ${c.pagination.totalPages}</span><div class="row"><button class="btn sec sm" data-act="ctPage" data-p="${c.pagination.page - 1}" ${c.pagination.page <= 1 ? "disabled" : ""}>Previous</button><button class="btn sec sm" data-act="ctPage" data-p="${c.pagination.page + 1}" ${c.pagination.page >= c.pagination.totalPages ? "disabled" : ""}>Next</button></div></div>` : ""}`;
}

function savedHtml() {
  const c = S.ct;
  let list = allContacts().filter((x) => (c.role === "All" || x.committeeRole === c.role) && (!c.q || [x.name, x.title, x.company, x._acct.company].join(" ").toLowerCase().includes(c.q.toLowerCase())));
  const sorters = { recent: (a, b) => (b.createdAt || 0) - (a.createdAt || 0), name: (a, b) => String(a.name).localeCompare(String(b.name)), company: (a, b) => String(a._acct.company).localeCompare(String(b._acct.company)), role: (a, b) => COMMITTEE.indexOf(a.committeeRole) - COMMITTEE.indexOf(b.committeeRole) };
  list = list.sort(sorters[c.sort] || sorters.recent);
  const selN = c.saved.size, withEmail = [...c.saved].map((k) => allContacts().find((x) => x.key === k)).filter((x) => x && x.email).length;
  return `<h2 style="margin-top:28px">Saved contacts (${allContacts().length})</h2>
  <div class="tools"><input id="ctq" type="search" placeholder="Filter saved contacts" value="${esc(c.q)}"><select id="ct-role" aria-label="Role"><option value="All">All roles</option>${COMMITTEE.map((r) => `<option ${c.role === r ? "selected" : ""}>${r}</option>`).join("")}</select><select id="ct-sort" aria-label="Sort">${[["recent", "Newest"], ["name", "Name"], ["company", "Company"], ["role", "Role"]].map(([v, l]) => `<option value="${v}" ${c.sort === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
  <div class="bulk"><b>${selN} selected</b><button class="btn sec sm" data-act="ctExport" ${selN ? "" : "disabled"}>Export CSV</button>
    ${S.server && S.server.hubspot ? `<label class="tog" style="border:0;padding:0;min-height:0;font-weight:500"><input type="checkbox" id="hsConfirm" ${c.hsConfirm ? "checked" : ""}>I have a lawful basis to store and contact these people</label><button class="btn sec sm" data-act="ctHubspot" ${withEmail && c.hsConfirm ? "" : "disabled"}>Sync ${withEmail} with email to HubSpot</button>` : '<span class="hint" style="margin:0">HubSpot sync needs HUBSPOT_TOKEN on the server.</span>'}
    ${selN ? '<button class="btn danger sm" data-act="ctRemove">Remove</button>' : ""}</div>
  ${c.hsResult ? `<div class="warn">${esc(c.hsResult)}</div>` : ""}
  ${list.length ? `<div class="scroll"><table class="stack lt"><thead><tr><th style="width:28px"></th><th>Person</th><th>Account</th><th>Committee role</th><th>Email</th><th></th></tr></thead><tbody>${list.map((x) => `<tr><td data-l="Pick"><input type="checkbox" data-ctsaved="${esc(x.key)}" ${c.saved.has(x.key) ? "checked" : ""}></td>
    <td><b>${esc(x.name || "Unknown")}</b><span class="dom" style="display:block">${esc(x.title || "")}</span>${x.linkedin ? `<a class="dom" href="${esc(x.linkedin)}" target="_blank" rel="noopener">Profile</a>` : ""}</td>
    <td data-l="Account"><a href="#acct-${x._acct.id}-people">${esc(x._acct.company)}</a></td>
    <td data-l="Role"><select data-ctrole="${esc(x.key)}" data-acct="${x._acct.id}" style="width:auto;min-height:34px;padding:4px 8px">${COMMITTEE.map((r) => `<option ${x.committeeRole === r ? "selected" : ""}>${r}</option>`).join("")}</select> <span class="chip ${x.roleBasis === "confirmed" ? "notes" : "inferred"}">${x.roleBasis === "confirmed" ? "Confirmed by you" : "Hypothesis"}</span></td>
    <td data-l="Email">${x.email ? esc(x.email) : unk}</td>
    <td><button class="btn sec sm" data-act="ctOpen" data-k="${esc(x.key)}">${c.open === x.key ? "Close" : "Notes and activity"}</button> <a class="btn sec sm" href="#acct-${x._acct.id}-outreach" data-act="ctDraft" data-k="${esc(x.key)}" data-acct="${x._acct.id}">Draft outreach</a></td></tr>
    ${c.open === x.key ? `<tr><td></td><td colspan="5">${contactPanel(x)}</td></tr>` : ""}`).join("")}</tbody></table></div>` : '<div class="empty"><b>No saved contacts</b>Search above and save people to an account.</div>'}`;
}

function contactPanel(x) {
  return `<div class="g2"><div class="f"><label for="cn-${esc(x.key)}">Notes</label><textarea id="cn-${esc(x.key)}" data-ctnote="${esc(x.key)}" data-acct="${x._acct.id}" rows="4">${esc(x.notes || "")}</textarea></div>
  <div><label>Activity</label><div class="row" style="flex-wrap:nowrap"><select id="act-type" style="width:auto">${["Email sent", "LinkedIn message", "Call", "Meeting", "Reply received", "Note"].map((t) => `<option>${t}</option>`).join("")}</select><input id="act-note" placeholder="What happened"><button class="btn sec sm" data-act="ctLog" data-k="${esc(x.key)}" data-acct="${x._acct.id}">Log</button></div>
  <ul class="items">${(x.activities || []).map((v) => `<li><b>${esc(v.type)}</b> <span class="muted">${esc(new Date(v.at).toLocaleString())}</span><span class="ev">${esc(v.note || "")}</span></li>`).join("") || '<li class="muted">Nothing logged yet.</li>'}</ul></div></div>
  <p class="hint">Source: ${esc({ apollo_search: "Apollo search", apollo_enrichment: "Apollo enrichment", demo: "Demo" }[x.source] || x.source)}. Saved ${esc(new Date(x.createdAt).toLocaleDateString())}.</p>`;
}

async function ctSearch(page = 1) {
  const c = S.ct, prov = ctProv();
  const a = c.acct ? byId(c.acct) : null;
  const domains = (a ? [normalizeDomain(a.website)] : []).concat(c.domains.split(",").map((d) => normalizeDomain(d)).filter(Boolean)).filter(Boolean);
  const titles = c.titles.split(",").map((t) => t.trim()).filter(Boolean);
  c.loading = true; c.error = null; render();
  try {
    const j = await callServerOrLocal("api/contacts", { action: "search", provider: prov, domains, titles, seniorities: c.seniorities, locations: c.locations.split(";").map((x) => x.trim()).filter(Boolean), page, perPage: 25 }, () => ({ demo: true, people: runDemoPeople({ domains, titles, seniorities: c.seniorities }), pagination: { page: 1, perPage: 100, total: null, totalPages: 1 } }));
    c.results = dedupeContacts(j.people || []); c.pagination = j.pagination; c.demo = Boolean(j.demo); c.sel.clear();
  } catch (e) { c.error = { code: e.code || "server", message: errText(e) }; c.results = []; c.pagination = null; }
  c.loading = false; render();
}
async function callServerOrLocal(path, body, local) {
  if (body.provider === "demo" && !S.server) return local();
  return callServer(path, body);
}
async function ctEnrich() {
  const c = S.ct, pick = c.results.filter((p) => c.sel.has(contactKey(p)) && p.apolloId).slice(0, 10);
  if (!pick.length) return;
  c.loading = true; render();
  try {
    const j = await callServer("api/contacts", { action: "enrich", ids: pick.map((p) => p.apolloId) });
    for (const e of j.people || []) {
      const p = c.results.find((x) => x.apolloId === e.apolloId);
      if (p && e.matched) Object.assign(p, Object.fromEntries(Object.entries(e).filter(([, v]) => v != null && v !== "")), { nameObfuscated: false });
    }
    toast(`Details loaded for ${(j.people || []).filter((x) => x.matched).length} of ${pick.length}${j.missing ? `. Apollo had no match for ${j.missing}.` : ""}`);
  } catch (e) { c.error = { code: e.code || "server", message: errText(e) }; }
  c.loading = false; render();
}
function ctSave() {
  const c = S.ct, a = byId(($("#ct-to") || {}).value);
  if (!a || a.sample) { toast("Pick one of your accounts first"); return; }
  const pick = c.results.filter((p) => c.sel.has(contactKey(p)));
  const before = (a.contacts || []).length;
  const add = pick.map((p) => Object.assign({}, p, { key: contactKey(p), committeeRole: committeeGuess(p.title, p.seniority), roleBasis: "hypothesis", notes: "", activities: [], createdAt: Date.now(), playbookId: pbOf(a).id, demo: p.source === "demo" }));
  a.contacts = dedupeContacts((a.contacts || []).concat(add));
  persist(a); c.sel.clear(); c.lastTo = a.id;
  toast(`Saved ${a.contacts.length - before} to ${a.company}${pick.length - (a.contacts.length - before) ? `, ${pick.length - (a.contacts.length - before)} already there` : ""}`);
  render();
}
const findSaved = (key) => { for (const a of all()) { const x = (a.contacts || []).find((y) => y.key === key); if (x) return { a, x }; } return {}; };
function ctExport() {
  const head = ["name", "title", "company", "account", "domain", "committee_role", "role_basis", "seniority", "department", "email", "email_status", "linkedin", "source", "notes"];
  const rows = [...S.ct.saved].map(findSaved).filter((r) => r.x).map(({ a, x }) => [x.name, x.title, x.company, a.company, x.domain || normalizeDomain(a.website), x.committeeRole, x.roleBasis, x.seniority, x.department, x.email, x.emailStatus, x.linkedin, x.source, x.notes]);
  saveFile(`contacts-${new Date().toLocaleDateString("en-CA")}.csv`, [head].concat(rows).map((r) => r.map(csvCell).join(",")).join("\n"));
}
async function ctHubspot() {
  const list = [...S.ct.saved].map(findSaved).filter((r) => r.x && r.x.email).map(({ a, x }) => ({ key: x.key, email: x.email, name: x.name, title: x.title, company: x.company || a.company, domain: x.domain || normalizeDomain(a.website) }));
  try {
    const j = await callServer("api/hubspot", { confirm: true, contacts: list });
    const n = (s) => j.results.filter((r) => r.status === s).length;
    for (const r of j.results) { const { a, x } = findSaved(r.key); if (x && (r.status === "created" || r.status === "updated")) { x.hubspotId = r.hubspotId; x.activities = (x.activities || []).concat({ at: Date.now(), type: "Synced to HubSpot", note: r.status }); persist(a); } }
    S.ct.hsResult = `HubSpot: ${n("created")} created, ${n("updated")} updated, ${n("skipped")} skipped, ${n("failed")} failed.${j.results.filter((r) => r.error).slice(0, 3).map((r) => " " + r.error).join("")}`;
  } catch (e) { S.ct.hsResult = errText(e); }
  render();
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b || S.route.v !== "contacts") return;
  const c = S.ct, k = b.dataset.act;
  if (k === "ctProv") { c.provider = b.dataset.v; render(); }
  else if (k === "ctSen") { const i = c.seniorities.indexOf(b.dataset.v); if (i >= 0) c.seniorities.splice(i, 1); else c.seniorities.push(b.dataset.v); render(); }
  else if (k === "ctPage") ctSearch(Number(b.dataset.p));
  else if (k === "ctSave") ctSave();
  else if (k === "ctEnrich") ctEnrich();
  else if (k === "ctExport") ctExport();
  else if (k === "ctHubspot") ctHubspot();
  else if (k === "ctOpen") { c.open = c.open === b.dataset.k ? null : b.dataset.k; render(); }
  else if (k === "ctRemove") { for (const key of c.saved) { const { a } = findSaved(key); if (a) { a.contacts = a.contacts.filter((x) => x.key !== key); persist(a); } } c.saved.clear(); render(); }
  else if (k === "ctLog") { const { a, x } = findSaved(b.dataset.k); if (x) { x.activities = (x.activities || []).concat({ at: Date.now(), type: $("#act-type").value, note: $("#act-note").value.trim() }); persist(a); render(); } }
  else if (k === "ctDraft") { S.outreachFor = b.dataset.k; }
});
document.addEventListener("submit", (e) => { if (e.target.id === "ctForm") { e.preventDefault(); ctSearch(1); } });
document.addEventListener("input", (e) => {
  const t = e.target;
  if (S.route.v !== "contacts") return;
  if (t.dataset.ct && t.tagName !== "SELECT") S.ct[t.dataset.ct] = t.value;
  else if (t.id === "ctq") { S.ct.q = t.value; }
  else if (t.dataset.ctnote) { const { a, x } = findSaved(t.dataset.ctnote); if (x) { x.notes = t.value; clearTimeout(tTimer); tTimer = setTimeout(() => persist(a), 600); } }
});
document.addEventListener("change", (e) => {
  const t = e.target, c = S.ct;
  if (S.route.v !== "contacts") return;
  if (t.dataset.ct === "persona") { c.persona = t.value; const p = (PB().personas || [])[Number(t.value)]; if (p) c.titles = p.title; render(); }
  else if (t.dataset.ct) { c[t.dataset.ct] = t.value; if (t.dataset.ct === "dept") render(); }
  else if (t.id === "ctq") render();
  else if (t.id === "ct-role") { c.role = t.value; render(); }
  else if (t.id === "ct-sort") { c.sort = t.value; render(); }
  else if (t.id === "hsConfirm") { c.hsConfirm = t.checked; render(); }
  else if (t.dataset.ctsel) { if (t.checked) c.sel.add(t.dataset.ctsel); else c.sel.delete(t.dataset.ctsel); render(); }
  else if (t.dataset.ctsaved) { if (t.checked) c.saved.add(t.dataset.ctsaved); else c.saved.delete(t.dataset.ctsaved); render(); }
  else if (t.dataset.ctrole) { const { a, x } = findSaved(t.dataset.ctrole); if (x) { x.committeeRole = t.value; x.roleBasis = "confirmed"; persist(a); render(); } }
});
