/* ---------- shared: server calls, metrics rows, small charts ---------- */
const live = () => S.mode === "server" && !S.demoMode;
const signedIn = () => Boolean(S.auth && S.auth.user);
async function pb(method, path, body) {
  const r = await fetch(path, { method, credentials: "same-origin", headers: Object.assign({ "content-type": "application/json", "x-pb-client": "1", "x-access-code": access() }, S.auth && S.auth.ws ? { "x-workspace-id": S.auth.ws } : {}), body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw { code: j.code || "server", message: j.error || `Server error ${r.status}`, status: r.status };
  return j;
}
const pctTxt = (x) => (x == null ? "n/a" : Math.round(x * 100) + "%");
const numTxt = (x) => (x == null ? "n/a" : Number(x).toLocaleString("en-US"));
const usd = (x, d = 4) => (x == null ? "unpriced" : "$" + Number(x).toFixed(d));
const kpi = (v, label, sub) => `<div class="kpi"><b>${v}</b><span>${esc(label)}${sub ? `<br><small class="muted">${esc(sub)}</small>` : ""}</span></div>`;
const sampleTag = (on) => (on ? '<span class="chip news">Sample data</span>' : "");
const errBox = (e) => `<div class="errbox" role="alert"><b>Couldn't load</b><p>${esc(e)}</p></div>`;
const loadingBox = (t) => `<div class="bulk"><span class="spin" style="width:20px;height:20px;border-width:3px"></span><b>${esc(t)}</b></div>`;
const serverOnly = (what) => `<div class="empty"><b>${esc(what)} runs on the deployed server</b>${S.demoMode ? "The demo makes no server calls. Sign in on a deployed copy to use this." : "This copy of the page has no server. Deploy it (see DEPLOYMENT.md) to use this."}</div>`;

/** Turn stored accounts into rows for the shared metrics code. Only logged events count. */
const SEND_TYPE = { email: "Email sent", linkedin: "LinkedIn message", call: "Call" };
function actsOf(a) {
  const out = [];
  for (const h of (a.outreach && a.outreach.history) || []) out.push({ type: h.type, channel: h.channel, outcome: h.outcome, at: h.at, variant: h.variant || a.variant, contactKey: h.contactKey || "primary", source: "outreach" });
  const seq = (a.brief && a.brief.sequence) || [];
  for (const [i, at] of Object.entries(a.done || {})) { const st = seq[i]; if (st && at) out.push({ type: SEND_TYPE[st.channel] || "Email sent", channel: st.channel, outcome: "sent", at: Number(at), variant: a.variant, contactKey: "primary", source: "sequence" }); }
  for (const c of a.contacts || []) for (const x of c.activities || []) {
    if (x.auto || !/^(Email sent|LinkedIn message|Call|Meeting|Reply received)$/.test(x.type)) continue;
    if (out.some((o) => o.type === x.type && Math.abs(o.at - x.at) < 5000)) continue;
    out.push({ type: x.type, outcome: x.type === "Meeting" ? "meeting" : x.type === "Reply received" ? "replied" : "sent", at: x.at, variant: a.variant, contactKey: c.key, source: "contact" });
  }
  if (a.replied && !out.some((o) => ["replied", "positive reply", "meeting"].includes(o.outcome))) out.push({ type: "Reply received", outcome: "replied", at: a.repliedAt || a.updated || a.created, variant: a.variant, contactKey: "primary", source: "flag" });
  if (a.meeting && !out.some((o) => o.outcome === "meeting")) out.push({ type: "Meeting", outcome: "meeting", at: a.meetingAt || a.updated || a.created, variant: a.variant, contactKey: "primary", source: "flag" });
  return out;
}
const leadSourceOf = (a) => a.leadSource || (a.discovery && a.discovery.provider) || (a.light ? "import" : a.webhook ? "webhook" : "manual");
function metricRows(list) {
  return list.map((a) => { const s = scoresOf(a); return { id: a.id, stage: a.stage, rec: s.recommendation.key, fit: s.fit, intent: s.intent, coverage: s.coverage, leadSource: leadSourceOf(a), campaign: a.campaign || "", owner: a.owner || "", variant: a.variant, created: a.created, playbookId: pbOf(a).id, stageHistory: a.stageHistory || [{ to: a.stage, at: a.updated || a.created }], contacts: a.contacts || [], activities: actsOf(a) }; });
}
/** Real accounts only, or the fictional samples (labeled) when there's nothing real or in demo mode. */
function metricSource() {
  const real = S.accounts.filter((a) => !a.sample && !a.demo);
  if (real.length && !S.demoMode) return { rows: metricRows(real), sample: false };
  return { rows: metricRows(SAMPLES).map((r) => Object.assign(r, { sample: false })), sample: true };
}
function barChart(points, { label = (v) => v, height = 120 } = {}) {
  if (!points.length) return '<p class="muted">No data in this range.</p>';
  const max = Math.max(1, ...points.map((p) => p.v)), w = Math.max(8, Math.floor(640 / points.length) - 4);
  return `<svg viewBox="0 0 ${points.length * (w + 4)} ${height + 20}" width="100%" height="${height + 20}" role="img" aria-label="Bar chart">${points.map((p, i) => { const h = Math.round((p.v / max) * height); return `<g><rect x="${i * (w + 4)}" y="${height - h}" width="${w}" height="${h}" rx="2" fill="var(--acc)"><title>${esc(p.k)}: ${esc(label(p.v))}</title></rect>${points.length <= 16 || i % Math.ceil(points.length / 8) === 0 ? `<text x="${i * (w + 4)}" y="${height + 14}" font-size="10" fill="var(--mute)">${esc(String(p.k).slice(5))}</text>` : ""}</g>`; }).join("")}</svg>`;
}
const dayKey = (t) => new Date(t).toISOString().slice(0, 10);
function weekKey(t) { const d = new Date(t); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); }
function toCsv(rows, cols) { return [cols.map((c) => csvSafe(c[0])).join(",")].concat(rows.map((r) => cols.map((c) => csvSafe(typeof c[1] === "function" ? c[1](r) : r[c[1]])).join(","))).join("\n"); }
function pager(key, total, page, size = 50) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return "";
  return `<div class="row" style="margin-top:10px"><button class="btn sec sm" data-act="page" data-k="${key}" data-v="${page - 1}" ${page <= 1 ? "disabled" : ""}>Previous</button><span class="muted">Page ${page} of ${pages} (${total})</span><button class="btn sec sm" data-act="page" data-k="${key}" data-v="${page + 1}" ${page >= pages ? "disabled" : ""}>Next</button></div>`;
}
S.pages = {};
const pageOf = (k) => S.pages[k] || 1;

