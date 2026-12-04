/* ---------- playbooks ---------- */
S.pbView = { sel: null, gen: { open: false, busy: false, error: "", website: "", template: "custom", notes: "", pasted: "" }, confirmDel: false, versionNote: "" };
const PROV_LABEL = { verified: "Verified on your site", ai: "AI suggestion, review it", user: "You entered", unverified: "Couldn't verify" };
const LIST_FIELDS = new Set(["capabilities", "useCases", "integrations", "customersNamed", "targetIndustries", "decisionTitles", "pains", "messaging", "discoveryQuestions", "qualification", "valuePropsList", "crawlPriorities"]);
const canActivate = (pb) => pb.origin !== "generated" || pb.reviewed;
let pbTimer;
function savePlaybooks(now) {
  if (S.demoMode) return;
  if (S.store === "server") { serverSavePlaybooks(); return; }
  local.set("pb2.playbooks", S.playbooks); local.set("pb2.activePb", S.activePb);
  clearTimeout(pbTimer);
  const go = () => { if (S.store === "db") S.db.doc(`data/users/${S.uid}/playbooks`).set({ list: clone(S.playbooks), active: S.activePb }).catch(() => toast("Couldn't save playbooks to your Claude account.")); };
  if (now) go(); else pbTimer = setTimeout(go, 800);
}
const selPb = () => S.playbooks.find((p) => p.id === S.pbView.sel) || PB();

function provChip(pb, key) {
  const p = (pb.provenance || {})[key];
  if (!p) return "";
  const cls = p.kind === "verified" ? "website" : p.kind === "user" ? "notes" : "inferred";
  const src = p.kind === "verified" && p.sources && p.sources.length ? `<details class="hint" style="display:inline-block;margin-left:6px"><summary style="cursor:pointer">sources</summary>${p.sources.slice(0, 4).map((s) => `<div style="margin-top:4px">“${esc(s.excerpt)}” <a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title || s.url)}</a></div>`).join("")}</details>` : "";
  return ` <span class="chip ${cls}">${PROV_LABEL[p.kind] || p.kind}</span>${src}`;
}
function fld(pb, key, label, rows, hint) {
  const v = LIST_FIELDS.has(key) ? (pb[key] || []).join("\n") : pb[key] ?? "";
  const ctl = rows ? `<textarea id="pf-${key}" data-pf="${key}" rows="${rows}">${esc(v)}</textarea>` : `<input id="pf-${key}" data-pf="${key}" value="${esc(v)}">`;
  return `<div class="f"><label for="pf-${key}">${label}${provChip(pb, key)}</label>${ctl}${hint ? `<p class="hint">${hint}</p>` : LIST_FIELDS.has(key) ? '<p class="hint">One per line.</p>' : ""}</div>`;
}

function vPlaybook() {
  const pb = selPb(), v = S.pbView, g = v.gen;
  const list = S.playbooks.map((p) => `<button type="button" class="card" data-act="pbSel" data-id="${p.id}" style="cursor:pointer;${p.id === pb.id && !g.open ? "border-color:var(--ink)" : ""}"><b><span>${esc(p.name || "Untitled")}</span>${p.id === S.activePb ? '<span class="chip notes">Active</span>' : ""}</b><small>${p.origin === "generated" && !p.reviewed ? '<span style="color:var(--red)">Needs review</span> · ' : ""}${esc(p.origin === "example" ? "Example" : p.origin === "generated" ? "From website" : (TEMPLATES.find((t) => t.key === p.template) || {}).name || "Custom")} · v${p.version}</small></button>`).join("");
  const side = `<div><div class="row" style="margin-bottom:10px"><button class="btn sm" data-act="pbGenOpen">Generate from website</button></div>
    <div class="f"><label for="pbTpl">New from template</label><div class="row" style="flex-wrap:nowrap"><select id="pbTpl">${TEMPLATES.map((t) => `<option value="${t.key}">${esc(t.name)}</option>`).join("")}</select><button class="btn sec sm" data-act="pbNew">Create</button></div></div>
    ${list}</div>`;
  const body = g.open ? genPanel() : editor(pb);
  return `<div class="top"><div><h1>Playbooks</h1><p class="lede">One playbook per product you sell. It sets the scoring criteria, the research focus, the Discover filters and the messaging. Facts about your product are marked by where they came from.</p></div></div>
  <div class="disc" style="grid-template-columns:260px minmax(0,1fr)">${side}<div>${body}</div></div>`;
}

