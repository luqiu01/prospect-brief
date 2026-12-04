/* ---------- outreach studio ---------- */
S.or = { contact: "", persona: "", tone: "Direct", length: "Short", variants: 2, busy: null, error: "" };
const OUTCOMES = ["sent", "no reply", "replied", "meeting", "bounced"];
const outOf = (a) => (a.outreach = a.outreach || { assets: [], steps: null, history: [] });
const contactsOf = (a) => [].concat(a.contactName ? [{ key: "primary", name: a.contactName, title: a.contactTitle, email: a.contactEmail }] : [], (a.contacts || []).map((c) => ({ key: c.key, name: c.name, title: c.title, email: c.email, committeeRole: c.committeeRole })));

function tOutreach(a) {
  const o = outOf(a), st = S.or, pb = pbOf(a), r = R(a);
  if (S.outreachFor) { st.contact = S.outreachFor; S.outreachFor = null; }
  const steps = o.steps || pb.sequenceSteps || DEFAULT_STEPS;
  const claims = r ? usableClaims(r) : [];
  const seg = (k, vals) => `<div class="seg" role="group">${vals.map((v) => `<button type="button" data-act="orSet" data-k="${k}" data-v="${v}" aria-pressed="${String(st[k]) === String(v)}">${v}</button>`).join("")}</div>`;
  return `${claims.length ? "" : `<div class="warn">No supported facts about ${esc(a.company)} yet, so drafts will stay generic. Research the account to personalize.</div>`}
  <div class="panel" style="margin-bottom:18px"><div class="row" style="gap:10px 18px;align-items:flex-end">
    <div><label for="or-contact">To</label><select id="or-contact" data-or="contact" style="width:auto"><option value="">No one specific</option>${contactsOf(a).map((c) => `<option value="${esc(c.key)}" ${st.contact === c.key ? "selected" : ""}>${esc(c.name || "Unknown")}${c.title ? ", " + esc(c.title) : ""}</option>`).join("")}</select></div>
    <div><label for="or-persona">Persona</label><select id="or-persona" data-or="persona" style="width:auto"><option value="">From the contact</option>${(pb.personas || []).map((p, i) => `<option value="${i}" ${String(st.persona) === String(i) ? "selected" : ""}>${esc(p.title)}</option>`).join("")}</select></div>
    <div><label>Tone</label>${seg("tone", TONES)}</div><div><label>Length</label>${seg("length", Object.keys(LENGTHS))}</div><div><label>Variants</label>${seg("variants", [1, 2, 3])}</div>
  </div>
  <div class="chips" style="margin-top:14px">${ASSETS.map((x) => `<button type="button" data-act="orGen" data-v="${x.v}" ${st.busy || S.mode === "static" || a.sample ? "disabled" : ""}>${esc(x.l)}</button>`).join("")}</div>
  ${st.busy ? `<p class="hint">Writing ${esc((ASSETS.find((x) => x.v === st.busy) || {}).l || "drafts")}…</p>` : ""}${st.error ? `<p class="err">${esc(st.error)}</p>` : ""}
  ${a.sample ? '<p class="hint">Sample account. Add a real one to draft outreach.</p>' : S.mode === "static" ? '<p class="hint">Drafting needs Claude.</p>' : ""}
  <p class="hint">Drafts may only use facts with sources (${claims.length} available). Every draft needs your approval before it can be logged as sent.</p></div>

  <div class="blk"><h2>Sequence</h2><div class="scroll"><table class="stack"><thead><tr><th>Day</th><th>Channel</th><th>Message</th><th>Tone</th><th>Length</th><th>Draft</th><th></th></tr></thead><tbody>${steps.map((s, i) => {
    const as = o.assets.find((x) => x.step === i);
    return `<tr><td data-l="Day"><input data-ost="${i}" data-k="day" inputmode="numeric" value="${s.day}" style="width:64px"></td>
    <td data-l="Channel"><select data-ost="${i}" data-k="channel" style="width:auto">${["email", "linkedin"].map((c) => `<option ${s.channel === c ? "selected" : ""}>${c}</option>`).join("")}</select></td>
    <td data-l="Message"><select data-ost="${i}" data-k="type" style="width:auto">${ASSETS.filter((x) => x.channel === s.channel).map((x) => `<option value="${x.v}" ${s.type === x.v ? "selected" : ""}>${esc(x.l)}</option>`).join("")}</select></td>
    <td data-l="Tone"><select data-ost="${i}" data-k="tone" style="width:auto">${TONES.map((t) => `<option ${s.tone === t ? "selected" : ""}>${t}</option>`).join("")}</select></td>
    <td data-l="Length"><select data-ost="${i}" data-k="length" style="width:auto">${Object.keys(LENGTHS).map((t) => `<option ${s.length === t ? "selected" : ""}>${t}</option>`).join("")}</select></td>
    <td data-l="Draft">${as ? `<a href="#or-${as.id}">${esc(as.status)}</a>` : '<span class="unk">None</span>'}</td>
    <td><button class="x" data-act="orStepDel" data-i="${i}" aria-label="Remove step">✕</button></td></tr>`; }).join("")}</tbody></table></div>
  <div class="row" style="margin-top:10px"><button class="btn sec sm" data-act="orStepAdd">Add step</button><button class="btn sec sm" data-act="orStepsSave">Use for all ${esc(pb.name)} accounts</button><button class="btn sm" data-act="orGenAll" ${st.busy || S.mode === "static" || a.sample ? "disabled" : ""}>Draft every step</button></div></div>

  <div class="blk"><h2>Drafts</h2>${o.assets.length ? o.assets.slice().reverse().map((x) => assetCard(a, x)).join("") : '<p class="unk">No drafts yet.</p>'}</div>

  <div class="blk"><h2>Outreach history</h2>${o.history.length ? `<div class="scroll"><table class="stack"><thead><tr><th>When</th><th>Channel</th><th>To</th><th>Message</th><th>Outcome</th></tr></thead><tbody>${o.history.slice().reverse().map((h) => `<tr><td data-l="When">${esc(new Date(h.at).toLocaleString())}</td><td data-l="Channel">${esc(h.channel)}</td><td data-l="To">${esc(h.to || "")}</td><td data-l="Message">${h.subject ? `<b>${esc(h.subject)}</b> ` : ""}<span class="muted">${esc(String(h.note || "").slice(0, 120))}</span></td><td data-l="Outcome"><select data-ohist="${esc(h.id)}" style="width:auto">${OUTCOMES.map((x) => `<option ${h.outcome === x ? "selected" : ""}>${x}</option>`).join("")}</select></td></tr>`).join("")}</tbody></table></div>` : '<p class="unk">Nothing logged. Approve a draft, send it from your own email or LinkedIn, then log it here.</p>'}</div>`;
}