/* ---------- Overview ---------- */
function vOverview() {
  const list = all(), today = day0(Date.now());
  const due = list.map((a) => ({ a, n: nextTouch(a) })).filter((x) => x.n && day0(x.n.due) <= today);
  const tasks = list.flatMap((a) => (a.tasks || []).filter((t) => !t.doneAt).map((t) => Object.assign({ a }, t))).filter((t) => t.due && day0(t.due) <= today);
  const prio = list.filter((a) => scoresOf(a).recommendation.key === "prioritize");
  const meet = list.filter((a) => ["Meeting", "Opportunity"].includes(a.stage));
  const recent = list.flatMap((a) => actsOf(a).map((x) => Object.assign({ a }, x))).sort((x, y) => y.at - x.at).slice(0, 8);
  const sv = S.server || {};
  const status = [["Storage", S.store === "server" ? "Workspace (Supabase)" : S.store === "db" ? "Claude account" : S.demoMode ? "Demo, not saved" : "This browser"], ["Research", S.mode === "server" ? "Server (site + news)" : S.mode === "claude" ? "Claude, from your notes" : "Off"], ["HubSpot", sv.hubspot ? "Configured on server" : "Not set up"], ["Apollo", sv.discovery && sv.discovery.apollo ? "Configured" : "Not set up"]];
  const demo = S.demoMode || showSamples();
  const steps = [["accounts", "Browse eight fictional accounts with scores for fit, intent and evidence."], ["acct-s1", "Open Golden Orchid's full account plan: claims with quotes, the scorecard, the sequence and call prep."], ["discover", "Search for leads with the Demo source. Real searches need Apollo or web search on the server."], ["pipeline", "Drag accounts across stages on the board."], ["analytics", "See pipeline and campaign metrics, computed from the samples' logged touches."], ["usage", "See how usage, pricing and the ROI calculator work. Sample rows, nothing billed."], ["evaluation", "Run the synthetic benchmark with hand-written outputs and review it field by field."]];
  return `${S.auth && S.auth.migrate ? migrateBanner() : ""}<div class="top"><div><h1>Overview</h1><p class="lede">${S.demoMode ? "Public demo. Fictional companies, no paid calls, nothing saved." : "What needs you today, and how the pipeline is moving."}</p></div><div class="row"><a class="btn" href="#new">New account</a><a class="btn sec" href="#discover">Discover leads</a></div></div>
  ${demo ? `<div class="panel" style="margin-bottom:22px"><h2 style="margin-top:0">Guided tour ${sampleTag(true)}</h2><ol class="items">${steps.map(([h, t]) => `<li><a href="#${h}">${esc(t)}</a></li>`).join("")}</ol>${S.demoMode ? '<button class="btn sec sm" data-act="endDemo">Leave the demo</button>' : ""}</div>` : ""}
  <div class="kpis">${kpi(list.length, "Accounts")}${kpi(prio.length, "Prioritized")}${kpi(due.length, "Touches due")}${kpi(tasks.length, "Tasks due")}${kpi(meet.length, "Meetings or opportunities")}</div>
  <div class="two"><div class="panel"><h2 style="margin-top:0">Today</h2>${due.length || tasks.length ? `<ul class="items">${due.map(({ a, n }) => `<li><a href="#acct-${a.id}-sequence">${esc(a.company)}</a>: ${esc(CH[n.step.channel])}, step ${n.i + 1}. <span class="${dueText(n.due).late ? "unk" : "muted"}">${esc(dueText(n.due).txt)}</span></li>`).join("")}${tasks.map((t) => `<li><a href="#acct-${t.a.id}">${esc(t.a.company)}</a>: ${esc(t.title)} <span class="muted">${esc(dueText(t.due).txt)}</span></li>`).join("")}</ul>` : '<p class="muted">Nothing due today.</p>'}<a href="#sequences" class="btn sec sm">All sequences and tasks</a></div>
  <div class="panel"><h2 style="margin-top:0">Setup</h2><ul class="items">${status.map(([k, v]) => `<li><b>${k}</b>: ${esc(v)}</li>`).join("")}</ul><a href="#integrations" class="btn sec sm">Integrations</a></div></div>
  <h2>Recent activity</h2>${recent.length ? `<div class="scroll"><table class="stack"><thead><tr><th>When</th><th>Account</th><th>Activity</th><th>Outcome</th></tr></thead><tbody>${recent.map((x) => `<tr><td data-l="When">${esc(new Date(x.at).toLocaleString())}</td><td data-l="Account"><a href="#acct-${x.a.id}">${esc(x.a.company)}</a>${x.a.sample ? " " + sampleTag(true) : ""}</td><td data-l="Activity">${esc(x.type)}</td><td data-l="Outcome">${esc(x.outcome || "")}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">No logged activity yet. Touches you mark done and outreach you log show up here.</p>'}`;
}

/* ---------- Sequences and tasks ---------- */
S.sq = { campaign: "All", owner: "All", due: "All" };
function vSequences() {
  const f = S.sq, list = all(), today = day0(Date.now());
  const camps = [...new Set(list.map((a) => a.campaign).filter(Boolean))], owners = [...new Set(list.map((a) => a.owner).filter(Boolean))];
  const keep = (a) => (f.campaign === "All" || (a.campaign || "") === f.campaign) && (f.owner === "All" || (a.owner || "") === f.owner);
  const dueOk = (t) => f.due === "All" || (f.due === "Overdue" ? day0(t) < today : f.due === "Today" ? day0(t) === today : day0(t) <= today + 7 * D);
  const active = list.filter((a) => a.seqStart && keep(a)).map((a) => ({ a, n: nextTouch(a), steps: (a.brief && a.brief.sequence.length) || 0, done: Object.keys(a.done || {}).length })).filter((x) => x.steps > 0 && (!x.n || dueOk(x.n.due))).sort((x, y) => (x.n ? x.n.due : 9e15) - (y.n ? y.n.due : 9e15));
  const tasks = list.filter(keep).flatMap((a) => (a.tasks || []).map((t) => Object.assign({ a }, t))).filter((t) => !t.doneAt || Date.now() - t.doneAt < 7 * D).filter((t) => t.doneAt || !t.due || dueOk(t.due)).sort((x, y) => (x.doneAt ? 1 : 0) - (y.doneAt ? 1 : 0) || (x.due || 9e15) - (y.due || 9e15));
  const ready = list.filter((a) => keep(a) && a.brief && !a.seqStart && !["Not now", "Meeting", "Opportunity"].includes(a.stage) && scoresOf(a).recommendation.key !== "disqualify").slice(0, 10);
  const sel = (id, v, opts) => `<select id="${id}" style="width:auto">${opts.map((o) => `<option ${v === o ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
  const pg = pageOf("seq"), rows = active.slice((pg - 1) * 50, pg * 50);
  return `${sampleBanner()}<div class="top"><div><h1>Sequences</h1><p class="lede">Every active sequence, the next touch, and your tasks. Mark touches done on the account's Sequence tab.</p></div></div>
  <div class="tools"><label class="muted">Campaign ${sel("sqCamp", f.campaign, ["All"].concat(camps))}</label><label class="muted">Owner ${sel("sqOwner", f.owner, ["All"].concat(owners))}</label><label class="muted">Due ${sel("sqDue", f.due, ["All", "Overdue", "Today", "Next 7 days"])}</label></div>
  <h2>Active sequences (${active.length})</h2>
  ${active.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Account</th><th>Contact</th><th>Campaign</th><th>Variant</th><th>Progress</th><th>Next touch</th></tr></thead><tbody>${rows.map(({ a, n, steps, done }) => `<tr data-open="${a.id}" tabindex="0"><td data-l="Account"><b>${esc(a.company)}</b>${a.sample ? " " + sampleTag(true) : ""}</td><td data-l="Contact">${esc(a.contactName || "")}</td><td data-l="Campaign">${esc(a.campaign || "–")}</td><td data-l="Variant">${esc(a.variant || "")}</td><td data-l="Progress">${done} of ${steps}</td><td data-l="Next touch">${n ? `${esc(CH[n.step.channel])}, <span class="${dueText(n.due).late ? "unk" : ""}">${esc(dueText(n.due).txt)}</span>` : '<span class="muted">Finished</span>'}</td></tr>`).join("")}</tbody></table></div>${pager("seq", active.length, pg)}` : '<div class="empty">No active sequences match. Start one from an account\'s Sequence tab.</div>'}
  <div class="two" style="margin-top:26px"><div class="panel"><h2 style="margin-top:0">Tasks</h2>
    <form id="taskForm" class="g3" autocomplete="off"><div class="f"><label for="tk-a">Account</label><select id="tk-a" required>${list.filter((a) => !a.sample).map((a) => `<option value="${a.id}">${esc(a.company)}</option>`).join("") || '<option value="">Add an account first</option>'}</select></div><div class="f"><label for="tk-t">Task</label><input id="tk-t" required placeholder="Send case study"></div><div class="f"><label for="tk-d">Due</label><input id="tk-d" type="date" required></div><button class="btn sm" type="submit" ${list.some((a) => !a.sample) ? "" : "disabled"}>Add task</button></form>
    ${tasks.length ? `<ul class="items">${tasks.map((t) => `<li><label class="tog" style="border:0;padding:0;min-height:0"><input type="checkbox" data-task="${esc(t.id)}" data-acct="${t.a.id}" ${t.doneAt ? "checked" : ""} ${t.a.sample ? "disabled" : ""}><span style="${t.doneAt ? "text-decoration:line-through" : ""}">${esc(t.title)}</span></label> <a href="#acct-${t.a.id}" class="muted">${esc(t.a.company)}</a> ${t.due ? `<span class="${!t.doneAt && dueText(t.due).late ? "unk" : "muted"}">${esc(dueText(t.due).txt)}</span>` : ""}</li>`).join("")}</ul>` : '<p class="muted">No open tasks.</p>'}</div>
  <div class="panel"><h2 style="margin-top:0">Next actions</h2><p class="hint">Researched, not disqualified, no sequence yet.</p>${ready.length ? `<ul class="items">${ready.map((a) => `<li><a href="#acct-${a.id}-sequence">${esc(a.company)}</a> <span class="muted">${esc(scoresOf(a).recommendation.label)}</span></li>`).join("")}</ul>` : '<p class="muted">Nothing waiting.</p>'}</div></div>`;
}

/* ---------- Analytics ---------- */
S.an = { campaign: "All", owner: "All", playbook: "All", days: "All" };
function vAnalytics() {
  const src = metricSource(), f = S.an;
  const since = f.days === "All" ? 0 : Date.now() - Number(f.days) * D;
  let rows = src.rows.filter((r) => (f.campaign === "All" || r.campaign === f.campaign) && (f.owner === "All" || r.owner === f.owner) && (f.playbook === "All" || r.playbookId === f.playbook));
  rows = rows.map((r) => Object.assign({}, r, { activities: r.activities.filter((a) => a.at >= since) }));
  const m = pipelineMetrics(rows), ab = abTest(rows);
  const opt = (id, v, list) => `<select id="${id}" style="width:auto">${list.map(([k, l]) => `<option value="${esc(k)}" ${v === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
  const camps = [...new Set(src.rows.map((r) => r.campaign).filter(Boolean))], owners = [...new Set(src.rows.map((r) => r.owner).filter(Boolean))];
  const frac = (n, d) => (d ? `${n} of ${d}` : "nothing to divide by");
  const grp = (title, g) => `<div class="panel"><h2 style="margin-top:0">${title}</h2>${g.length ? `<div class="scroll"><table><thead><tr><th>${title.split(" ").pop()}</th><th>Accounts</th><th>Qualified</th><th>Contacted</th><th>Replied</th><th>Meetings</th><th>Reply rate</th></tr></thead><tbody>${g.map((x) => `<tr><td>${esc(x.key)}</td><td>${x.accounts}</td><td>${x.qualified}</td><td>${x.contacted}</td><td>${x.replied}</td><td>${x.meetings}</td><td>${pctTxt(x.replyRate)} <small class="muted">(n=${x.contacted})</small></td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">No data.</p>'}</div>`;
  const maxIcp = Math.max(1, ...m.icp.map((x) => x.count));
  return `<div class="top"><div><h1>Analytics ${sampleTag(src.sample)}</h1><p class="lede">${src.sample ? "Computed from the eight fictional sample accounts so you can see the screens. These are not results. Your own numbers appear once you add accounts." : `Computed from ${rows.length} of your accounts and their logged touches, replies and meetings. Sample and demo records are excluded.`}</p></div><button class="btn sec" data-act="anCsv">Export CSV</button></div>
  <div class="tools">${opt("anDays", f.days, [["All", "All time"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"]])}${opt("anCamp", f.campaign, [["All", "All campaigns"]].concat(camps.map((c) => [c, c])))}${opt("anOwner", f.owner, [["All", "All owners"]].concat(owners.map((c) => [c, c])))}${S.playbooks.length > 1 ? opt("anPb", f.playbook, [["All", "All playbooks"]].concat(S.playbooks.map((p) => [p.id, p.name]))) : ""}</div>
  <div class="kpis">${kpi(m.totalAccounts, "Accounts")}${kpi(m.qualified, "Qualified", "next step: prioritize")}${kpi(m.contacts, "Contacts saved")}${kpi(m.activeContacts, "Active contacts", "touched in 30 days")}${kpi(m.outreachVolume, "Touches sent")}</div>
  <div class="kpis">${kpi(pctTxt(m.replyRate), "Reply rate", frac(m.counts.replied, m.accountsContacted) + " accounts")}${kpi(pctTxt(m.positiveReplyRate), "Positive reply rate", frac(m.counts.positive, m.accountsContacted))}${kpi(pctTxt(m.meetingRate), "Meeting rate", frac(m.counts.meetingsContacted, m.accountsContacted))}${kpi(pctTxt(m.opportunityConversion), "Meeting to opportunity", frac(m.counts.opportunities, m.counts.meetings))}</div>
  <div class="two"><div class="panel"><h2 style="margin-top:0">Stage conversion</h2><div class="scroll"><table><thead><tr><th>From</th><th>To</th><th>Reached</th><th>Advanced</th><th>Rate</th></tr></thead><tbody>${m.stageConversion.map((s) => `<tr><td>${esc(s.from)}</td><td>${esc(s.to)}</td><td>${s.reached}</td><td>${s.advanced}</td><td>${pctTxt(s.rate)}</td></tr>`).join("")}</tbody></table></div></div>
  <div class="panel"><h2 style="margin-top:0">Time in stage</h2><div class="scroll"><table><thead><tr><th>Stage</th><th>Accounts measured</th><th>Average days</th></tr></thead><tbody>${m.timeInStage.map((s) => `<tr><td>${esc(s.stage)}</td><td>${s.accounts}</td><td>${s.avgDays ?? "n/a"}</td></tr>`).join("")}</tbody></table></div><p class="hint">From recorded stage changes. Accounts start counting when their stage is first saved.</p></div></div>
  <div class="two">${grp("By lead source", m.leadSources)}${grp("By campaign", m.campaigns)}</div>
  <div class="two">${grp("By owner", m.owners)}<div class="panel"><h2 style="margin-top:0">ICP fit distribution</h2>${m.icp.map((x) => `<div class="hbar"><span>${esc(x.label)}</span><span class="tr"><i style="width:${(x.count / maxIcp) * 100}%"></i></span><span class="v">${x.count}</span></div>`).join("")}</div></div>
  <div class="panel"><h2 style="margin-top:0">A/B test: first-line variant</h2><div class="scroll"><table><thead><tr><th>Variant</th><th>Touches</th><th>People contacted</th><th>Replied</th><th>Positive</th><th>Meetings</th><th>Reply rate</th></tr></thead><tbody>${ab.arms.map((x) => `<tr><td>${esc(x.variant)}</td><td>${x.sends}</td><td>${x.contacts}</td><td>${x.replies}</td><td>${x.positive}</td><td>${x.meetings}</td><td>${pctTxt(x.replyRate)}</td></tr>`).join("") || '<tr><td colspan="7" class="muted">No variant assignments with logged touches.</td></tr>'}</tbody></table></div><p class="hint">${esc(ab.verdict)} Variants are assigned when an account is added and stored with each logged touch.</p></div>`;
}

/* ---------- AI usage and ROI ---------- */
S.us = { loaded: false, loading: false, error: null, logs: [], prices: [], persistent: false, days: "30", status: "All", roi: {}, sample: false };
function sampleUsage() {
  // Fictional rows for the demo. Not measurements. Fixed seed so the page looks the same each time.
  let x = 7; const rnd = () => ((x = (x * 9301 + 49297) % 233280) / 233280);
  const out = [], ops = ["research", "news_search", "batch", "outreach", "discovery"];
  for (let i = 0; i < 60; i++) { const op = ops[i % 5], ok = rnd() > 0.08; out.push({ id: "sample" + i, provider: op === "discovery" && i % 2 ? "apollo" : "anthropic", model: op === "discovery" && i % 2 ? null : "sample-model", operation: op, research_type: op === "research" || op === "news_search" ? "account" : op, company_client_id: op === "research" ? "s" + (1 + (i % 8)) : null, playbook_client_id: "pb_seatwise", input_tokens: op === "discovery" && i % 2 ? null : Math.round(2000 + rnd() * 9000), output_tokens: op === "discovery" && i % 2 ? null : Math.round(400 + rnd() * 2500), cache_read_tokens: 0, cache_write_tokens: 0, web_searches: op === "news_search" ? 3 : 0, apollo_credits_est: op === "discovery" && i % 2 ? 1 : null, latency_ms: Math.round(4000 + rnd() * 40000), status: ok ? "ok" : "error", retries: ok ? 0 : 1, error_category: ok ? null : "rate_limited", created_at: new Date(Date.now() - (i % 28) * D - rnd() * D).toISOString() }); }
  return out;
}
async function loadUsage() {
  const u = S.us;
  if (S.demoMode || !live()) { u.logs = sampleUsage(); u.prices = []; u.sample = true; u.loaded = true; render(); return; }
  u.loading = true; u.error = null; render();
  try {
    const from = u.days === "All" ? "" : new Date(Date.now() - Number(u.days) * D).toISOString();
    const [l, p] = await Promise.all([pb("GET", `api/usage?entity=logs${from ? "&from=" + encodeURIComponent(from) : ""}`), pb("GET", "api/usage?entity=prices")]);
    u.logs = l.records; u.prices = p.records; u.persistent = l.persistent; u.sample = false; u.loaded = true;
  } catch (e) { u.error = errText(e); }
  u.loading = false; render();
}
function vUsage() {
  const u = S.us;
  if (!S.healthDone) return loadingBox("Connecting…");
  if (!u.loaded && !u.loading && !u.error) { setTimeout(loadUsage, 0); return loadingBox("Loading usage…"); }
  if (u.loading) return loadingBox("Loading usage…");
  const since = u.days === "All" ? 0 : Date.now() - Number(u.days) * D;
  const logs = u.logs.filter((r) => Date.parse(r.created_at) >= since && (u.status === "All" || r.status === u.status));
  const s = summarizeUsage(logs, u.prices);
  const byDay = new Map(); for (const r of logs) byDay.set(dayKey(r.created_at), (byDay.get(dayKey(r.created_at)) || 0) + 1);
  const days = [...byDay.entries()].sort().map(([k, v]) => ({ k, v }));
  const weeks = groupBy(logs, (r) => weekKey(r.created_at), u.prices).sort((a, b) => b.key.localeCompare(a.key));
  const table = (title, g) => `<div class="panel"><h2 style="margin-top:0">${title}</h2><div class="scroll"><table><thead><tr><th></th><th>Requests</th><th>Success</th><th>Tokens in / out</th><th>Avg latency</th><th>Est. cost</th></tr></thead><tbody>${g.map((x) => `<tr><td>${esc(x.key)}</td><td>${x.requests}</td><td>${pctTxt(x.successRate)}</td><td>${numTxt(x.inputTokens)} / ${numTxt(x.outputTokens)}</td><td>${x.avgLatencyMs == null ? "n/a" : (x.avgLatencyMs / 1000).toFixed(1) + " s"}</td><td>${usd(x.estimatedCost)}${x.unpricedRequests ? ` <small class="muted">(${x.unpricedRequests} unpriced)</small>` : ""}</td></tr>`).join("") || '<tr><td colspan="6" class="muted">No data.</td></tr>'}</tbody></table></div></div>`;
  const fails = {}; for (const r of logs) if (r.status === "error") fails[r.error_category || "other"] = (fails[r.error_category || "other"] || 0) + 1;
  const pg = pageOf("usage"), page = logs.slice((pg - 1) * 50, pg * 50);
  const evals = evalRecords().filter((r) => !r.isSynthetic), evs = evals.length ? summarizeEval(evals) : null;
  const R = u.roi, measuredAi = s.avgLatencyMs != null && !u.sample ? Math.round((s.avgLatencyMs / 60000) * 10) / 10 : null;
  const roiIn = { accounts: R.accounts ?? "", manualMinutes: R.manualMinutes ?? (evs && evs.avgManualSeconds != null ? Math.round(evs.avgManualSeconds / 6) / 10 : ""), aiMinutes: R.aiMinutes ?? (measuredAi ?? ""), reviewMinutes: R.reviewMinutes ?? (evs && evs.avgReviewSeconds != null ? Math.round(evs.avgReviewSeconds / 6) / 10 : ""), hourlyCost: R.hourlyCost ?? "", apiCost: R.apiCost ?? (s.estimatedCost != null && !u.sample ? s.estimatedCost : ""), subscriptionCost: R.subscriptionCost ?? "" };
  const ready = ["accounts", "manualMinutes", "aiMinutes", "hourlyCost"].every((k) => roiIn[k] !== "");
  const out = ready ? roi(roiIn) : null;
  const origin = (k) => (R[k] != null ? "your input" : { manualMinutes: evs && evs.avgManualSeconds != null ? "measured in Evaluation" : "", aiMinutes: measuredAi != null ? "measured: avg request latency" : "", reviewMinutes: evs && evs.avgReviewSeconds != null ? "measured in Evaluation" : "", apiCost: s.estimatedCost != null && !u.sample ? "estimated from usage × your prices" : "" }[k] || "assumption, enter a value");
  const roiField = (k, label, unit) => `<div class="f"><label for="roi-${k}">${label} <small class="muted">(${unit})</small></label><input id="roi-${k}" data-roi="${k}" type="number" min="0" step="any" value="${esc(roiIn[k])}"><p class="hint">${esc(origin(k))}</p></div>`;
  return `<div class="top"><div><h1>AI usage & ROI ${sampleTag(u.sample)}</h1><p class="lede">${u.sample ? "Fictional usage rows so you can see the dashboard. Nothing here was measured or billed." : `Every model and data-provider call the server made${u.persistent ? " in this workspace" : " since the server started (single-user mode keeps usage in memory only)"}. Costs are estimates from the prices you enter below, not your bill.`}</p></div><div class="row"><button class="btn sec" data-act="usCsv">Export CSV</button><button class="btn sec" data-act="usReload">Refresh</button></div></div>
  ${u.error ? errBox(u.error) : ""}
  <div class="tools"><select id="usDays" style="width:auto">${[["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"], ["All", "All time"]].map(([k, l]) => `<option value="${k}" ${u.days === k ? "selected" : ""}>${l}</option>`).join("")}</select><select id="usStatus" style="width:auto">${["All", "ok", "error"].map((k) => `<option ${u.status === k ? "selected" : ""}>${k}</option>`).join("")}</select></div>
  <div class="kpis">${kpi(usd(s.estimatedCost, 2), "Estimated AI cost", s.unpricedRequests ? `${s.unpricedRequests} requests unpriced` : "estimate")}${kpi(usd(s.costPerAccount, 3), "Avg per researched account")}${kpi(numTxt(s.inputTokens + s.outputTokens), "Tokens", `${numTxt(s.inputTokens)} in, ${numTxt(s.outputTokens)} out, ${numTxt(s.cacheTokens)} cache`)}${kpi(s.avgLatencyMs == null ? "n/a" : (s.avgLatencyMs / 1000).toFixed(1) + " s", "Avg latency")}${kpi(pctTxt(s.successRate), "Success rate", `${s.failed} failed of ${s.requests}`)}${kpi(numTxt(s.apolloCreditsEst), "Apollo credits", "estimate, check Apollo billing")}</div>
  <div class="two"><div class="panel"><h2 style="margin-top:0">Requests per day</h2>${barChart(days)}</div><div class="panel"><h2 style="margin-top:0">Failures</h2>${Object.keys(fails).length ? `<ul class="items">${Object.entries(fails).map(([k, v]) => `<li><b>${esc(k)}</b>: ${v}</li>`).join("")}</ul>` : '<p class="muted">No failed requests in this range.</p>'}<p class="hint">Web searches: ${numTxt(s.webSearches)}. Research success rate: ${pctTxt(s.researchSuccessRate)}.</p></div></div>
  <div class="two">${table("By provider and model", groupBy(logs, (r) => r.provider + (r.model ? " · " + r.model : ""), u.prices))}${table("By research type", groupBy(logs, (r) => r.research_type || r.operation, u.prices))}</div>
  <div class="two">${table("By playbook", groupBy(logs, (r) => (S.playbooks.find((p) => p.id === r.playbook_client_id) || {}).name || r.playbook_client_id || "None", u.prices))}${table("By week", weeks)}</div>
  <div class="panel" style="margin-bottom:26px"><h2 style="margin-top:0">Pricing table</h2><p class="hint" style="margin-top:0">No prices are built in. Enter what your provider charges, with the page you checked and the date it took effect. Older rows stay so past usage is priced at the rate in force then.</p>
    ${u.prices.length ? `<div class="scroll"><table><thead><tr><th>Provider</th><th>Model</th><th>Input /1M</th><th>Output /1M</th><th>Cache read /1M</th><th>Cache write /1M</th><th>Search /1k</th><th>From</th><th>Source</th><th></th></tr></thead><tbody>${u.prices.map((p) => `<tr><td>${esc(p.provider)}</td><td>${esc(p.model)}</td><td>${p.input ?? "–"}</td><td>${p.output ?? "–"}</td><td>${p.cacheRead ?? "–"}</td><td>${p.cacheWrite ?? "–"}</td><td>${p.webSearch ?? "–"}</td><td>${esc(String(p.effectiveFrom).slice(0, 10))}</td><td><a href="${esc(p.sourceUrl)}" target="_blank" rel="noopener noreferrer">link</a></td><td><button class="btn sec sm" data-act="priceDel" data-id="${esc(p.id)}" ${u.sample ? "disabled" : ""}>Remove</button></td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">No prices yet, so costs show as unpriced.</p>'}
    ${u.sample ? '<p class="hint">Sign in on a deployed copy to save prices.</p>' : `<form id="priceForm" autocomplete="off"><div class="g3"><div class="f"><label for="pr-provider">Provider</label><input id="pr-provider" value="anthropic" required></div><div class="f"><label for="pr-model">Model ID</label><input id="pr-model" required list="pr-models"><datalist id="pr-models">${[...new Set(u.logs.map((r) => r.model).filter(Boolean))].map((m) => `<option value="${esc(m)}">`).join("")}</datalist></div><div class="f"><label for="pr-from">Effective from</label><input id="pr-from" type="date" required></div></div>
      <div class="g3"><div class="f"><label for="pr-in">Input $ per 1M tokens</label><input id="pr-in" type="number" step="any" min="0"></div><div class="f"><label for="pr-out">Output $ per 1M tokens</label><input id="pr-out" type="number" step="any" min="0"></div><div class="f"><label for="pr-ws">Web search $ per 1k</label><input id="pr-ws" type="number" step="any" min="0"></div></div>
      <div class="g3"><div class="f"><label for="pr-cr">Cache read $ per 1M</label><input id="pr-cr" type="number" step="any" min="0"></div><div class="f"><label for="pr-cw">Cache write $ per 1M</label><input id="pr-cw" type="number" step="any" min="0"></div><div class="f"><label for="pr-src">Source URL</label><input id="pr-src" type="url" required placeholder="https://"></div></div><button class="btn sm" type="submit">Save price</button></form>`}</div>
  <div class="panel" style="margin-bottom:26px"><h2 style="margin-top:0">ROI calculator</h2><p class="hint" style="margin-top:0">Each input says where it came from. Nothing is filled in with a made-up number; blank inputs are yours to enter.</p>
    <div class="g3">${roiField("accounts", "Accounts researched", "per month")}${roiField("manualMinutes", "Manual research time", "min per account")}${roiField("aiMinutes", "AI research time", "min per account")}</div>
    <div class="g3">${roiField("reviewMinutes", "Human review time", "min per account")}${roiField("hourlyCost", "Loaded hourly cost", "$")}${roiField("apiCost", "API cost", "$ per month")}</div>
    <div class="g3">${roiField("subscriptionCost", "Subscriptions", "$ per month")}</div>
    ${out ? `<div class="kpis">${kpi(out.hoursSaved, "Hours saved", `${out.manualHours} manual vs ${out.aiHours} with AI + review`)}${kpi("$" + out.laborSaved, "Labor value")}${kpi("$" + out.toolCost, "Tool cost")}${kpi("$" + out.net, "Net")}${kpi(out.roiPct == null ? "n/a" : out.roiPct + "%", "ROI")}</div><p class="hint">A projection from the inputs above, not a measured saving.</p>` : '<p class="muted">Enter accounts, manual time, AI time and hourly cost to see a projection.</p>'}</div>
  <h2>Request log</h2>${page.length ? `<div class="scroll"><table class="stack"><thead><tr><th>When</th><th>Provider</th><th>Model</th><th>Operation</th><th>Tokens in/out</th><th>Search</th><th>Latency</th><th>Status</th><th>Est. cost</th></tr></thead><tbody>${page.map((r) => `<tr><td data-l="When">${esc(new Date(r.created_at).toLocaleString())}</td><td data-l="Provider">${esc(r.provider)}</td><td data-l="Model">${esc(r.model || "–")}</td><td data-l="Operation">${esc(r.operation)}</td><td data-l="Tokens">${numTxt(r.input_tokens)} / ${numTxt(r.output_tokens)}</td><td data-l="Search">${r.web_searches || 0}</td><td data-l="Latency">${r.latency_ms == null ? "–" : (r.latency_ms / 1000).toFixed(1) + " s"}</td><td data-l="Status">${r.status === "ok" ? "ok" : `<span class="unk">${esc(r.error_category || "error")}</span>`}${r.retries ? ` <small class="muted">${r.retries} retr${r.retries === 1 ? "y" : "ies"}</small>` : ""}</td><td data-l="Cost">${usd(costOf(r, u.prices))}</td></tr>`).join("")}</tbody></table></div>${pager("usage", logs.length, pg)}` : '<div class="empty">No requests in this range yet. Research an account and it shows up here.</div>'}`;
}
function usageCsv() {
  const u = S.us;
  return toCsv(u.logs, [["created_at", "created_at"], ["provider", "provider"], ["model", "model"], ["operation", "operation"], ["research_type", "research_type"], ["account", "company_client_id"], ["playbook", "playbook_client_id"], ["input_tokens", "input_tokens"], ["output_tokens", "output_tokens"], ["cache_read_tokens", "cache_read_tokens"], ["cache_write_tokens", "cache_write_tokens"], ["web_searches", "web_searches"], ["apollo_credits_est", "apollo_credits_est"], ["latency_ms", "latency_ms"], ["status", "status"], ["retries", "retries"], ["error_category", "error_category"], ["estimated_cost_usd", (r) => costOf(r, u.prices)], ["sample_data", () => (u.sample ? "yes" : "no")]]);
}

/* ---------- Evaluation ---------- */
const SYNTH = /*__SYNTH_JSON__*/null;
S.ev = { datasets: SYNTH ? [SYNTH] : [], ds: SYNTH ? SYNTH.name : "", runs: {}, review: {}, saved: local.get("pb2.evals", []), loaded: false, open: null, busy: false, integ: null };
const evalRecords = () => (live() && S.ev.loaded ? S.ev.server || [] : S.ev.saved);
const curDs = () => S.ev.datasets.find((d) => d.name === S.ev.ds) || null;
async function loadEvals() {
  if (!live() || S.ev.loaded || S.ev.loading) return;
  S.ev.loading = true;
  try { const j = await pb("GET", "api/usage?entity=evaluations"); S.ev.server = j.records; S.ev.persistent = j.persistent; S.ev.loaded = true; } catch (e) { S.ev.error = errText(e); }
  S.ev.loading = false; render();
}
function runFor(t) {
  const ev = S.ev, ds = curDs();
  return ev.runs[ds.name + "|" + t.id] || null;
}
function evTask(t) {
  const ev = S.ev, ds = curDs(), run = runFor(t), key = ds.name + "|" + t.id, rv = ev.review[key] || {};
  const got = run && run.brief ? extract(run.brief, t.website) : null;
  const auto = got ? autoVerdicts(t.reference, got) : {};
  const val = (f) => !got ? "" : f === "identity" ? `${got.name} (${got.domain})` : f === "industry" ? got.industry : f === "location" ? got.location : f === "employees" ? (got.employees.join(", ") || "") : got.funding;
  const exp = (f) => { const r = t.reference; return f === "identity" ? `${r.name} (${r.domain})` : f === "employees" ? (r.employees ? `${r.employees.min}–${r.employees.max}` : "") : f === "funding" ? ((r.funding && r.funding.stage) || "none") : r[f] || ""; };
  const reviewed = evalRecords().some((r) => r.dataset === ds.name && r.taskId === t.id && r.field !== "_run");
  return `<div class="panel" style="margin-bottom:12px"><div class="top" style="margin:0"><div><b>${esc(t.company)}</b> <span class="muted">${esc(t.website)}</span> ${reviewed ? '<span class="chip notes">Reviewed</span>' : ""}</div>
    <div class="row">${run ? `<span class="muted">${run.failure ? `Failed: ${esc(run.failure)}` : `${Math.round(run.seconds)} s`} · ${esc(run.method)}</span>` : '<span class="muted">Not run</span>'}
    ${ds.synthetic && ds.simulatedOutputs && ds.simulatedOutputs[t.id] ? `<button class="btn sec sm" data-act="evSim" data-t="${esc(t.id)}">Load simulated output</button>` : ""}
    ${!ds.synthetic ? `<button class="btn sec sm" data-act="evAi" data-t="${esc(t.id)}" ${live() && !ev.busy ? "" : "disabled"} title="${live() ? "" : "Needs the deployed server"}">Research with AI</button>` : ""}
    ${all().some((a) => !a.sample && a.brief && normalizeDomain(a.website) === normalizeDomain(t.website)) ? `<button class="btn sec sm" data-act="evAcct" data-t="${esc(t.id)}">Use my account's research</button>` : ""}
    ${run && !run.failure ? `<button class="btn sm" data-act="evOpen" data-t="${esc(t.id)}">${ev.open === key ? "Hide review" : "Review"}</button>` : ""}</div></div>
    ${ev.open === key && run && !run.failure ? `<div class="scroll" style="margin-top:12px"><table><thead><tr><th>Field</th><th>Reference (verified)</th><th>AI output</th><th>Suggested</th><th>Your verdict</th></tr></thead><tbody>${EVAL_FIELDS.map((f) => `<tr><td>${f}</td><td>${esc(exp(f))}</td><td>${esc(val(f)) || '<span class="muted">none</span>'}</td><td class="muted">${auto[f] || ""}</td><td><select data-verdict="${esc(t.id)}" data-f="${f}" aria-label="Verdict for ${f}" style="width:auto">${VERDICTS.map((v) => `<option ${(rv[f] || auto[f]) === v ? "selected" : ""}>${v}</option>`).join("")}</select></td></tr>`).join("")}</tbody></table></div>
    <div class="g3" style="margin-top:10px"><div class="f"><label for="ev-man-${esc(t.id)}">Manual research time (min)</label><input id="ev-man-${esc(t.id)}" type="number" min="0" step="any" value="${esc(rv.manualMinutes ?? t.manualMinutes ?? "")}" data-evman="${esc(t.id)}"><p class="hint">${t.manualMinutes != null && rv.manualMinutes == null ? (ds.synthetic ? "From the synthetic dataset, not measured." : "From the dataset.") : "Time it took to research this by hand."}</p></div>
    <div class="f"><label>Review time</label><p style="margin:8px 0">${Math.round((Date.now() - (rv.startedAt || Date.now())) / 1000)} s so far</p><p class="hint">Measured from opening this review to saving it.</p></div>
    <div class="f"><label>&nbsp;</label><button class="btn" data-act="evSave" data-t="${esc(t.id)}">Save review</button></div></div>` : ""}</div>`;
}
function vEvaluation() {
  const ev = S.ev, ds = curDs();
  if (!S.healthDone) return loadingBox("Connecting…");
  if (live() && !ev.loaded && !ev.loading && !ev.error) setTimeout(loadEvals, 0);
  const recs = evalRecords().filter((r) => ds && r.dataset === ds.name);
  const sm = recs.length ? summarizeEval(recs) : null;
  const pctOr = (x) => pctTxt(x), secs = (x) => (x == null ? "n/a" : Math.round(x) + " s");
  const integ = ev.integ;
  return `<div class="top"><div><h1>Evaluation</h1><p class="lede">Check research output against verified reference data, field by field, and compare AI time with manual time. Results are stored ${live() ? (ev.persistent ? "in your workspace" : "on the server until it restarts") : "in this browser"}.</p></div>
  <div class="row"><button class="btn sec" data-act="evCsv" ${recs.length ? "" : "disabled"}>Export CSV</button><button class="btn sec" data-act="evReport" ${recs.length ? "" : "disabled"}>Download report</button></div></div>
  ${ev.error ? errBox(ev.error) : ""}
  <div class="tools"><label class="muted">Dataset <select id="evDs" style="width:auto">${ev.datasets.map((d) => `<option value="${esc(d.name)}" ${d.name === ev.ds ? "selected" : ""}>${esc(d.name)}${d.synthetic ? " (synthetic)" : ""}</option>`).join("")}</select></label>
    <label class="btn sec sm" for="evFile" style="cursor:pointer">Load dataset JSON</label><input type="file" id="evFile" accept=".json,application/json" hidden>
    <button class="btn sec sm" data-act="evClear" ${recs.length ? "" : "disabled"}>Clear saved reviews for this dataset</button></div>
  ${ds && ds.synthetic ? `<div class="warn"><b>Synthetic dataset.</b> Fictional companies on .example domains with hand-written outputs. Use it to try the workflow. Never quote these numbers as real-world performance.</div>` : ""}
  ${ds ? `<p class="hint">${esc(ds.description || "")} Format: see EVALUATION.md.</p>` : '<div class="empty">Load a dataset JSON to start. The format is in EVALUATION.md.</div>'}
  ${sm ? `<h2>Results ${sm.synthetic ? '<span class="chip news">Synthetic</span>' : ""}</h2>
  <div class="kpis">${kpi(sm.sampleSize, "Tasks", sm.sampleSize < 30 ? "small sample" : "")}${kpi(pctOr(sm.accuracy), "Field accuracy", "excl. unknown")}${kpi(pctOr(sm.unsupportedRate), "Unsupported answers")}${kpi(pctOr(sm.citationAccuracy), "Citation accuracy", "quotes found in source")}${kpi(pctOr(sm.successRate), "Run success")}</div>
  <div class="kpis">${kpi(secs(sm.avgResearchSeconds), "AI research time")}${kpi(secs(sm.avgReviewSeconds), "Human review time")}${kpi(secs(sm.avgManualSeconds), "Manual research time")}${kpi(secs(sm.measuredTimeSavedSeconds), "Time saved per account")}${kpi(sm.costPerAccount == null ? "unpriced" : "$" + sm.costPerAccount.toFixed(4), "Cost per account")}</div>
  <div class="two"><div class="panel"><h2 style="margin-top:0">By field</h2><table><thead><tr><th>Field</th><th>Reviewed</th><th>Accuracy</th><th>Unknown</th></tr></thead><tbody>${sm.perField.map((f) => `<tr><td>${f.field}</td><td>${f.n}</td><td>${pctOr(f.accuracy)}</td><td>${f.unknown}</td></tr>`).join("")}</tbody></table></div>
  <div class="panel"><h2 style="margin-top:0">Consistency and failures</h2><p>ICP fit spread across repeated runs: ${sm.fitSpread ? `${sm.fitSpread.avgSpread.toFixed(1)} points over ${sm.fitSpread.tasksWithRepeats} tasks` : "run a task more than once to measure"}.</p><p>Unsupported claim rate: ${pctOr(sm.claimUnsupportedRate)}. Evidence coverage: ${sm.evidenceCoverage == null ? "n/a" : Math.round(sm.evidenceCoverage)}.</p>${Object.keys(sm.failures).length ? `<ul class="items">${Object.entries(sm.failures).map(([k, v]) => `<li>${esc(k)}: ${v}</li>`).join("")}</ul>` : '<p class="muted">No failed runs.</p>'}</div></div>` : ds ? '<p class="muted">No saved reviews for this dataset yet. Run a task, review it, and save.</p>' : ""}
  ${ds ? `<h2>Tasks (${ds.tasks.length})</h2>${ds.tasks.map(evTask).join("")}` : ""}
  <div class="panel" style="margin-top:20px"><h2 style="margin-top:0">Integration outcomes</h2>${!live() ? '<p class="muted">Needs the deployed server.</p>' : integ ? `<p>HubSpot sync runs: ${integ.runs.length} (${integ.runs.filter((r) => r.status === "succeeded").length} succeeded, ${integ.runs.filter((r) => r.status === "partial").length} partial, ${integ.runs.filter((r) => r.status === "failed").length} failed, ${integ.runs.filter((r) => r.mode === "dry_run").length} previews).</p><p>Webhook deliveries: ${integ.logs.filter((l) => l.direction === "out").length} sent, ${integ.logs.filter((l) => l.status === "delivered").length} delivered, ${integ.logs.filter((l) => l.status === "failed").length} failed; ${integ.logs.filter((l) => l.direction === "in").length} inbound.</p>` : '<button class="btn sec sm" data-act="evInteg">Load HubSpot and webhook outcomes</button>'}</div>`;
}
function evalCsv() {
  const ds = curDs();
  return toCsv(evalRecords().filter((r) => r.dataset === ds.name), [["dataset", "dataset"], ["synthetic", (r) => (r.isSynthetic ? "yes" : "no")], ["task", "taskId"], ["method", "method"], ["field", "field"], ["expected", "expected"], ["actual", "actual"], ["verdict", "verdict"], ["research_seconds", "researchSeconds"], ["review_seconds", "reviewSeconds"], ["manual_seconds", "manualSeconds"], ["cost_usd", "costUsd"], ["citation_accuracy", "citationAccuracy"], ["failure", "failure"], ["at", "at"]]);
}
async function evRun(t, method) {
  const ev = S.ev, ds = curDs(), key = ds.name + "|" + t.id;
  if (method === "simulated") { const o = ds.simulatedOutputs[t.id]; ev.runs[key] = o.failure ? { method: "simulated", failure: o.failure, seconds: o.researchSeconds } : { method: "simulated", brief: o, seconds: o.researchSeconds, costUsd: o.costUsd, fit: o.fit, coverage: o.coverage }; }
  else if (method === "account") { const a = all().find((x) => !x.sample && x.brief && normalizeDomain(x.website) === normalizeDomain(t.website)); ev.runs[key] = { method: "existing account", brief: a.brief, seconds: null, fit: scoresOf(a).fit, coverage: scoresOf(a).coverage }; }
  else {
    ev.busy = true; render();
    const t0 = Date.now();
    try { const j = await callServer("api/research", { input: { company: t.company, website: t.website }, profile: PB() }); ev.runs[key] = { method: "ai", brief: j.brief, seconds: (Date.now() - t0) / 1000, fit: j.scores.fit, coverage: j.scores.coverage }; }
    catch (e) { ev.runs[key] = { method: "ai", failure: e.code || "error", seconds: (Date.now() - t0) / 1000 }; toast(errText(e)); }
    ev.busy = false;
  }
  const run = ev.runs[key];
  if (run.failure) await evStore([{ dataset: ds.name, isSynthetic: Boolean(ds.synthetic), taskId: t.id, method: "ai", field: "_run", failure: run.failure, researchSeconds: run.seconds }]);
  render();
}
async function evStore(records) {
  if (live()) { await pb("POST", "api/usage", { action: "eval_save", records }); S.ev.loaded = false; S.ev.server = null; await loadEvals(); }
  else { const at = new Date().toISOString(); S.ev.saved = records.map((r) => Object.assign({ id: uid(), at }, r)).concat(S.ev.saved).slice(0, 5000); local.set("pb2.evals", S.ev.saved); }
}
async function evSave(t) {
  const ev = S.ev, ds = curDs(), key = ds.name + "|" + t.id, run = runFor(t), rv = ev.review[key] || {};
  const got = extract(run.brief, t.website), auto = autoVerdicts(t.reference, got), cs = citationStats(run.brief);
  const reviewSeconds = rv.startedAt ? (Date.now() - rv.startedAt) / 1000 : null;
  const manual = rv.manualMinutes ?? t.manualMinutes;
  const base = { dataset: ds.name, isSynthetic: Boolean(ds.synthetic), taskId: t.id, method: "ai" };
  const recs = EVAL_FIELDS.map((f) => Object.assign({ field: f, verdict: rv[f] || auto[f], actual: f === "identity" ? got.domain : f === "employees" ? got.employees.join(",") : got[f === "location" ? "location" : f] || "", expected: JSON.stringify(f === "identity" ? t.reference.domain : t.reference[f] ?? null) }, base));
  recs.push(Object.assign({ field: "_run", researchSeconds: run.seconds, reviewSeconds, manualSeconds: manual != null && manual !== "" ? Number(manual) * 60 : null, costUsd: run.costUsd ?? null, metrics: { citationAccuracy: cs.citationAccuracy, unsupportedRate: cs.unsupportedRate, coverage: run.coverage ?? null, fit: run.fit ?? null } }, base));
  try { await evStore(recs); delete ev.review[key]; ev.open = null; toast("Review saved"); } catch (e) { toast(errText(e)); }
  render();
}

/* ---------- Integrations ---------- */
S.ig = { loaded: false, loading: false, error: null, status: null, hooks: null, logs: [], runs: [], test: null, props: null, plan: null, approval: null, approved: false, result: null, imp: null, newSecret: null, busy: "", model: null, mapping: null, selAll: true };
async function loadIntegrations() {
  const g = S.ig; g.loading = true; g.error = null; render();
  try {
    const [st, hk, lg, hi] = await Promise.all([pb("POST", "api/integrations", { action: "status" }), pb("POST", "api/webhooks", { action: "list" }), pb("POST", "api/webhooks", { action: "logs" }), pb("POST", "api/integrations", { action: "hubspot_history" })]);
    g.status = st; g.hooks = hk; g.logs = lg.logs || []; g.runs = hi.runs || []; g.mapping = JSON.parse(JSON.stringify(st.hubspot.mapping)); g.loaded = true;
  } catch (e) { g.error = errText(e); }
  g.loading = false; render();
}
async function igDo(label, fn) {
  const g = S.ig; g.busy = label; render();
  try { await fn(); } catch (e) { toast(errText(e)); g.lastError = errText(e); }
  g.busy = ""; render();
}
function hsPayload() {
  const accts = S.accounts.filter((a) => !a.sample && !a.demo && a.website);
  const companies = accts.map((a) => { const s = scoresOf(a); return { key: a.id, name: a.company, domain: normalizeDomain(a.website), website: a.website, summary: (a.brief && a.brief.read) || (a.light && a.light.one_liner) || "", icpFit: s.fit, intent: s.intent, coverage: s.coverage, recommendation: s.recommendation.label }; });
  const contacts = accts.flatMap((a) => (a.contacts || []).filter((c) => !c.demo && c.email).map((c) => ({ key: c.key, companyKey: a.id, email: c.email, firstName: c.firstName || String(c.name || "").split(" ")[0], lastName: c.lastName || String(c.name || "").split(" ").slice(1).join(" "), title: c.title, company: a.company, committeeRole: c.roleBasis === "confirmed" ? c.committeeRole : "", providerId: c.id || "" })));
  const off = S.ig.offset || 0, keys = new Set(companies.slice(off, off + 100).map((c) => c.key));
  return { companies: companies.slice(off, off + 100), contacts: contacts.filter((c) => keys.has(c.companyKey)).slice(0, 300), total: companies.length, offset: off };
}
function vIntegrations() {
  if (!S.healthDone) return loadingBox("Connecting…");
  if (!live()) return `<div class="top"><div><h1>Integrations</h1><p class="lede">HubSpot, n8n webhooks and model checks run on the server, where credentials stay.</p></div></div>${serverOnly("Integrations")}
    <div class="pb"><div><h2>What's available</h2></div><div><ul class="items"><li><b>HubSpot</b>: test connection, field mapping, dry-run preview, approved sync, import, history.</li><li><b>n8n and webhooks</b>: signed events (account.created, research.completed, lead.qualified, stage.changed, CRM sync results) and signed inbound requests. Three importable workflows ship in the n8n folder.</li><li><b>Supabase</b>: sign-in, workspaces and persistent storage.</li></ul></div></div>`;
  const g = S.ig;
  if (!g.loaded && !g.loading && !g.error) { setTimeout(loadIntegrations, 0); return loadingBox("Checking integrations…"); }
  if (g.loading) return loadingBox("Checking integrations…");
  if (g.error) return `<div class="top"><div><h1>Integrations</h1></div><button class="btn sec" data-act="igReload">Retry</button></div>${errBox(g.error)}`;
  const st = g.status, hs = st.hubspot, user = signedIn(), admin = !user || ["owner", "admin"].includes(((S.auth.workspaces || []).find((w) => w.id === S.auth.ws) || {}).role);
  const chip = (ok, t) => `<span class="chip ${ok ? "notes" : ""}">${esc(t)}</span>`;
  const m = g.mapping, propOk = (kind, p) => !g.props || !p || g.props[kind === "company" ? "companies" : "contacts"].includes(p);
  const mapRows = (kind) => Object.entries(m[kind]).map(([f, p]) => `<tr><td>${esc(f)}</td><td><input data-map-kind="${kind}" data-map-f="${esc(f)}" value="${esc(p)}" aria-label="HubSpot property for ${esc(f)}" style="max-width:260px"> ${p && g.props ? (propOk(kind, p) ? '<span class="chip notes">exists</span>' : '<span class="chip">missing in HubSpot, will be skipped</span>') : ""}</td></tr>`).join("");
  const plan = g.plan, writes = plan ? plan.items.filter((i) => i.action === "create" || i.action === "update").length : 0;
  const pay = hsPayload();
  return `<div class="top"><div><h1>Integrations</h1><p class="lede">Credentials stay on the server. Nothing is written to your CRM without a preview you approve.</p></div><button class="btn sec" data-act="igReload">Refresh</button></div>
  <div class="kpis">${kpi(chip(st.supabase, st.supabase ? "On" : "Off"), "Supabase sign-in")}${kpi(chip(st.anthropic, st.anthropic ? "Key set" : "No key"), "Anthropic")}${kpi(chip(st.apollo, st.apollo ? "Key set" : "No key"), "Apollo")}${kpi(chip(hs.status === "connected", hs.configured ? hs.status : "Not set up"), "HubSpot")}${kpi(chip((g.hooks.endpoints || []).length > 0, `${(g.hooks.endpoints || []).length} endpoint${(g.hooks.endpoints || []).length === 1 ? "" : "s"}`), "Webhooks / n8n")}</div>
  <div class="pb"><div><h2>Anthropic model</h2><p>Checks that the configured model ID exists for your key. Free; no tokens used.</p></div><div><button class="btn sec" data-act="igModel" ${st.anthropic && !g.busy ? "" : "disabled"}>${g.busy === "model" ? "Checking…" : "Check model"}</button>${g.model ? `<p>${g.model.ok ? `Model <b>${esc(g.model.model)}</b> is available.` : `<span class="unk">Not verified: ${esc(g.model.reason)}${g.model.model ? ` (${esc(g.model.model)})` : ""}.</span>`}</p>` : ""}</div></div>
  <div class="pb"><div><h2>HubSpot connection</h2><p>${hs.source === "workspace" ? "Token stored encrypted for this workspace." : "Token from HUBSPOT_TOKEN on the server."} Scopes: see INTEGRATIONS.md.</p></div><div>
    ${user && admin ? `<form id="hsTokenForm" class="row" autocomplete="off"><input id="hs-token" type="password" placeholder="${hs.configured ? "Replace private app token" : "Private app token (pat-…)"}" style="max-width:340px" autocomplete="off"><button class="btn sec" type="submit">Save token</button></form>` : ""}
    <div class="row" style="margin-top:8px"><button class="btn sec" data-act="hsTest" ${hs.configured && !g.busy ? "" : "disabled"}>${g.busy === "test" ? "Testing…" : "Test connection"}</button>${hs.lastTestedAt ? `<span class="muted">Last tested ${esc(new Date(hs.lastTestedAt).toLocaleString())}</span>` : '<span class="muted">Never tested.</span>'}</div>
    ${g.test ? `<ul class="items">${g.test.checks.map((c) => `<li>${c.ok ? "✓" : "✗"} ${esc(c.name)}: ${esc(c.detail)}</li>`).join("")}</ul>` : hs.lastError ? `<p class="unk">${esc(hs.lastError)}</p>` : ""}</div></div>
  <div class="pb"><div><h2>Field mapping</h2><p>App field to HubSpot property. Custom properties (prospect_…) are not created for you: create them in HubSpot or clear the box. Missing properties are skipped and listed in the preview.</p></div><div>
    <div class="two" style="margin-bottom:8px"><div><h3>Company</h3><table>${mapRows("company")}</table></div><div><h3>Contact</h3><table>${mapRows("contact")}</table></div></div>
    <label class="tog"><input type="checkbox" id="hsFill" ${m.fillEmptyOnly !== false ? "checked" : ""}>Only fill empty HubSpot fields (scores always update)</label>
    <div class="row" style="margin-top:8px"><button class="btn sec" data-act="hsProps" ${hs.configured && !g.busy ? "" : "disabled"}>${g.busy === "props" ? "Checking…" : "Check against HubSpot"}</button><button class="btn sec" data-act="hsMapSave" ${admin && !g.busy ? "" : "disabled"}>Save mapping</button></div></div></div>
  <div class="pb"><div><h2>Sync to HubSpot</h2><p>Matches companies by domain and contacts by email. Duplicates in HubSpot are skipped, never merged. Demo and sample records are never sent.</p></div><div>
    <p>${pay.total > 100 ? `Batch ${pay.offset / 100 + 1} of ${Math.ceil(pay.total / 100)}: ` : ""}${pay.companies.length} companies with a website and ${pay.contacts.length} of their contacts with an email.${pay.total > 100 ? ` <button class="btn sec sm" data-act="hsNextBatch">${pay.offset + 100 >= pay.total ? "Back to first batch" : "Next batch"}</button>` : ""}</p>
    <button class="btn" data-act="hsPlan" ${hs.configured && (pay.companies.length || pay.contacts.length) && !g.busy ? "" : "disabled"}>${g.busy === "plan" ? "Previewing…" : "Preview sync (dry run)"}</button>
    ${plan ? `<div class="panel" style="margin-top:12px"><b>Preview:</b> ${plan.summary.create} create, ${plan.summary.update} update, ${plan.summary.unchanged} unchanged, ${plan.summary.skip} skipped, ${plan.summary.error} errors.
      <div class="scroll" style="margin-top:8px"><table class="stack"><thead><tr><th>Record</th><th>Type</th><th>Action</th><th>Fields</th><th>Notes</th></tr></thead><tbody>${plan.items.map((i) => `<tr><td data-l="Record">${esc(i.label)}</td><td data-l="Type">${i.kind}</td><td data-l="Action"><b>${i.action}</b></td><td data-l="Fields">${esc(Object.keys(i.properties || {}).join(", "))}</td><td data-l="Notes">${esc(i.reason || (i.skippedFields || []).join("; "))}</td></tr>`).join("")}</tbody></table></div>
      <label class="tog" style="margin-top:10px"><input type="checkbox" id="hsApprove" ${g.approved ? "checked" : ""}>I reviewed this preview. Write ${writes} record${writes === 1 ? "" : "s"} to HubSpot.</label>
      <button class="btn" data-act="hsApply" ${g.approved && writes && !g.busy ? "" : "disabled"}>${g.busy === "apply" ? "Writing…" : `Apply ${writes} change${writes === 1 ? "" : "s"}`}</button></div>` : ""}
    ${g.result ? `<div class="warn" style="margin-top:10px">Sync ${esc(g.result.status)}: ${Object.entries(g.result.summary || {}).map(([k, v]) => `${v} ${k}`).join(", ")}.${(g.result.results || []).filter((r) => r.status === "failed").length ? ` <button class="btn sec sm" data-act="hsRetry">Preview the failed ones again</button>` : ""}</div>` : ""}</div></div>
  <div class="pb"><div><h2>Import from HubSpot</h2><p>Brings companies in as accounts. Existing domains are skipped.</p></div><div><button class="btn sec" data-act="hsImport" ${hs.configured && !g.busy ? "" : "disabled"}>${g.busy === "import" ? "Loading…" : g.imp && g.imp.next ? "Load next 100" : "Load companies"}</button>
    ${g.imp ? `<p>${g.imp.records.length} loaded. <button class="btn sm" data-act="hsAddImp" ${g.imp.records.length ? "" : "disabled"}>Add new ones as accounts</button></p>` : ""}</div></div>
  <div class="pb"><div><h2>Sync history</h2></div><div>${g.runs.length ? `<div class="scroll"><table><thead><tr><th>When</th><th>Type</th><th>Status</th><th>Summary</th></tr></thead><tbody>${g.runs.slice(0, 20).map((r) => `<tr><td>${esc(new Date(r.started_at).toLocaleString())}</td><td>${r.mode === "dry_run" ? "Preview" : "Write"}</td><td>${esc(r.status)}</td><td class="muted">${esc(Object.entries(r.summary || {}).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(", "))}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">No syncs yet.</p>'}</div></div>
  <div class="pb"><div><h2>Webhooks and n8n</h2><p>Events are signed with HMAC-SHA256 (header x-pb-signature). Inbound requests go to <code>${esc(location.origin + "/" + g.hooks.inboundUrl.replace(/^\//, ""))}</code>.</p></div><div>
    ${(g.hooks.endpoints || []).length ? `<ul class="items">${g.hooks.endpoints.map((e) => `<li><b>${esc(e.url)}</b>${e.source === "env" ? ' <span class="chip">from server env</span>' : ""}<br><span class="muted">${esc((e.events || []).join(", "))}</span> ${e.id && admin ? `<button class="btn sec sm" data-act="whDel" data-id="${esc(e.id)}">Remove</button>` : ""}</li>`).join("")}</ul>` : '<p class="muted">No endpoints. The app works the same without them.</p>'}
    ${user && admin ? `<form id="whForm" autocomplete="off" style="margin-top:10px"><div class="f"><label for="wh-url">Endpoint URL (https)</label><input id="wh-url" type="url" required placeholder="https://your-n8n.example.com/webhook/prospect-brief-leads"></div><div class="chips">${g.hooks.events.map((e) => `<label class="tog" style="min-height:0;padding:4px 8px"><input type="checkbox" data-whev="${e}" checked>${e}</label>`).join("")}</div><button class="btn sec" type="submit" style="margin-top:8px">Add endpoint</button></form>` : !user ? '<p class="hint">Single-user mode: set N8N_WEBHOOK_URL, N8N_WEBHOOK_SECRET and WEBHOOK_EVENTS on the server.</p>' : ""}
    ${g.newSecret ? `<div class="warn">Signing secret (shown once): <code>${esc(g.newSecret)}</code> ${copyBtn(g.newSecret)}</div>` : ""}
    <div class="row" style="margin-top:8px"><button class="btn sec" data-act="whTest" ${(g.hooks.endpoints || []).length && !g.busy ? "" : "disabled"}>${g.busy === "ping" ? "Sending…" : "Send test event"}</button></div>
    <h3>Delivery log</h3>${g.logs.length ? `<div class="scroll"><table class="stack"><thead><tr><th>When</th><th>Direction</th><th>Event</th><th>Status</th><th>Attempts</th><th></th></tr></thead><tbody>${g.logs.slice(0, 50).map((l) => `<tr><td data-l="When">${esc(new Date(l.created_at).toLocaleString())}</td><td data-l="Direction">${esc(l.direction)}</td><td data-l="Event">${esc(l.event_type)}</td><td data-l="Status">${l.status === "failed" ? `<span class="unk">failed</span> <small class="muted">${esc(l.error || "")}</small>` : esc(l.status)}</td><td data-l="Attempts">${l.attempts || 0}</td><td>${l.direction === "out" && l.status === "failed" ? `<button class="btn sec sm" data-act="whRetry" data-id="${esc(l.id)}">Retry</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">No deliveries yet.</p>'}</div></div>`;
}

/* ---------- events for these views ---------- */
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-act]"); if (!b) return;
  const k = b.dataset.act, g = S.ig, ev = S.ev;
  if (k === "page") { S.pages[b.dataset.k] = Number(b.dataset.v); render(); }
  else if (k === "anCsv") { const src = metricSource(); saveFile(`analytics${src.sample ? "-SAMPLE" : ""}-${dayKey(Date.now())}.csv`, toCsv(src.rows, [["account_id", "id"], ["stage", "stage"], ["recommendation", "rec"], ["icp_fit", "fit"], ["intent", "intent"], ["lead_source", "leadSource"], ["campaign", "campaign"], ["owner", "owner"], ["variant", "variant"], ["touches", (r) => r.activities.filter((a) => a.outcome === "sent").length], ["replied", (r) => (r.activities.some((a) => ["replied", "positive reply", "meeting"].includes(a.outcome)) ? "yes" : "no")], ["meeting", (r) => (r.activities.some((a) => a.outcome === "meeting") ? "yes" : "no")], ["sample_data", () => (src.sample ? "yes" : "no")]])); }
  else if (k === "usCsv") saveFile(`ai-usage${S.us.sample ? "-SAMPLE" : ""}-${dayKey(Date.now())}.csv`, usageCsv());
  else if (k === "usReload") { S.us.loaded = false; S.us.error = null; render(); }
  else if (k === "priceDel") { try { await pb("POST", "api/usage", { action: "price_delete", id: b.dataset.id }); S.us.loaded = false; render(); } catch (err) { toast(errText(err)); } }
  else if (k === "evSim") evRun(curDs().tasks.find((t) => t.id === b.dataset.t), "simulated");
  else if (k === "evAi") evRun(curDs().tasks.find((t) => t.id === b.dataset.t), "ai");
  else if (k === "evAcct") evRun(curDs().tasks.find((t) => t.id === b.dataset.t), "account");
  else if (k === "evOpen") { const key = ev.ds + "|" + b.dataset.t; ev.open = ev.open === key ? null : key; if (ev.open) ev.review[key] = Object.assign({ startedAt: Date.now() }, ev.review[key] || {}); render(); }
  else if (k === "evSave") evSave(curDs().tasks.find((t) => t.id === b.dataset.t));
  else if (k === "evCsv") saveFile(`evaluation-${ev.ds}.csv`, evalCsv());
  else if (k === "evReport") { const recs = evalRecords().filter((r) => r.dataset === ev.ds); saveFile(`evaluation-${ev.ds}.md`, reportMarkdown(summarizeEval(recs), { dataset: ev.ds, at: new Date().toISOString(), model: S.server && S.server.model })); }
  else if (k === "evClear") { if (live()) { try { await pb("POST", "api/usage", { action: "eval_delete", dataset: ev.ds }); ev.loaded = false; await loadEvals(); } catch (err) { toast(errText(err)); } } else { ev.saved = ev.saved.filter((r) => r.dataset !== ev.ds); local.set("pb2.evals", ev.saved); } render(); }
  else if (k === "evInteg") { try { const [h, l] = await Promise.all([pb("POST", "api/integrations", { action: "hubspot_history" }), pb("POST", "api/webhooks", { action: "logs" })]); ev.integ = { runs: h.runs || [], logs: l.logs || [] }; } catch (err) { toast(errText(err)); } render(); }
  else if (k === "igReload") { g.loaded = false; g.error = null; render(); }
  else if (k === "igModel") igDo("model", async () => { g.model = await pb("POST", "api/integrations", { action: "model_check" }); });
  else if (k === "hsTest") igDo("test", async () => { g.test = await pb("POST", "api/integrations", { action: "hubspot_test" }); const st = await pb("POST", "api/integrations", { action: "status" }); g.status = st; });
  else if (k === "hsProps") igDo("props", async () => { g.props = await pb("POST", "api/integrations", { action: "hubspot_properties" }); });
  else if (k === "hsMapSave") igDo("map", async () => { const j = await pb("POST", "api/integrations", { action: "hubspot_save", mapping: g.mapping }); toast(j.persistent ? "Mapping saved" : "Mapping saved until the server restarts"); });
  else if (k === "hsPlan") igDo("plan", async () => { const p = hsPayload(); const j = await pb("POST", "api/integrations", { action: "hubspot_plan", companies: p.companies, contacts: p.contacts }); g.approval = j.approval; delete j.approval; g.plan = j; g.approved = false; g.result = null; });
  else if (k === "hsApply") igDo("apply", async () => { const j = await pb("POST", "api/integrations", { action: "hubspot_apply", approved: true, plan: g.plan, approval: g.approval }); g.result = j; g.plan = null; g.approved = false; for (const r of (j.results || []).filter((x) => x.hubspotId)) { if (r.kind === "company") { const a = S.accounts.find((x) => x.id === r.key); if (a) { a.hubspotId = r.hubspotId; a.hubspotSyncedAt = Date.now(); persist(a); } } else for (const a of S.accounts) { const c = (a.contacts || []).find((x) => x.key === r.key); if (c) { c.hubspotId = r.hubspotId; c.activities = (c.activities || []).concat({ at: Date.now(), type: "Synced to HubSpot", note: r.status }); persist(a); } } } const h = await pb("POST", "api/integrations", { action: "hubspot_history" }); g.runs = h.runs || []; });
  else if (k === "hsRetry") igDo("plan", async () => { const failed = new Set((g.result.results || []).filter((r) => r.status === "failed").map((r) => r.key)); const p = hsPayload(); const j = await pb("POST", "api/integrations", { action: "hubspot_plan", companies: p.companies.filter((c) => failed.has(c.key)), contacts: p.contacts.filter((c) => failed.has(c.key)) }); g.approval = j.approval; delete j.approval; g.plan = j; g.approved = false; g.result = null; });
  else if (k === "hsNextBatch") { const t = hsPayload().total; g.offset = (g.offset || 0) + 100 >= t ? 0 : (g.offset || 0) + 100; g.plan = null; g.approved = false; render(); }
  else if (k === "hsImport") igDo("import", async () => { const j = await pb("POST", "api/integrations", { action: "hubspot_import", objectType: "companies", after: g.imp && g.imp.next }); g.imp = { records: ((g.imp && g.imp.records) || []).concat(j.records), next: j.next }; });
  else if (k === "hsAddImp") { const have = new Set(all().map((a) => normalizeDomain(a.website)).filter(Boolean)); let n = 0; for (const r of g.imp.records) { const d = normalizeDomain(r.properties.domain); if (!r.properties.name || (d && have.has(d))) continue; if (d) have.add(d); addAccount({ company: r.properties.name, website: r.properties.domain || "", leadSource: "hubspot", hubspotId: r.hubspotId, notes: [r.properties.industry, [r.properties.city, r.properties.state, r.properties.country].filter(Boolean).join(", "), r.properties.numberofemployees ? r.properties.numberofemployees + " employees (HubSpot)" : "", r.properties.description].filter(Boolean).join("\n") }); n++; } toast(`${n} account${n === 1 ? "" : "s"} added, ${g.imp.records.length - n} skipped as duplicates or unnamed`); g.imp = null; render(); }
  else if (k === "whTest") igDo("ping", async () => { const j = await pb("POST", "api/webhooks", { action: "test" }); toast(j.results.map((r) => `${r.url}: ${r.status}`).join("; ") || "No endpoints"); const l = await pb("POST", "api/webhooks", { action: "logs" }); g.logs = l.logs || []; });
  else if (k === "whRetry") igDo("retry", async () => { const r = await pb("POST", "api/webhooks", { action: "retry", id: b.dataset.id }); toast(`Retry: ${r.status}`); const l = await pb("POST", "api/webhooks", { action: "logs" }); g.logs = l.logs || []; });
  else if (k === "whDel") igDo("del", async () => { await pb("POST", "api/webhooks", { action: "delete", id: b.dataset.id }); g.hooks = await pb("POST", "api/webhooks", { action: "list" }); });
});
document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.id === "sqCamp") { S.sq.campaign = t.value; render(); }
  else if (t.id === "sqOwner") { S.sq.owner = t.value; render(); }
  else if (t.id === "sqDue") { S.sq.due = t.value; render(); }
  else if (t.dataset.task) { const a = byId(t.dataset.acct), x = a && (a.tasks || []).find((y) => y.id === t.dataset.task); if (x) { x.doneAt = t.checked ? Date.now() : null; persist(a); render(); } }
  else if (t.id === "anDays") { S.an.days = t.value; render(); }
  else if (t.id === "anCamp") { S.an.campaign = t.value; render(); }
  else if (t.id === "anOwner") { S.an.owner = t.value; render(); }
  else if (t.id === "anPb") { S.an.playbook = t.value; render(); }
  else if (t.id === "usDays") { S.us.days = t.value; S.pages.usage = 1; if (live()) S.us.loaded = false; render(); }
  else if (t.id === "usStatus") { S.us.status = t.value; S.pages.usage = 1; render(); }
  else if (t.dataset.roi) { S.us.roi[t.dataset.roi] = t.value === "" ? null : Number(t.value); render(); const el = $("#roi-" + t.dataset.roi); if (el) el.focus(); }
  else if (t.id === "evDs") { S.ev.ds = t.value; S.ev.open = null; render(); }
  else if (t.dataset.verdict) { const key = S.ev.ds + "|" + t.dataset.verdict; S.ev.review[key] = Object.assign(S.ev.review[key] || {}, { [t.dataset.f]: t.value }); }
  else if (t.dataset.evman) { const key = S.ev.ds + "|" + t.dataset.evman; S.ev.review[key] = Object.assign(S.ev.review[key] || {}, { manualMinutes: t.value === "" ? null : Number(t.value) }); }
  else if (t.id === "evFile" && t.files[0]) t.files[0].text().then((txt) => { try { const d = JSON.parse(txt); if (!d.name || !Array.isArray(d.tasks) || d.tasks.some((x) => !x.id || !x.reference || !x.website)) throw new Error("Needs name and tasks[{id, company, website, reference}]"); d.name = String(d.name).slice(0, 120); S.ev.datasets = S.ev.datasets.filter((x) => x.name !== d.name).concat(d); S.ev.ds = d.name; toast(`Loaded ${d.tasks.length} tasks`); render(); } catch (err) { toast("Not a dataset file: " + err.message); } });
  else if (t.id === "hsApprove") { S.ig.approved = t.checked; render(); }
  else if (t.id === "hsFill") { S.ig.mapping.fillEmptyOnly = t.checked; }
  else if (t.dataset.mapKind) { S.ig.mapping[t.dataset.mapKind][t.dataset.mapF] = t.value.trim(); }
});
document.addEventListener("submit", async (e) => {
  const id = e.target.id;
  if (!["taskForm", "priceForm", "hsTokenForm", "whForm"].includes(id)) return;
  e.preventDefault();
  if (id === "taskForm") { const a = byId($("#tk-a").value); if (!a) return; a.tasks = (a.tasks || []).concat({ id: uid(), title: $("#tk-t").value.trim().slice(0, 300), due: Date.parse($("#tk-d").value + "T09:00:00"), owner: a.owner || "", created: Date.now() }); persist(a); toast("Task added"); render(); }
  else if (id === "priceForm") { const v = (x) => $(x).value; try { await pb("POST", "api/usage", { action: "price_save", price: { provider: v("#pr-provider"), model: v("#pr-model"), effectiveFrom: v("#pr-from"), input: v("#pr-in"), output: v("#pr-out"), webSearch: v("#pr-ws"), cacheRead: v("#pr-cr"), cacheWrite: v("#pr-cw"), sourceUrl: v("#pr-src") } }); toast("Price saved"); S.us.loaded = false; render(); } catch (err) { toast(errText(err)); } }
  else if (id === "hsTokenForm") { const tok = $("#hs-token").value.trim(); if (!tok) return; igDo("token", async () => { await pb("POST", "api/integrations", { action: "hubspot_save", token: tok }); toast("Token saved. Test the connection next."); S.ig.status = await pb("POST", "api/integrations", { action: "status" }); }); }
  else if (id === "whForm") { const events = [...document.querySelectorAll("[data-whev]")].filter((x) => x.checked).map((x) => x.dataset.whev); igDo("hook", async () => { const j = await pb("POST", "api/webhooks", { action: "create", url: $("#wh-url").value.trim(), events }); S.ig.newSecret = j.secret; S.ig.hooks = await pb("POST", "api/webhooks", { action: "list" }); }); }
});