function genPanel() {
  const g = S.pbView.gen, live = S.mode !== "static";
  return `<div class="panel" style="max-width:760px"><h2>Generate a playbook from your website</h2>
  <p class="muted" style="margin:0 0 14px">${S.mode === "server" ? "It reads your product, pricing, docs, customer, security, careers and press pages. Facts are kept only when the quote is found on your site. Everything else is labeled as a suggestion." : S.mode === "claude" ? "This version can't browse, so paste your homepage, product and pricing text below. Facts are kept only when the quote is found in what you paste." : "Generating needs Claude. Open this page in Claude or deploy it with a key."}</p>
  <div class="g2"><div class="f"><label for="pg-site">Your website</label><input id="pg-site" data-pg="website" value="${esc(g.website)}" placeholder="yourcompany.com"></div>
  <div class="f"><label for="pg-tpl">Industry framework</label><select id="pg-tpl" data-pg="template">${TEMPLATES.map((t) => `<option value="${t.key}" ${g.template === t.key ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select></div></div>
  ${S.mode === "claude" ? `<div class="f"><label for="pg-paste">Your website text</label><textarea id="pg-paste" data-pg="pasted" rows="8" placeholder="Paste your homepage, product, pricing and customer pages.">${esc(g.pasted)}</textarea></div>` : ""}
  <div class="f"><label for="pg-notes">Anything to add (optional)</label><textarea id="pg-notes" data-pg="notes" rows="3" placeholder="Who you sell to now, deal size, what's working.">${esc(g.notes)}</textarea></div>
  <div class="row"><button class="btn" data-act="pbGenerate" ${g.busy || !live ? "disabled" : ""}>${g.busy ? "Reading your site…" : "Generate draft"}</button><button class="btn sec" data-act="pbGenClose">Cancel</button></div>
  ${g.busy ? '<p class="hint">Usually 30 to 90 seconds.</p>' : ""}${g.error ? `<p class="err">${esc(g.error)}</p>` : ""}</div>`;
}

function editor(pb) {
  const v = S.pbView, active = pb.id === S.activePb;
  const intent = INTENT_TYPES.map((t) => `<div class="f"><label for="pi-${t.v}">${t.l}</label><input id="pi-${t.v}" data-pi="${t.v}" inputmode="decimal" value="${esc((pb.intentWeights || {})[t.v] ?? t.w)}"></div>`).join("");
  const d = pb.discover || {};
  const hist = (pb.history || []).map((h) => `<li class="row" style="justify-content:space-between"><span>v${h.version} · ${esc(new Date(h.at).toLocaleString())}${h.note ? ` · ${esc(h.note)}` : ""}</span><button class="btn sec sm" data-act="pbRestore" data-v="${h.version}">Restore</button></li>`).join("");
  return `<div class="panel" style="margin-bottom:16px">
    <div class="g2"><div class="f"><label for="pf-name">Playbook name</label><input id="pf-name" data-pf="name" value="${esc(pb.name)}"></div>
    <div class="f"><label>Status</label><div class="row">${active ? '<span class="chip notes">Active: new research and scoring use this playbook</span>' : `<button class="btn sm" data-act="pbActivate" ${canActivate(pb) ? "" : "disabled"}>Make active</button>`}<span class="muted">Version ${pb.version}</span></div></div></div>
    ${pb.origin === "generated" ? `<label class="tog" style="margin:4px 0 10px"><input type="checkbox" data-act-change="pbReview" ${pb.reviewed ? "checked" : ""}>I've reviewed this AI-generated playbook and corrected what's wrong</label>${!pb.reviewed ? '<p class="hint" style="margin-top:-4px">It can\'t be made active until it\'s reviewed.</p>' : ""}` : ""}
    <div class="row" style="margin-top:6px"><input id="pbNote" placeholder="What changed (optional)" style="max-width:280px" value="${esc(v.versionNote)}"><button class="btn sec sm" data-act="pbVersion">Save as new version</button><button class="btn sec sm" data-act="pbDup">Duplicate</button>
    ${v.confirmDel ? `<span class="confirm">Delete for good? <button class="btn danger sm" data-act="pbDelYes">Delete</button><button class="btn sec sm" data-act="pbDelNo">Keep</button></span>` : `<button class="btn danger sm" data-act="pbDel" ${active || S.playbooks.length < 2 ? "disabled title=\"Make another playbook active first\"" : ""}>Delete</button>`}</div>
    ${hist ? `<details style="margin-top:10px"><summary class="hint" style="cursor:pointer;margin:0">Version history (${pb.history.length})</summary><ul class="items">${hist}</ul></details>` : ""}
  </div>
  ${(pb.unverified || []).length ? `<div class="warn"><b>Not used: claims we couldn't verify on your site.</b> Add them yourself if they're true.<ul style="margin:6px 0 0;padding-left:18px">${pb.unverified.slice(0, 10).map((u) => `<li>${esc(u.field)}: ${esc(u.value)} <span class="muted">(${esc(u.note)})</span></li>`).join("")}</ul></div>` : ""}
  <div class="pb"><div><h2>Product facts</h2><p>What the research and messages may say about you. Verified facts link to your site.</p></div><div>
    <div class="g2">${fld(pb, "companyName", "Company")}${fld(pb, "product", "Product name")}</div>
    ${fld(pb, "whatItDoes", "What it does", 3)}${fld(pb, "overview", "Company overview", 2)}
    <div class="g2">${fld(pb, "capabilities", "Core capabilities", 4)}${fld(pb, "useCases", "Use cases", 4)}</div>
    <div class="g2">${fld(pb, "integrations", "Integrations", 3)}${fld(pb, "customersNamed", "Named customers", 3)}</div>
    ${fld(pb, "pricing", "Pricing", 0, "Leave empty if it isn't public.")}${fld(pb, "proof", "Proof points", 2, "Only real customers and numbers. Empty means nothing gets claimed.")}</div></div>
  <div class="pb"><div><h2>Who to sell to</h2><p>ICP, industries and the people in the deal.</p></div><div>
    ${fld(pb, "icp", "Ideal customer profile", 3)}<div class="g2">${fld(pb, "targetIndustries", "Target industries", 4)}${fld(pb, "decisionTitles", "Decision-maker titles", 4)}</div>
    <label>Buyer personas${provChip(pb, "personas")}</label>${(pb.personas || []).map((p, i) => `<div class="crit" style="grid-template-columns:minmax(0,1fr) 150px minmax(0,1.4fr) 40px"><input aria-label="Title" data-pp="${i}" data-k="title" value="${esc(p.title)}"><select aria-label="Role" data-pp="${i}" data-k="role">${["Economic buyer", "Technical buyer", "Decision maker", "Champion", "Influencer", "End user"].map((r) => `<option ${p.role === r ? "selected" : ""}>${r}</option>`).join("")}</select><input aria-label="Cares about" data-pp="${i}" data-k="cares_about" value="${esc(p.cares_about || "")}" placeholder="Cares about"><button class="x" data-act="ppDel" data-i="${i}" aria-label="Remove">✕</button></div>`).join("")}
    <button class="btn sec sm" data-act="ppAdd" style="margin-bottom:14px">Add persona</button></div></div>
  <div class="pb"><div><h2>Messaging</h2><p>Pains, positioning and what to say.</p></div><div>
    ${fld(pb, "valueProps", "Value for the customer", 2)}<div class="g2">${fld(pb, "pains", "Customer pain points", 4)}${fld(pb, "messaging", "Recommended messaging", 4)}</div>
    ${fld(pb, "competitive", "Competitive positioning", 3)}
    <label>Objections${provChip(pb, "objections")}</label>${(pb.objections || []).map((o, i) => `<div class="crit" style="grid-template-columns:minmax(0,1fr) minmax(0,1.4fr) 40px"><input aria-label="Objection" data-po="${i}" data-k="objection" value="${esc(o.objection)}"><input aria-label="Response" data-po="${i}" data-k="response" value="${esc(o.response)}"><button class="x" data-act="poDel" data-i="${i}" aria-label="Remove">✕</button></div>`).join("")}
    <button class="btn sec sm" data-act="poAdd" style="margin-bottom:14px">Add objection</button>
    ${fld(pb, "outbound", "Outbound strategy", 4)}</div></div>
  <div class="pb"><div><h2>Discovery and qualification</h2><p>Questions for calls and what qualifies a deal.</p></div><div><div class="g2">${fld(pb, "discoveryQuestions", "Discovery questions", 6)}${fld(pb, "qualification", "Qualification criteria", 6)}</div></div></div>
  <div class="pb"><div><h2>ICP fit criteria</h2><p>Each criterion is assessed from evidence. Weight 3 counts three times weight 1. Changing names means accounts need fresh research; changing weights rescores right away.</p></div><div id="crit">${(pb.criteria || []).map((c, i) => `<div class="crit"><input aria-label="Criterion" data-c="${i}" data-k="name" value="${esc(c.name)}"><select aria-label="Weight" data-c="${i}" data-k="weight">${[1, 2, 3].map((w) => `<option value="${w}" ${Number(c.weight) === w ? "selected" : ""}>Weight ${w}</option>`).join("")}</select><textarea aria-label="What to look for" data-c="${i}" data-k="look_for" rows="2">${esc(c.look_for)}</textarea><button class="x" data-act="delCrit" data-i="${i}" aria-label="Remove ${esc(c.name)}">✕</button></div>`).join("")}
    <button class="btn sec sm" data-act="addCrit">Add criterion</button></div></div>
  <div class="pb"><div><h2>Buying intent weights</h2><p>How much each kind of signal counts (0 to 0.5) when it happened in the last 90 days.</p></div><div class="g3">${intent}</div></div>
  <div class="pb"><div><h2>Research focus</h2><p>Which pages of a prospect's site are read first.</p></div><div>${fld(pb, "crawlPriorities", "Page keywords, in order", 3)}</div></div>
  <div class="pb"><div><h2>Discover defaults</h2><p>Filters this playbook fills in on Discover leads.</p></div><div>
    <div class="g2"><div class="f"><label for="pd-industry">Industry</label><input id="pd-industry" data-pd="industry" value="${esc(d.industry || "")}"></div><div class="f"><label for="pd-keywords">Keywords</label><input id="pd-keywords" data-pd="keywords" value="${esc((d.keywords || []).join(", "))}"></div></div>
    <div class="g2"><div class="f"><label for="pd-titles">Buyer titles</label><input id="pd-titles" data-pd="titles" value="${esc((d.titles || []).join(", "))}"></div><div class="f"><label for="pd-tech">Technology</label><input id="pd-tech" data-pd="tech" value="${esc((d.tech || []).join(", "))}"></div></div>
    <button class="btn sec sm" data-act="pbToDiscover">Open Discover with these filters</button></div></div>
  <div class="pb"><div><h2>Outreach</h2><p>The ask, and the line every B account gets.</p></div><div>${fld(pb, "cta", "The ask")}${fld(pb, "templateOpener", "Template first line (B accounts)", 2)}<div class="g2">${fld(pb, "seller", "Your name")}${fld(pb, "sellerRole", "Your role")}</div></div></div>
  ${S.server && S.server.accessRequired ? `<div class="pb"><div><h2>Server access</h2><p>Stops strangers from spending your API credit.</p></div><div><div class="f"><label for="acc">Access code</label><input id="acc" type="password" value="${esc(access())}"></div></div></div>` : ""}`;
}

function pbChanged(pb, key) {
  pb.updatedAt = Date.now();
  if (key) { pb.provenance = pb.provenance || {}; pb.provenance[key] = { kind: "user" }; }
  savePlaybooks();
}
async function generatePlaybook() {
  const g = S.pbView.gen;
  g.busy = true; g.error = ""; render();
  try {
    let pb;
    if (S.mode === "server") {
      const j = await callServer("api/playbook", { website: g.website, template: g.template, notes: g.notes });
      pb = j.playbook;
    } else {
      if (!g.pasted.trim()) throw { message: "Paste your website text first." };
      const pages = [{ id: "W1", url: g.website ? (/^https?:/.test(g.website) ? g.website : "https://" + g.website) : "pasted text", title: "Pasted website text", text: g.pasted.slice(0, 30000) }];
      const out = await S.sample.json(buildPlaybookPrompt(pages, g.template, g.notes), { cache: false });
      pb = playbookFromGenerated(out, pages, { template: g.template, website: g.website });
    }
    S.playbooks.push(pb); S.pbView.sel = pb.id; g.open = false;
    savePlaybooks(true);
    toast("Draft ready. Review it before making it active.");
  } catch (e) { g.error = errText(e); }
  g.busy = false; render();
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b || S.route.v !== "playbook") return;
  const k = b.dataset.act, pb = selPb(), v = S.pbView;
  if (k === "pbSel") { v.sel = b.dataset.id; v.gen.open = false; v.confirmDel = false; render(); }
  else if (k === "pbNew") { const n = blankPlaybook($("#pbTpl").value); n.origin = "manual"; S.playbooks.push(n); v.sel = n.id; savePlaybooks(true); render(); }
  else if (k === "pbGenOpen") { v.gen.open = true; render(); }
  else if (k === "pbGenClose") { v.gen.open = false; render(); }
  else if (k === "pbGenerate") generatePlaybook();
  else if (k === "pbActivate" && canActivate(pb)) { snapshot(pb, "Made active"); S.activePb = pb.id; savePlaybooks(true); toast(`${pb.name} is now active`); render(); }
  else if (k === "pbVersion") { snapshot(pb, ($("#pbNote") || {}).value || ""); v.versionNote = ""; savePlaybooks(true); toast(`Saved version ${pb.version - 1}`); render(); }
  else if (k === "pbRestore") { restoreVersion(pb, Number(b.dataset.v)); savePlaybooks(true); toast("Restored. Review before using it."); render(); }
  else if (k === "pbDup") { const c = duplicatePlaybook(pb); S.playbooks.push(c); v.sel = c.id; savePlaybooks(true); render(); }
  else if (k === "pbDel") { v.confirmDel = true; render(); }
  else if (k === "pbDelNo") { v.confirmDel = false; render(); }
  else if (k === "pbDelYes" && pb.id !== S.activePb) { S.playbooks = S.playbooks.filter((p) => p.id !== pb.id); v.sel = S.activePb; v.confirmDel = false; savePlaybooks(true); render(); }
  else if (k === "addCrit") { pb.criteria.push({ name: "", weight: 1, look_for: "" }); pbChanged(pb, "criteria"); render(); }
  else if (k === "delCrit") { pb.criteria.splice(Number(b.dataset.i), 1); pbChanged(pb, "criteria"); render(); }
  else if (k === "ppAdd") { pb.personas.push({ title: "", role: "Influencer", cares_about: "" }); pbChanged(pb, "personas"); render(); }
  else if (k === "ppDel") { pb.personas.splice(Number(b.dataset.i), 1); pbChanged(pb, "personas"); render(); }
  else if (k === "poAdd") { pb.objections.push({ objection: "", response: "" }); pbChanged(pb, "objections"); render(); }
  else if (k === "poDel") { pb.objections.splice(Number(b.dataset.i), 1); pbChanged(pb, "objections"); render(); }
  else if (k === "pbToDiscover") { applyPlaybookFilters(pb); go("discover"); }
});
function applyPlaybookFilters(pb) {
  const d = pb.discover || {};
  S.disc.filters = Object.assign(DF0(), { perPage: S.disc.filters.perPage, industry: d.industry || "", keywords: (d.keywords || []).slice(), titles: (d.titles || []).slice(), sizes: (d.sizes || []).slice(), tech: (d.tech || []).slice() });
}
document.addEventListener("input", (e) => {
  const t = e.target;
  if (S.route.v !== "playbook" || !t.dataset) return;
  const pb = selPb();
  if (t.dataset.pf) { const k = t.dataset.pf; pb[k] = LIST_FIELDS.has(k) ? t.value.split("\n").map((x) => x.trim()).filter(Boolean) : t.value; if (k === "valuePropsList") pb.valueProps = pb.valuePropsList.join(" "); pbChanged(pb, k === "name" ? null : k); }
  else if (t.dataset.c != null) { const c = pb.criteria[Number(t.dataset.c)]; if (c) { c[t.dataset.k] = t.dataset.k === "weight" ? Number(t.value) : t.value; pbChanged(pb, "criteria"); } }
  else if (t.dataset.pp != null) { const p = pb.personas[Number(t.dataset.pp)]; if (p) { p[t.dataset.k] = t.value; pbChanged(pb, "personas"); } }
  else if (t.dataset.po != null) { const o = pb.objections[Number(t.dataset.po)]; if (o) { o[t.dataset.k] = t.value; pbChanged(pb, "objections"); } }
  else if (t.dataset.pi) { const n = Number(t.value); if (Number.isFinite(n)) { pb.intentWeights[t.dataset.pi] = Math.max(0, Math.min(0.5, n)); pbChanged(pb); } }
  else if (t.dataset.pd) { const k = t.dataset.pd; pb.discover[k] = k === "industry" ? t.value : t.value.split(",").map((x) => x.trim()).filter(Boolean); pbChanged(pb); }
  else if (t.dataset.pg) { S.pbView.gen[t.dataset.pg] = t.value; }
});
document.addEventListener("change", (e) => {
  const t = e.target;
  if (S.route.v !== "playbook") return;
  const pb = selPb();
  if (t.dataset.actChange === "pbReview") { pb.reviewed = t.checked; if (t.checked) snapshot(pb, "Reviewed"); savePlaybooks(true); render(); }
  else if (t.dataset.c != null && t.tagName === "SELECT") { const c = pb.criteria[Number(t.dataset.c)]; if (c) { c.weight = Number(t.value); pbChanged(pb, "criteria"); } }
  else if (t.dataset.pp != null && t.tagName === "SELECT") { const p = pb.personas[Number(t.dataset.pp)]; if (p) { p.role = t.value; pbChanged(pb, "personas"); } }
  else if (t.dataset.pg === "template") S.pbView.gen.template = t.value;
});