function assetCard(a, x) {
  const v = x.variants.find((y) => y.id === x.chosen) || x.variants[0] || { body: "", issues: [] };
  const live = recheck(a, v);
  const type = ASSETS.find((t) => t.v === x.type) || {};
  return `<div class="msg" id="or-${esc(x.id)}" style="margin-bottom:14px"><header><span class="t">${esc(type.l || x.type)}${x.step != null ? ` · sequence step ${x.step + 1}` : ""}${x.to ? ` · to ${esc(x.to)}` : ""}</span><span class="d"><span class="chip ${x.status === "approved" ? "notes" : x.status === "sent" ? "website" : "inferred"}">${esc(x.status)}</span> ${esc(new Date(x.at).toLocaleDateString())}</span></header>
  ${x.variants.length > 1 ? `<div class="row" style="padding:10px 14px 0">${x.variants.map((y) => `<label class="tog" style="min-height:32px;padding:4px 10px"><input type="radio" name="var-${esc(x.id)}" data-ovar="${esc(x.id)}" value="${esc(y.id)}" ${y.id === v.id ? "checked" : ""}>${esc(y.label)}</label>`).join("")}</div>` : ""}
  ${type.subject ? `<div style="padding:10px 14px 0"><input data-osubj="${esc(x.id)}" value="${esc(v.subject)}" aria-label="Subject" ${x.status === "sent" ? "disabled" : ""}></div>` : ""}
  <div style="padding:10px 14px"><textarea data-obody="${esc(x.id)}" rows="${Math.min(14, Math.max(4, Math.ceil(v.body.length / 70)))}" ${x.status === "sent" ? "disabled" : ""}>${esc(v.body)}</textarea></div>
  <div class="varnote">${v.personalized ? '<span class="chip website">Uses sourced facts</span>' : '<span class="chip">Generic</span>'}${cite(a, v.claim_ids)} ${live.map((i) => `<span class="chip" style="color:${i.level === "block" ? "var(--red)" : "var(--amb)"}">${esc(i.text)}</span>`).join(" ")}</div>
  <div class="foot">${copyBtn((v.subject ? `Subject: ${v.subject}\n\n` : "") + v.body)}
    ${x.status === "draft" ? `<button class="btn sm" data-act="orApprove" data-id="${esc(x.id)}" ${live.some((i) => i.level === "block") ? "disabled title=\"Fix the flagged problems first\"" : ""}>Approve</button>` : ""}
    ${x.status === "approved" ? `<button class="btn sm" data-act="orSent" data-id="${esc(x.id)}">Log as sent</button><button class="btn sec sm" data-act="orUnapprove" data-id="${esc(x.id)}">Back to draft</button>` : ""}
    ${x.status !== "sent" ? `<button class="btn sec sm" data-act="orDel" data-id="${esc(x.id)}">Delete</button>` : ""}</div></div>`;
}

