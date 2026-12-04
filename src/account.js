/* ---------- accounts, account intelligence and scoring ---------- */
const TABS = [["brief", "Overview"], ["score", "Scorecard"], ["people", "Buying group"], ["sequence", "Sequence"], ["outreach", "Outreach"], ["call", "Call prep"], ["sources", "Sources"], ["notes", "Outcome & notes"]];
const KIND_CHIP = { verified: "website", provider: "website", user: "notes", source: "", inference: "inferred", conflicting: "", unknown: "inferred" };

/** Older saved plans (and the sample) are shown through the same views. */
function R(a) {
  const b = a.brief;
  if (!b) return null;
  if (b.v === 3) return b;
  return Object.assign({}, b, {
    v: "legacy", claims: [], sources: [], conflicts: [], products: [], developments: [], technology: [], competition: [],
    overview: { text: b.company ? b.company.one_liner : "", claim_ids: [] }, business_model: { text: "", claim_ids: [] }, strategy: { text: b.read || "", claim_ids: [] },
    assessments: legacyAssessments(b), signals: legacySignals(b),
    pains: (b.pains || []).map((p) => Object.assign({ basis: "hypothesis", claim_ids: [] }, p)),
    committee: (b.committee || []).map((p) => Object.assign({ basis: "hypothesis", claim_ids: [] }, p)),
    sequence: (b.sequence || []).map((s) => Object.assign({ support: "generic", claim_ids: [] }, s)),
  });
}
function scoresOf(a) {
  const r = R(a);
  if (r) return scoreAccount({ assessments: r.assessments, signals: r.signals }, pbOf(a));
  if (a.light && Array.isArray(a.light.assessments)) return scoreAccount({ assessments: a.light.assessments, signals: a.light.signals || [] }, pbOf(a));
  return { fit: null, intent: null, coverage: 0, criteria: [], signals: [], recommendation: { key: "insufficient", ...RECS.insufficient, why: "Not researched yet." } };
}
const fitOf = (a) => scoresOf(a).fit;
function freshOf(a) {
  const sig = a.brief ? a.brief.criteriaSig : a.light ? a.light.criteriaSig : null;
  const at = a.researchedAt || (a.light && a.light.scoredAt) || null;
  return freshness(a.sample ? Date.now() - 4 * D : at, pbOf(a).criteria, sig);
}
const recChip = (rec) => `<span class="rec ${rec.tone}">${esc(rec.label)}</span>`;

function cite(a, ids) {
  const r = R(a);
  if (!r || !ids || !ids.length) return "";
  return ids.map((id) => {
    const c = r.claims.find((x) => x.id === id);
    if (!c) return "";
    const ev = c.evidence.map((e) => `<div class="q">“${esc(e.quote)}”${e.matched ? "" : ' <span class="unk">(quote not found)</span>'}<br>${e.url ? `<a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.title || e.url)}</a>` : esc(e.title)} <span class="muted">[${esc(e.source)}]</span></div>`).join("");
    return `<details class="cite"><summary title="${esc(CLAIM_KIND[c.status])}">${esc(id)}</summary><div class="pop"><span class="chip ${KIND_CHIP[c.status] || ""}">${esc(CLAIM_KIND[c.status])}</span> ${esc(c.text)}${ev || '<div class="unk">No source.</div>'}${c.note ? `<div class="unk">${esc(c.note)}</div>` : ""}</div></details>`;
  }).join("");
}