/** Re-run the checks on the current (possibly edited) text. */
function recheck(a, v) {
  const r = R(a);
  return validateOutreach({ variants: [{ label: v.label, subject: v.subject, body: v.body, claim_ids: v.claim_ids }] }, { brief: r || { claims: [] }, history: outOf(a).history.map((h) => ({ type: h.type, outcome: h.outcome })), type: "cold_email", length: "Long", allowedEmails: contactsOf(a).map((c) => c.email).filter(Boolean) })[0]?.issues.filter((i) => !/Long for/.test(i.text)) || [];
}

async function genAsset(a, type, stepIdx) {
  const st = S.or, o = outOf(a), pb = pbOf(a), r = R(a);
  const steps = o.steps || pb.sequenceSteps || DEFAULT_STEPS;
  const step = stepIdx != null ? steps[stepIdx] : null;
  const c = contactsOf(a).find((x) => x.key === st.contact) || null;
  const persona = st.persona !== "" ? (pb.personas || [])[Number(st.persona)] : null;
  const req = { type: step ? step.type : type, tone: step ? step.tone : st.tone, length: step ? step.length : st.length, variants: st.variants, account: { company: a.company, website: a.website }, contact: c ? { name: c.name, title: c.title, email: c.email } : {}, persona: persona || {}, brief: { claims: r ? r.claims.map((x) => ({ id: x.id, text: x.text, status: x.status })) : [], pains: r ? r.pains : [] }, profile: pb, history: o.history.map((h) => ({ at: h.at, type: h.type, channel: h.channel, note: h.note, subject: h.subject, outcome: h.outcome })), step: step ? { day: step.day } : {} };
  st.busy = req.type; st.error = ""; render();
  try {
    let variants;
    if (S.mode === "claude") {
      const out = await S.sample.json(buildOutreachPrompt(Object.assign({ pb, persona }, req, { step })), { cache: false });
      variants = validateOutreach(out, { brief: req.brief, history: req.history, type: req.type, length: req.length, allowedEmails: [req.contact.email].filter(Boolean) });
    } else variants = (await callServer("api/outreach", req)).variants;
    if (!variants || !variants.length) throw { message: "No usable drafts came back. Try again." };
    o.assets.push({ id: uid(), type: req.type, at: Date.now(), to: c ? c.name : "", contactKey: c ? c.key : "", channel: (ASSETS.find((x) => x.v === req.type) || {}).channel, step: stepIdx ?? null, variants, chosen: variants[0].id, status: "draft" });
    persist(a);
  } catch (e) { st.error = errText(e); }
  st.busy = null; render();
}

document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-act]");
  if (!b || S.route.v !== "account" || S.route.tab !== "outreach") return;
  const a = byId(S.route.id); if (!a) return;
  const o = outOf(a), k = b.dataset.act, pb = pbOf(a);
  const asset = (id) => o.assets.find((x) => x.id === id);
  if (k === "orSet") { S.or[b.dataset.k] = b.dataset.k === "variants" ? Number(b.dataset.v) : b.dataset.v; render(); }
  else if (k === "orGen") genAsset(a, b.dataset.v);
  else if (k === "orGenAll") { const steps = o.steps || pb.sequenceSteps || DEFAULT_STEPS; for (let i = 0; i < steps.length; i++) { if (o.assets.some((x) => x.step === i && x.status !== "draft")) continue; o.assets = o.assets.filter((x) => x.step !== i); await genAsset(a, null, i); if (S.or.error) break; } }
  else if (k === "orStepAdd") { o.steps = (o.steps || (pb.sequenceSteps || DEFAULT_STEPS).map((s) => Object.assign({}, s))).concat({ day: 21, channel: "email", type: "follow_up", tone: "Direct", length: "Short" }); persist(a); render(); }
  else if (k === "orStepDel") { o.steps = (o.steps || (pb.sequenceSteps || DEFAULT_STEPS).map((s) => Object.assign({}, s))); o.steps.splice(Number(b.dataset.i), 1); persist(a); render(); }
  else if (k === "orStepsSave") { pb.sequenceSteps = (o.steps || DEFAULT_STEPS).map((s) => Object.assign({}, s)); pb.updatedAt = Date.now(); savePlaybooks(true); toast(`Saved as the default sequence for ${pb.name}`); }
  else if (k === "orApprove") { const x = asset(b.dataset.id); if (x) { const v = x.variants.find((y) => y.id === x.chosen); if (!recheck(a, v).some((i) => i.level === "block")) { x.status = "approved"; x.approvedAt = Date.now(); persist(a); render(); } } }
  else if (k === "orUnapprove") { const x = asset(b.dataset.id); if (x) { x.status = "draft"; persist(a); render(); } }
  else if (k === "orDel") { o.assets = o.assets.filter((x) => x.id !== b.dataset.id); persist(a); render(); }
  else if (k === "orSent") {
    const x = asset(b.dataset.id); if (!x || x.status !== "approved") return;
    const v = x.variants.find((y) => y.id === x.chosen);
    x.status = "sent"; x.sentAt = Date.now();
    o.history.push({ id: uid(), at: Date.now(), channel: x.channel, type: x.channel === "linkedin" ? "LinkedIn message" : "Email sent", to: x.to, contactKey: x.contactKey, subject: v.subject, note: v.body.slice(0, 300), assetId: x.id, outcome: "sent" });
    const ct = (a.contacts || []).find((c) => c.key === x.contactKey);
    if (ct) ct.activities = (ct.activities || []).concat({ at: Date.now(), type: x.channel === "linkedin" ? "LinkedIn message" : "Email sent", note: v.subject || v.body.slice(0, 80), auto: true });
    if (!a.seqStart && ["New", "Researched"].includes(a.stage)) { a.seqStart = day0(Date.now()); a.stage = "In sequence"; }
    persist(a); render();
  }
});
document.addEventListener("input", (e) => {
  const t = e.target;
  if (S.route.v !== "account" || S.route.tab !== "outreach") return;
  const a = byId(S.route.id); if (!a) return;
  const o = outOf(a);
  const edit = (id, f) => { const x = o.assets.find((y) => y.id === id); if (!x || x.status === "sent") return; const v = x.variants.find((y) => y.id === x.chosen); f(v); if (x.status === "approved") x.status = "draft"; clearTimeout(tTimer); tTimer = setTimeout(() => { persist(a); }, 500); };
  if (t.dataset.obody) edit(t.dataset.obody, (v) => (v.body = t.value));
  else if (t.dataset.osubj) edit(t.dataset.osubj, (v) => (v.subject = t.value));
});
document.addEventListener("change", (e) => {
  const t = e.target;
  if (S.route.v !== "account" || S.route.tab !== "outreach") return;
  const a = byId(S.route.id); if (!a) return;
  const o = outOf(a);
  if (t.dataset.or) { S.or[t.dataset.or] = t.value; }
  else if (t.dataset.ovar) { const x = o.assets.find((y) => y.id === t.dataset.ovar); if (x) { x.chosen = t.value; persist(a); render(); } }
  else if (t.dataset.obody || t.dataset.osubj) render();
  else if (t.dataset.ost != null) { o.steps = o.steps || (pbOf(a).sequenceSteps || DEFAULT_STEPS).map((s) => Object.assign({}, s)); const s = o.steps[Number(t.dataset.ost)]; s[t.dataset.k] = t.dataset.k === "day" ? Math.max(1, Number(t.value) || 1) : t.value; if (t.dataset.k === "channel") s.type = t.value === "linkedin" ? "linkedin" : "follow_up"; persist(a); render(); }
  else if (t.dataset.ohist) { const h = o.history.find((x) => x.id === t.dataset.ohist); if (h) { h.outcome = t.value; if (t.value === "replied") { a.replied = true; if (!["Meeting"].includes(a.stage)) a.stage = "Replied"; } if (t.value === "meeting") { a.replied = true; a.meeting = true; a.stage = "Meeting"; } persist(a); render(); } }
});