/* ---------- accounts list ---------- */
S.sel = new Set();
function vAccounts() {
  const list = all();
  if (!list.length) return `<div class="top"><div><h1>Accounts</h1></div></div><div class="empty"><b>No accounts yet</b>Add one to get a full account plan, find companies in Discover leads, or import a list.<div class="row" style="justify-content:center;margin-top:14px"><a class="btn" href="#new">New account</a><a class="btn sec" href="#discover">Discover leads</a><a class="btn sec" href="#import">Import a list</a></div></div>`;
  const seqN = list.filter((a) => a.stage === "In sequence").length;
  const dueN = list.filter((a) => { const n = nextTouch(a); return n && day0(n.due) <= day0(Date.now()); }).length;
  const failed = list.filter((a) => a.researchState === "failed");
  const stuck = list.filter((a) => ["queued", "running"].includes(a.researchState) && !Q.list.includes(a) && !S.busy[a.id]);
  const queued = list.filter((a) => a.researchState === "queued" || a.researchState === "running").length;
  return `${sampleBanner()}${stuck.length ? `<div class="banner"><span>${stuck.length} account${stuck.length === 1 ? " was" : "s were"} waiting for research when the page closed. Nothing was charged for ${stuck.length === 1 ? "it" : "them"} yet.</span><span class="row"><button class="btn sm" data-act="resumeQueue" ${S.mode === "static" ? "disabled" : ""}>Resume</button><button class="btn sec sm" data-act="dropQueue">Cancel</button></span></div>` : ""}
  <div class="top"><div><h1>Accounts</h1><p class="lede">${list.length} accounts, ${seqN} in sequence${dueN ? `, <b style="color:var(--ink)">${dueN} with a touch due today</b>` : ""}${queued ? `, ${queued} being researched` : ""}.</p></div>
  <div class="row"><button class="btn sec" data-act="exportAccounts">Export CSV</button><a class="btn" href="#new">New account</a></div></div>
  <div class="tools">
    <input id="q" type="search" placeholder="Search accounts" value="${esc(S.filt.q)}" aria-label="Search accounts">
    <select id="recF" aria-label="Next step">${[["All", "All next steps"]].concat(Object.entries(RECS).map(([k, v]) => [k, v.label])).map(([k, l]) => `<option value="${k}" ${S.filt.rec === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
    <select id="stageF" aria-label="Stage">${["All"].concat(STAGES).map((s) => `<option ${S.filt.stage === s ? "selected" : ""}>${s === "All" ? "All stages" : s}</option>`).join("")}</select>
    <select id="sortF" aria-label="Sort">${[["fit", "Sort: fit"], ["intent", "Sort: intent"], ["due", "Sort: next touch"], ["recent", "Sort: recently updated"], ["name", "Sort: name"]].map(([k, l]) => `<option value="${k}" ${(S.filt.sort || "fit") === k ? "selected" : ""}>${l}</option>`).join("")}</select>
    ${S.playbooks.length > 1 ? `<select id="pbF" aria-label="Playbook"><option value="All">All playbooks</option>${S.playbooks.map((p) => `<option value="${p.id}" ${S.filt.pb === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>` : ""}
  </div>
  <div class="bulk"><b>${S.sel.size} selected</b><button class="btn sm" data-act="researchSel" ${S.sel.size && S.mode !== "static" ? "" : "disabled"}>Research selected</button>${failed.length ? `<button class="btn sec sm" data-act="retryFailed" ${S.mode === "static" ? "disabled" : ""}>Retry ${failed.length} failed</button>` : ""}${S.sel.size ? '<button class="btn sec sm" data-act="clearSel">Clear</button>' : ""}<span class="hint" style="margin:0 0 0 auto">Scores: ICP fit, buying intent, evidence coverage.</span></div>
  <div class="scroll"><table class="stack"><thead><tr><th style="width:28px"></th><th>Account</th><th>Fit</th><th>Intent</th><th>Evidence</th><th>Next step</th><th>Stage</th><th>Next touch</th></tr></thead><tbody id="rows">${rowsHtml()}</tbody></table></div>`;
}
function rowsHtml() {
  const q = S.filt.q.toLowerCase();
  const rows = all().map((a) => ({ a, s: scoresOf(a) })).filter(({ a, s }) => (!q || (a.company + " " + (a.contactName || "")).toLowerCase().includes(q)) && (!S.filt.rec || S.filt.rec === "All" || s.recommendation.key === S.filt.rec) && (S.filt.stage === "All" || a.stage === S.filt.stage) && (!S.filt.pb || S.filt.pb === "All" || pbOf(a).id === S.filt.pb))
    .sort(SORTS[S.filt.sort || "fit"] || SORTS.fit);
  if (!rows.length) return `<tr><td colspan="8" class="muted">No accounts match.</td></tr>`;
  const pg = Math.min(pageOf("acct"), Math.max(1, Math.ceil(rows.length / 50)));
  return rows.slice((pg - 1) * 50, pg * 50).map(({ a, s }) => {
    const n = nextTouch(a), d = n ? dueText(n.due) : null, fr = freshOf(a);
    const one = a.brief ? (R(a).company || {}).one_liner : a.light ? a.light.one_liner : a.website;
    const st = a.researchState === "queued" ? "Queued for research" : a.researchState === "running" || S.busy[a.id] ? "Researching…" : a.researchState === "failed" ? "Research failed" : "";
    return `<tr class="click" data-open="${a.id}" tabindex="0"><td data-l="Pick"><input type="checkbox" data-asel="${a.id}" aria-label="Select ${esc(a.company)}" ${S.sel.has(a.id) ? "checked" : ""} ${a.sample ? "disabled" : ""} style="width:18px;height:18px;min-height:0"></td>
    <td><div class="acct">${mono(a.company, 36)}<div><b>${esc(a.company)}${a.demo ? ' <span class="chip" title="Added from demo data. Fictional.">Demo</span>' : ""}</b><small>${esc(one || "")}</small>${st ? `<small style="color:${a.researchState === "failed" ? "var(--red)" : "var(--acc)"}">${esc(st)}${a.error && a.researchState === "failed" ? ": " + esc(a.error) : ""}</small>` : fr.state === "stale" || fr.state === "criteria_changed" ? `<small style="color:var(--amb)">${esc(fr.label)}</small>` : ""}</div></div></td>
    <td data-l="Fit"><span class="fitc">${s.fit ?? "–"} ${tierChip(s.fit)}</span></td>
    <td data-l="Intent" class="num0">${s.intent ?? "–"}</td>
    <td data-l="Evidence" class="num0">${s.coverage}</td>
    <td data-l="Next step">${recChip(s.recommendation)}</td>
    <td data-l="Stage"><span class="${stageCls(a.stage)}">${esc(a.stage)}</span></td>
    <td data-l="Next touch">${d ? `<span class="due ${d.late ? "late" : ""}">${CH[n.step.channel]}, ${d.txt.charAt(0).toLowerCase() + d.txt.slice(1)}</span>` : ""}</td></tr>`;
  }).join("") + (rows.length > 50 ? `<tr><td colspan="8">${pager("acct", rows.length, pg)}</td></tr>` : "");
}
const SORTS = {
  fit: (x, y) => (y.s.fit ?? -1) - (x.s.fit ?? -1),
  intent: (x, y) => (y.s.intent ?? -1) - (x.s.intent ?? -1),
  name: (x, y) => x.a.company.localeCompare(y.a.company),
  recent: (x, y) => (y.a.updated || 0) - (x.a.updated || 0),
  due: (x, y) => ((nextTouch(x.a) || {}).due || 9e15) - ((nextTouch(y.a) || {}).due || 9e15),
};

/* ---------- one account ---------- */
function vAccount(a) {
  if (!a) return `<div class="empty"><b>That account isn't here</b><a href="#accounts">Back to accounts</a></div>`;
  const r = R(a), s = scoresOf(a), tab = S.route.tab, pb = pbOf(a), fr = freshOf(a);
  const c = r ? r.company || {} : {};
  const one = r ? c.one_liner : a.light ? a.light.one_liner : "";
  const site = a.website ? (/^https?:\/\//.test(a.website) ? a.website : "https://" + a.website) : "";
  const meta = [
    c.segment ? `<span><b>${esc(c.segment)}</b></span>` : "", c.location ? `<span>${esc(c.location)}</span>` : "", c.size_signal ? `<span>${esc(c.size_signal)}</span>` : "",
    site ? `<span><a href="${esc(site)}" target="_blank" rel="noopener">${esc(a.website)}</a></span>` : "",
    a.contactName || a.contactTitle ? `<span>Contact: <b>${esc([a.contactName, a.contactTitle].filter(Boolean).join(", "))}</b></span>` : "",
    `<span>Playbook: <b>${esc(pb.name)}</b>${a.researchPb && a.researchPb.version && a.researchPb.version !== pb.version ? ` (researched with v${a.researchPb.version})` : ""}</span>`,
  ].join("");
  const busy = S.busy[a.id];
  const T = { brief: tBrief, score: tScore, people: tPeople, sequence: tSequence, outreach: typeof tOutreach === "function" ? tOutreach : tBrief, call: tCall, sources: tSources, notes: tNotes };
  const body = busy ? working(a) : !r ? notResearched(a) : (T[tab] || tBrief)(a);
  return `${a.sample ? sampleBanner() : ""}<div class="crumb"><a href="#accounts">Accounts</a> / ${esc(a.company)}</div>
  <div class="ahead">${mono(a.company, 56)}<div><h1 class="aname">${esc(a.company)}</h1>${one ? `<p class="aline">${esc(one)}</p>` : ""}<div class="meta">${meta}</div></div>
    <div class="ring">${ring(s.fit)}<span class="lab">Stage</span><select data-field="stage" aria-label="Stage">${STAGES.map((x) => `<option ${a.stage === x ? "selected" : ""}>${x}</option>`).join("")}</select></div></div>
  <div class="gauges">${gauge("ICP fit", s.fit, s.fit == null ? "Insufficient evidence" : "")}${gauge("Buying intent", s.intent, s.intent == null ? "Not researched" : s.intent === 0 ? "No observed signals" : "")}${gauge("Evidence coverage", s.coverage, "Share of the scoring backed by evidence. Not a probability.")}
    <div class="gauge rec-box"><span class="lab">Recommendation</span>${recChip(s.recommendation)}<span class="hint" style="margin:4px 0 0">${esc(s.recommendation.why)}</span>${r || a.light ? `<span class="hint" style="margin:6px 0 0;color:${fr.state === "fresh" ? "var(--mute)" : "var(--amb)"}">${esc(fr.label)}</span>` : ""}</div></div>
  ${r && !busy ? `<nav class="tabs" aria-label="Account sections">${TABS.map(([k, l]) => `<a href="#acct-${a.id}-${k}" ${tab === k ? 'aria-current="page"' : ""}>${l}</a>`).join("")}</nav>` : '<div style="height:24px"></div>'}
  ${a.reviewRequired && r && !busy ? `<div class="banner"><span>Researched by an automation (${esc(a.leadSource || "n8n")}). Check the claims and sources before you act on it.</span><button class="btn sm" data-act="markReviewed">Mark reviewed</button></div>` : ""}
  ${a.warnings && a.warnings.length && r && !busy ? `<div class="warn">${a.warnings.map(esc).join(" ")}</div>` : ""}
  ${body}`;
}
function gauge(label, v, note) {
  return `<div class="gauge"><span class="lab">${label}</span><b>${v ?? "–"}</b><span class="mtr"><i style="width:${v || 0}%"></i></span>${note ? `<span class="hint" style="margin:4px 0 0">${esc(note)}</span>` : ""}</div>`;
}

function working(a) {
  const s = S.busy[a.id], secs = Math.round((Date.now() - s.start) / 1000);
  const what = S.mode === "server" ? "Reading their site, checking recent news and matching every claim to a source" : "Writing the plan from your notes and checking it against them";
  return `<div class="working"><div class="spin" aria-hidden="true"></div><div><b>${what}</b><span class="muted" id="busyText">${secs}s${s.chars ? `, ${s.chars.toLocaleString()} characters written` : ""}. Usually 40 to 120 seconds.</span>
  <div class="row" style="margin-top:12px"><button class="btn sec sm" data-act="stop" data-id="${a.id}">Stop</button></div></div></div>`;
}

function notResearched(a) {
  const l = a.light;
  return `<div class="cols"><div>
    ${l ? `<div class="blk"><h2>From the list scoring</h2><ul class="items"><li><b>Pain hypothesis</b><span class="ev">${esc(l.pain_hypothesis || "None")}</span></li><li><b>Who to contact</b><span class="ev">${esc(a.contactTitle || l.target_title || "Unknown")}</span></li>${l.opener ? `<li><b>First line</b><span class="ev">${esc(l.opener)}</span></li>` : ""}</ul></div>` : ""}
    <div class="panel"><h2>Build the full plan</h2><p class="muted" style="margin:0 0 12px">Claims with sources, a scorecard, the buying group, a sequence and call prep.${S.mode === "claude" ? " This version can't browse: paste what you know first." : ""}</p>
    <div class="f"><label for="acct-notes">What you already know</label><textarea id="acct-notes" data-field="notes" rows="5" placeholder="Their events page, a post, notes from a call.">${esc(a.notes || "")}</textarea></div>
    <button class="btn" data-act="research" data-id="${a.id}" ${S.mode === "static" || a.sample ? "disabled" : ""}>Build account plan</button>${a.sample ? '<p class="hint">Sample account. Add a real one to try it.</p>' : ""}
    ${a.error ? `<p class="err">${esc(a.error)}</p>` : ""}</div>
  </div><div>${a.seqStart || a.stage !== "New" ? `<div class="callout"><h2>Status</h2><p>${esc(a.stage)}${a.seqStart ? `. Sequence started ${fmtDay(a.seqStart)}.` : "."}</p></div>` : ""}</div></div>`;
}

function tBrief(a) {
  const r = R(a);
  const list = (items, f, empty) => (items && items.length ? `<ul class="items">${items.map(f).join("")}</ul>` : `<p class="unk">${empty}</p>`);
  return `<div class="cols"><div>
    ${r.read ? `<div class="blk"><p class="read">${esc(r.read)}</p></div>` : ""}
    <div class="blk"><h2>Company overview</h2><p style="margin:0">${r.overview.text ? esc(r.overview.text) + cite(a, r.overview.claim_ids) : '<span class="unk">Unknown</span>'}</p></div>
    <div class="blk"><h2>Business model</h2><p style="margin:0">${r.business_model.text ? esc(r.business_model.text) + cite(a, r.business_model.claim_ids) : '<span class="unk">Unknown</span>'}</p></div>
    <div class="blk"><h2>Products</h2>${list(r.products, (p) => `<li><b>${esc(p.name)}</b>${cite(a, p.claim_ids)}<span class="ev">${esc(p.text)}</span></li>`, "No products identified from sources.")}</div>
    <div class="blk"><h2>Potential pain points</h2>${list(r.pains, (p) => `<li><b>${esc(p.pain)}</b> <span class="chip ${p.basis === "stated" ? "high" : "inferred"}">${p.basis === "stated" ? "Stated in a source" : "Hypothesis"}</span>${cite(a, p.claim_ids)}<span class="ev">${esc(p.evidence)}</span></li>`, "None identified.")}</div>
    <div class="blk"><h2>Competitive landscape</h2>${list(r.competition, (c) => `<li>${esc(c.text)}${cite(a, c.claim_ids)}</li>`, "Nothing in the sources.")}</div>
    <div class="blk"><h2>Risks</h2><ul class="items risk">${(r.risks || []).map((x) => `<li>${esc(x)}</li>`).join("") || '<li class="muted">None flagged.</li>'}</ul></div>
  </div><div>
    ${r.strategy && r.strategy.text ? `<div class="callout"><h2>Recommended strategy</h2><p>${esc(r.strategy.text)}${cite(a, r.strategy.claim_ids)}</p>${r.next_step ? `<p style="margin-top:8px"><b>Next:</b> ${esc(r.next_step)}</p>` : ""}</div>` : r.next_step ? `<div class="callout"><h2>Next step</h2><p>${esc(r.next_step)}</p></div>` : ""}
    <div class="blk"><h2>Recent developments</h2><ol class="tl">${(r.developments.length ? r.developments.map((d) => ({ when: d.when, t: d.text, ids: d.claim_ids })) : (r.signals || []).map((s) => ({ when: s.when, t: s.signal, ids: s.claim_ids || [] }))).map((d) => `<li><span class="when">${esc(d.when || "Date unknown")}</span><b>${esc(d.t)}</b>${cite(a, d.ids)}</li>`).join("") || '<li class="muted">Nothing recent found.</li>'}</ol></div>
    <div class="blk"><h2>Technology signals</h2>${list(r.technology, (t) => `<li>${esc(t.text)}${cite(a, t.claim_ids)}</li>`, "None found.")}</div>
    ${r.conflicts && r.conflicts.length ? `<div class="blk"><h2>Conflicting information</h2><ul class="items">${r.conflicts.map((c) => `<li>${esc(c.text)}${cite(a, c.claim_ids)}</li>`).join("")}</ul></div>` : ""}
    <div class="blk"><h2>Confirm on the first call</h2><ul class="items">${(r.unknowns || []).map((u) => `<li>${esc(u)}</li>`).join("") || '<li class="muted">Nothing listed.</li>'}</ul></div>
    <div class="row">${copyBtn(planText(a), "Copy plan as text")}${a.sample ? "" : `<button class="btn sec sm" data-act="research" data-id="${a.id}" ${S.mode === "static" ? "disabled" : ""}>Refresh research</button>`}</div>
  </div></div>`;
}

function tScore(a) {
  const s = scoresOf(a), r = R(a), pb = pbOf(a);
  const byName = new Map((r.assessments || []).map((x) => [String(x.criterion).toLowerCase(), x]));
  return `<div class="cols"><div>
    <div class="blk"><h2>ICP criteria</h2><p class="hint" style="margin:-6px 0 10px">Weights come from the ${esc(pb.name)} playbook. Unknown criteria are left out of fit, never counted as a match.</p>
    <div class="scroll"><table class="stack"><thead><tr><th>Criterion</th><th>Weight</th><th>Assessment</th><th>Evidence</th></tr></thead><tbody>${s.criteria.map((c) => { const x = byName.get(c.name.toLowerCase()) || {}; return `<tr><td><b>${esc(c.name)}</b><small class="muted" style="display:block">${esc(x.rationale || "")}</small>${c.missing && x.missing ? `<small class="unk" style="display:block">Missing: ${esc(x.missing)}</small>` : ""}</td><td data-l="Weight">×${c.weight}</td><td data-l="Assessment"><span class="pips ${c.missing ? "unk" : ""}">${[1, 2, 3, 4, 5].map((i) => `<i class="${c.value != null && i <= Math.round(c.value * 5) ? "on" : ""}"></i>`).join("")}</span> ${esc(ASSESS_LABEL[c.assessment])}</td><td data-l="Evidence"><span class="chip ${KIND_CHIP[c.evidenceType] || ""}">${esc(EVIDENCE_LABEL[c.evidenceType] || c.evidenceType)}</span>${cite(a, x.claim_ids)}</td></tr>`; }).join("")}</tbody></table></div></div>
  </div><div>
    <div class="blk"><h2>Buying signals</h2><ul class="items">${s.signals.map((x) => `<li><b>${esc(x.signal || x.description || "")}</b> <span class="chip ${x.observed ? "website" : "inferred"}">${x.observed ? "Observed" : "Inferred"}</span> <span class="muted" style="font-size:13px">${esc((INTENT_TYPES.find((t) => t.v === x.type) || {}).l || x.type)}${x.when ? ", " + esc(x.when) : ""} · ${x.points} pts</span>${cite(a, x.claim_ids)}${x.why ? `<span class="ev">${esc(x.why)}</span>` : ""}</li>`).join("") || '<li class="muted">No buying signals found in the sources.</li>'}</ul>
    <p class="hint">Inferred signals count for a quarter. Older signals count less.</p></div>
    <div class="callout"><h2>${esc(s.recommendation.label)}</h2><p>${esc(s.recommendation.why)}</p></div>
  </div></div>`;
}

function tPeople(a) {
  const r = R(a);
  return `<p class="lede" style="margin:-6px 0 18px">Who's likely involved in a yes. These are hypotheses unless a source supports them. Use Contacts to find real people.</p>
  <div class="ppl">${(r.committee || []).map((p) => `<div class="person ${esc(String(p.role).split(" ")[0])}"><span class="role">${esc(p.role)} <span class="chip ${p.basis === "evidence" ? "website" : "inferred"}">${p.basis === "evidence" ? "Supported" : "Hypothesis"}</span></span><h3>${esc(p.name ? `${p.name}, ${p.title}` : p.title)}</h3><dl style="margin:0"><dt>Cares about</dt><dd>${esc(p.cares_about)}</dd><dt>How to work them</dt><dd>${esc(p.approach)}${cite(a, p.claim_ids)}</dd></dl></div>`).join("")}</div>
  <div class="blk" style="margin-top:30px"><h2>Saved contacts</h2>${(a.contacts || []).length ? `<ul class="items">${a.contacts.map((x) => `<li><b>${esc(x.name || "Unknown")}</b>, ${esc(x.title || "")} <span class="chip">${esc(x.committeeRole)}</span> <span class="chip ${x.roleBasis === "confirmed" ? "notes" : "inferred"}">${x.roleBasis === "confirmed" ? "Confirmed" : "Hypothesis"}</span>${x.email ? `<span class="ev">${esc(x.email)}</span>` : ""}</li>`).join("")}</ul>` : '<p class="unk">None yet.</p>'}<a class="btn sec sm" href="#contacts" data-act="findPeople" data-id="${a.id}">Find people at ${esc(a.company)}</a></div>
  <div class="blk" style="margin-top:30px"><h2>Supported first lines for email 1</h2><ul class="items">${(r.openers || []).map((o) => `<li class="row" style="justify-content:space-between;flex-wrap:nowrap"><span>${esc(o)}</span>${copyBtn(o)}</li>`).join("") || '<li class="muted">No first line could be backed by a source.</li>'}</ul>
  ${(r.openersRejected || []).length ? `<p class="hint">${r.openersRejected.length} suggested line${r.openersRejected.length === 1 ? " was" : "s were"} left out because ${r.openersRejected.length === 1 ? "it wasn't" : "they weren't"} backed by a source.</p>` : ""}</div>`;
}

function tSequence(a) {
  const r = R(a), n = nextTouch(a);
  const head = a.seqStart ? `<span>Started ${fmtDay(a.seqStart)}. ${Object.keys(a.done || {}).length} of ${r.sequence.length} steps done.</span>` : `<span class="muted">Not started. Starting sets day 1 to today and moves the account to In sequence.</span>`;
  const SUP = { supported: ["website", "Backed by sources"], generic: ["", "No account facts used"], unsupported: ["inferred", "Cites claims that aren't verified"], familiarity: ["", "Implies familiarity. Rewrite before sending"] };
  return `<div class="seqbar"><div>${head}</div><div class="row">
    <div class="seg" role="group" aria-label="First line test">${["A", "B"].map((v) => `<button data-act="variant" data-v="${v}" aria-pressed="${a.variant === v}">${v === "A" ? "A, personal" : "B, template"}</button>`).join("")}</div>
    ${a.seqStart ? `<button class="btn sec" data-act="resetSeq">Reset</button>` : `<button class="btn" data-act="startSeq">Start sequence</button>`}</div></div>
  <ol class="steps">${r.sequence.map((s, i) => {
    const done = (a.done || {})[i], due = a.seqStart ? a.seqStart + (s.day - 1) * D : null, dt = due ? dueText(due) : null;
    const body = s.channel === "email" ? emailBody(a, i) : s.body;
    const full = s.channel === "email" ? `Subject: ${s.subject}\n\n${body}` : body;
    const sup = SUP[s.support] || SUP.generic;
    return `<li class="step ${done ? "done" : n && n.i === i ? "next" : ""}"><div class="day"><b>Day ${s.day}</b><span class="ic">${done ? IC.check : IC[s.channel]}</span></div>
    <div class="msg"><header><span class="t">${CH[s.channel]}${s.purpose ? `: ${esc(s.purpose)}` : ""}</span><span class="d ${!done && dt && dt.late ? "late" : ""}">${done ? "Done " + fmtDay(done) : dt ? dt.txt : ""}</span></header>
    ${s.subject ? `<div class="subj">${esc(s.subject)}</div>` : ""}<pre>${esc(body)}</pre>
    <div class="varnote"><span class="chip ${sup[0]}" ${s.support === "familiarity" ? 'style="color:var(--red)"' : ""}>${sup[1]}</span>${cite(a, s.claim_ids)}${i === 0 && s.channel === "email" && a.variant === "B" ? " Variant B: the first line is your playbook's template line." : ""}</div>
    <div class="foot">${copyBtn(full)}${a.seqStart ? `<button class="btn sec sm" data-act="done" data-i="${i}">${done ? "Undo" : "Mark done"}</button>` : ""}${s.channel === "email" && a.contactEmail ? `<span class="muted" style="font-size:13px;align-self:center">To: ${esc(a.contactEmail)}</span>` : ""}</div></div></li>`;
  }).join("")}</ol>`;
}

function tCall(a) {
  const c = R(a).call;
  return `<div class="cols"><div>
    <div class="blk"><h2 class="row" style="justify-content:space-between">First 20 seconds ${copyBtn(c.opener)}</h2><p class="say">${esc(c.opener)}</p></div>
    <div class="blk"><h2>Discovery</h2><ul class="qs">${c.discovery.map((q) => `<li><span class="a">${esc(q.area)}</span><span>${esc(q.question)}</span></li>`).join("")}</ul></div>
    <div class="blk"><h2>Objections</h2>${c.objections.map((o) => `<div class="obj"><span class="o">“${esc(o.objection)}”</span><span>${esc(o.response)}</span></div>`).join("")}</div>
  </div><div>
    <div class="blk"><h2 class="row" style="justify-content:space-between">Voicemail ${copyBtn(c.voicemail)}</h2><p style="margin:0">${esc(c.voicemail)}</p></div>
    <div class="callout"><h2>Bring these up</h2><p>${R(a).signals.filter((s) => s.observed).slice(0, 2).map((s) => esc(s.signal)).join(". ") || "No observed signals. Lead with a question instead."}</p></div>
    <div class="blk"><h2>Confirm</h2><ul class="items">${R(a).unknowns.map((u) => `<li>${esc(u)}</li>`).join("")}</ul></div>
  </div></div>`;
}

function tSources(a) {
  const r = R(a);
  if (r.v === "legacy") return `<div class="empty"><b>This plan was made before source tracking</b>Refresh the research to get claim-level sources.</div>`;
  const by = (k) => r.claims.filter((c) => c.status === k).length;
  return `<div class="kpis">${["verified", "provider", "user", "inference", "conflicting"].map((k) => `<div class="kpi"><b>${by(k)}</b><span>${esc(CLAIM_KIND[k])}</span></div>`).join("")}</div>
  <div class="cols"><div><div class="blk"><h2>Claims</h2><ul class="items">${r.claims.map((c) => `<li><span class="chip ${KIND_CHIP[c.status] || ""}">${esc(c.id)} · ${esc(CLAIM_KIND[c.status])}</span> ${esc(c.text)}${c.evidence.map((e) => `<span class="ev">“${esc(e.quote)}” <span class="muted">[${esc(e.source)}]${e.matched ? "" : " quote not found"}</span></span>`).join("")}${c.note ? `<span class="ev unk">${esc(c.note)}</span>` : ""}</li>`).join("") || '<li class="muted">No claims.</li>'}</ul></div></div>
  <div><div class="blk"><h2>Sources</h2><ul class="items">${r.sources.map((s) => `<li><b>${esc(s.id)}</b> ${s.url && /^https:/.test(s.url) ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title || s.url)}</a>` : esc(s.title || s.url || "")}<span class="ev">${esc({ website: "Their website", search: "Search result excerpt", user: "Your notes", provider: "Provider record" }[s.kind] || s.kind)}. Retrieved ${esc(new Date(s.retrievedAt).toLocaleDateString())}${s.publishedAt ? `, published ${esc(String(s.publishedAt).slice(0, 10))}` : ""}.${(s.flags || []).length ? ` <span style="color:var(--red)">${esc(s.flags.join(", "))}: treated as data only.</span>` : ""}</span></li>`).join("") || '<li class="muted">No sources were available.</li>'}</ul></div></div></div>`;
}

function tNotes(a) {
  return `<div class="cols"><div>
    <div class="blk"><h2>Outcome</h2><div class="toggles">
      <label class="tog"><input type="checkbox" data-field="replied" ${a.replied ? "checked" : ""}>They replied</label>
      <label class="tog"><input type="checkbox" data-field="meeting" ${a.meeting ? "checked" : ""}>Meeting booked</label></div>
      <p class="hint">These feed the reply-rate numbers on the Pipeline page.</p></div>
    <div class="blk"><label for="log"><h2 style="margin:0">Notes</h2></label><textarea id="log" data-field="log" rows="9" placeholder="What they said, who else to talk to, when to follow up.">${esc(a.log || "")}</textarea></div>
    <div class="blk"><h2>Contact</h2><div class="g3"><div class="f"><label for="c-n">Name</label><input id="c-n" data-field="contactName" value="${esc(a.contactName || "")}"></div><div class="f"><label for="c-t">Title</label><input id="c-t" data-field="contactTitle" value="${esc(a.contactTitle || "")}"></div><div class="f"><label for="c-e">Email</label><input id="c-e" data-field="contactEmail" type="email" value="${esc(a.contactEmail || "")}"></div></div></div>
  </div><div>
    <div class="blk"><h2>Your research notes</h2><p class="muted" style="white-space:pre-wrap;margin:0">${esc(a.notes || "None.")}</p></div>
    <div class="blk"><h2>Ownership and source</h2><div class="g3"><div class="f"><label for="o-owner">Owner</label><input id="o-owner" data-field="owner" value="${esc(a.owner || "")}" placeholder="${esc((S.auth && S.auth.user && S.auth.user.email) || "Name")}" ${a.sample ? "disabled" : ""}></div><div class="f"><label for="o-camp">Campaign</label><input id="o-camp" data-field="campaign" value="${esc(a.campaign || "")}" list="campList" ${a.sample ? "disabled" : ""}><datalist id="campList">${[...new Set(all().map((x) => x.campaign).filter(Boolean))].map((c) => `<option value="${esc(c)}">`).join("")}</datalist></div><div class="f"><label for="o-src">Lead source</label><input id="o-src" data-field="leadSource" value="${esc(leadSourceOf(a))}" list="srcList" ${a.sample ? "disabled" : ""}><datalist id="srcList">${["manual", "import", "apollo", "web", "hubspot", "webhook", "referral", "event"].map((c) => `<option value="${c}">`).join("")}</datalist></div></div>
      ${(a.stageHistory || []).length ? `<p class="hint">Stage history: ${a.stageHistory.slice(-6).map((h) => `${esc(h.to)} (${esc(new Date(h.at).toLocaleDateString())})`).join(" → ")}</p>` : ""}
      ${(a.tasks || []).length ? `<ul class="items">${a.tasks.map((t) => `<li><label class="tog" style="border:0;padding:0;min-height:0"><input type="checkbox" data-task="${esc(t.id)}" data-acct="${a.id}" ${t.doneAt ? "checked" : ""}>${esc(t.title)}</label> <span class="muted">${t.due ? esc(dueText(t.due).txt) : ""}</span></li>`).join("")}</ul>` : ""}<a href="#sequences" class="hint">Add tasks on the Sequences page</a></div>
    <div class="blk"><h2>Playbook</h2><select data-field="playbookId" aria-label="Playbook">${S.playbooks.map((p) => `<option value="${p.id}" ${pbOf(a).id === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select><p class="hint">Scores use this playbook's weights. Changing criteria marks the research for a refresh.</p></div>
    ${(a.history || []).length ? `<div class="blk"><h2>Earlier research</h2><ul class="items">${a.history.map((h) => `<li>${esc(new Date(h.at).toLocaleDateString())} · ${esc(h.pbName || "")} v${esc(h.pbVersion || "?")}<span class="ev">${esc((h.brief && h.brief.read) || "")}</span></li>`).join("")}</ul></div>` : ""}
    ${a.sample ? "" : `<div class="blk"><span id="delWrap"><button class="btn danger" data-act="askDelete">Delete account</button></span></div>`}
  </div></div>`;
}

/* ---------- text and CSV export ---------- */
function planText(a) {
  const r = R(a), s = scoresOf(a);
  const L = [`${a.company}: ICP fit ${s.fit ?? "insufficient evidence"}, intent ${s.intent ?? "n/a"}, evidence ${s.coverage}. ${s.recommendation.label}.`, (r.company || {}).one_liner || "", "", r.read || "", ""];
  L.push("CRITERIA", ...s.criteria.map((c) => `- ${c.name} (x${c.weight}): ${ASSESS_LABEL[c.assessment]} [${EVIDENCE_LABEL[c.evidenceType]}]`), "");
  L.push("SIGNALS", ...s.signals.map((x) => `- ${x.when ? x.when + ": " : ""}${x.signal || ""} (${x.observed ? "observed" : "inferred"})`), "");
  L.push("PAIN POINTS", ...r.pains.map((p) => `- ${p.pain} (${p.basis === "stated" ? "stated in a source" : "hypothesis"})`), "");
  L.push("BUYING GROUP (hypotheses)", ...r.committee.map((p) => `- ${p.role}: ${p.name ? p.name + ", " : ""}${p.title}`), "");
  L.push("SEQUENCE", ...r.sequence.map((x, i) => `Day ${x.day}, ${CH[x.channel]}${x.subject ? ` (subject: ${x.subject})` : ""}\n${x.channel === "email" ? emailBody(a, i) : x.body}\n`));
  if (r.claims && r.claims.length) L.push("SOURCES", ...r.sources.map((x) => `[${x.id}] ${x.title || ""} ${x.url || ""}`));
  return L.join("\n");
}
function exportAccounts() {
  const head = ["company", "website", "contact_name", "contact_title", "contact_email", "playbook", "stage", "icp_fit", "buying_intent", "evidence_coverage", "recommendation", "ab_variant", "one_liner", "email1_subject", "email1_body", "replied", "meeting", "researched_at", "demo"];
  const rows = all().map((a) => { const r = R(a), s = scoresOf(a), e1 = r && r.sequence[0]; return [a.company, a.website, a.contactName, a.contactTitle, a.contactEmail, pbOf(a).name, a.stage, s.fit ?? "", s.intent ?? "", s.coverage, s.recommendation.label, a.variant, r ? (r.company || {}).one_liner : a.light ? a.light.one_liner : "", e1 ? e1.subject : a.light ? a.light.subject : "", e1 ? emailBody(a, 0) : a.light ? (a.variant === "A" ? a.light.opener : pbOf(a).templateOpener) : "", repliedOf(a) ? "yes" : "", meetingOf(a) ? "yes" : "", a.researchedAt ? new Date(a.researchedAt).toISOString() : "", a.demo || a.sample ? "yes" : ""]; });
  saveFile(`accounts-${new Date().toLocaleDateString("en-CA")}.csv`, [head].concat(rows).map((r) => r.map(csvCell).join(",")).join("\n"));
}

/* ---------- research ---------- */
let tick;
function providerText(a) {
  const d = a.discovery && a.discovery.record;
  if (!d || a.discovery.provider !== "apollo") return null;
  const lines = [["Name", d.name], ["Domain", d.domain], ["Industry", d.industry], ["Location", d.location], ["Employees (estimate)", d.employees], ["Funding stage", d.funding && d.funding.stage], ["Total funding", d.funding && d.funding.total], ["Description", d.description]].filter(([, v]) => v != null && v !== "").map(([k, v]) => `${k}: ${v}`);
  return lines.length ? { text: lines.join("\n"), title: "Apollo company record", url: d.linkedin || null } : null;
}
async function research(a) {
  const ctl = new AbortController();
  S.busy[a.id] = { start: Date.now(), ctl, chars: 0 };
  delete a.error; delete a.errorCode;
  render();
  clearInterval(tick);
  tick = setInterval(() => { const el = $("#busyText"), s = S.busy[S.route.id]; if (el && s) el.textContent = `${Math.round((Date.now() - s.start) / 1000)}s${s.chars ? `, ${s.chars.toLocaleString()} characters written` : ""}. Usually 40 to 120 seconds.`; }, 1000);
  const pb = pbOf(a);
  const input = { company: a.company, website: a.website, contactName: a.contactName, contactTitle: a.contactTitle, notes: a.notes };
  const prov = providerText(a);
  try {
    let brief, warnings = [];
    if (S.mode === "claude") {
      const sources = collectSources({ notes: a.notes, provider: prov });
      const out = await S.sample.json(buildResearchPrompt(pb, input, sources), { signal: ctl.signal, cache: false, onText: ({ text }) => { if (S.busy[a.id]) S.busy[a.id].chars = text.length; } });
      brief = validateResearch(out, sources, Object.assign({}, input, { playbook: pb }));
      brief.criteriaSig = criteriaSignature(pb.criteria);
      if (!sources.length) warnings.push("No notes were given, so nothing in this plan is verified. Paste what you know and refresh.");
    } else {
      const j = await callServer("api/research", { profile: pb, input, provider: prov }, ctl.signal);
      brief = j.brief; warnings = j.warnings || [];
    }
    if (a.brief) a.history = [{ at: a.researchedAt || Date.now(), pbName: (a.researchPb || {}).name, pbVersion: (a.researchPb || {}).version, brief: a.brief }].concat(a.history || []).slice(0, 3);
    a.brief = brief;
    a.warnings = warnings;
    a.researchedAt = Date.now();
    a.researchPb = { id: pb.id, name: pb.name, version: pb.version };
    if (a.stage === "New") a.stage = "Researched";
  } catch (e) {
    a.error = errText(e);
    a.errorCode = (e && e.code) || (e && e.name === "AbortError" ? "cancelled" : "server");
  }
  delete S.busy[a.id];
  if (!Object.keys(S.busy).length) clearInterval(tick);
  persist(a);
  if (S.route.v === "account" && S.route.id === a.id) { S.route.tab = "brief"; render(); }
  else toast(a.error ? `${a.company}: ${a.error}` : `Plan ready: ${a.company}`);
}
