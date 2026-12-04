// Pipeline and campaign metrics from stored activities. Shared by page and server (inlined).
// Input rows: [{id, stage, fit, intent, coverage, rec, leadSource, campaign, owner, created, stageHistory:[{to, at}],
//               contacts:[{key}], activities:[{type, channel, outcome, at, variant, contactKey, campaign}], demo}]
// Demo and sample rows must be filtered out by the caller; this function also drops any flagged rows.

export const PIPE = ["New", "Researched", "In sequence", "Replied", "Meeting", "Opportunity"];
const SEND_RE = /email sent|linkedin message|call/i;
const isSend = (a) => a.outcome === "sent" || SEND_RE.test(a.type || "");
const isReply = (a) => ["replied", "positive reply", "meeting"].includes(a.outcome) || /reply received/i.test(a.type || "");
const isPositive = (a) => ["positive reply", "meeting"].includes(a.outcome);
const isMeeting = (a) => a.outcome === "meeting" || /^meeting$/i.test(a.type || "");
const ratio = (n, d) => (d ? n / d : null);

export function pipelineMetrics(rows, now = Date.now()) {
  rows = rows.filter((r) => !r.demo && !r.sample);
  const acts = rows.flatMap((r) => (r.activities || []).map((a) => Object.assign({ account: r.id, campaign: r.campaign }, a)));
  const sends = acts.filter(isSend);
  const replied = new Set(acts.filter(isReply).map((a) => a.account));
  const positive = new Set(acts.filter(isPositive).map((a) => a.account));
  const metLogged = new Set(acts.filter(isMeeting).map((a) => a.account));
  const met = new Set([...metLogged, ...rows.filter((r) => ["Meeting", "Opportunity"].includes(r.stage)).map((r) => r.id)]);
  // A logged reply or meeting implies the account was contacted, even if the send itself wasn't logged.
  const contacted = new Set([...sends.map((a) => a.account), ...replied, ...metLogged]);
  const metContacted = [...met].filter((id) => contacted.has(id)).length;
  const opps = rows.filter((r) => r.stage === "Opportunity").length;
  const reach = (i) => rows.filter((r) => PIPE.indexOf(r.stage) >= i || (r.stageHistory || []).some((h) => PIPE.indexOf(h.to) >= i)).length;
  const stageConversion = PIPE.slice(0, -1).map((s, i) => { const a = reach(i), b = reach(i + 1); return { from: s, to: PIPE[i + 1], reached: a, advanced: b, rate: ratio(b, a) }; });
  const dur = {};
  for (const r of rows) {
    const h = (r.stageHistory || []).slice().sort((a, b) => a.at - b.at);
    for (let i = 0; i < h.length; i++) { const end = i + 1 < h.length ? h[i + 1].at : now; (dur[h[i].to] ||= []).push(end - h[i].at); }
  }
  const timeInStage = PIPE.map((s) => ({ stage: s, accounts: (dur[s] || []).length, avgDays: (dur[s] || []).length ? Math.round((dur[s].reduce((a, b) => a + b, 0) / dur[s].length / 864e5) * 10) / 10 : null }));
  const group = (key) => {
    const m = new Map();
    for (const r of rows) { const k = r[key] || "None"; if (!m.has(k)) m.set(k, { key: k, accounts: 0, qualified: 0, contacted: 0, replied: 0, meetings: 0 }); const g = m.get(k); g.accounts++; if (r.rec === "prioritize") g.qualified++; if (contacted.has(r.id)) g.contacted++; if (replied.has(r.id)) g.replied++; if (met.has(r.id)) g.meetings++; }
    return [...m.values()].map((g) => Object.assign(g, { replyRate: ratio(g.replied, g.contacted) })).sort((a, b) => b.accounts - a.accounts);
  };
  const buckets = [["Insufficient evidence", (f) => f == null], ["0–49", (f) => f != null && f < 50], ["50–74", (f) => f >= 50 && f < 75], ["75–100", (f) => f >= 75]];
  const icp = buckets.map(([label, test]) => ({ label, count: rows.filter((r) => test(r.fit)).length }));
  const activeContacts = new Set(acts.filter((a) => a.contactKey && now - a.at < 30 * 864e5).map((a) => a.account + "|" + a.contactKey)).size;
  return {
    totalAccounts: rows.length, qualified: rows.filter((r) => r.rec === "prioritize").length,
    contacts: rows.reduce((s, r) => s + (r.contacts || []).length, 0), activeContacts,
    outreachVolume: sends.length, accountsContacted: contacted.size,
    replyRate: ratio(replied.size, contacted.size), positiveReplyRate: ratio(positive.size, contacted.size), meetingRate: ratio(metContacted, contacted.size),
    opportunityConversion: ratio(opps, met.size), counts: { replied: replied.size, positive: positive.size, meetings: met.size, meetingsContacted: metContacted, opportunities: opps },
    stageConversion, timeInStage, leadSources: group("leadSource"), campaigns: group("campaign"), owners: group("owner"), icp,
  };
}

/** A/B comparison of logged sends. Significance is reported only with enough data (30+ per arm). */
export function abTest(rows) {
  rows = rows.filter((r) => !r.demo && !r.sample);
  const arms = {};
  for (const r of rows) for (const a of r.activities || []) {
    const v = a.variant || r.variant; if (!v) continue;
    const g = (arms[v] ||= { variant: v, sends: 0, contacts: new Set(), replies: new Set(), positive: new Set(), meetings: new Set() });
    const who = r.id + "|" + (a.contactKey || "");
    if (isSend(a)) { g.sends++; g.contacts.add(who); }
    if (isReply(a)) g.replies.add(who);
    if (isPositive(a)) g.positive.add(who);
    if (isMeeting(a)) g.meetings.add(who);
  }
  const out = Object.values(arms).map((g) => ({ variant: g.variant, sends: g.sends, contacts: g.contacts.size, replies: g.replies.size, positive: g.positive.size, meetings: g.meetings.size, replyRate: ratio(g.replies.size, g.contacts.size) })).sort((a, b) => a.variant.localeCompare(b.variant));
  let verdict = "Not enough data yet. Each variant needs at least 30 contacted people.";
  const [a, b] = out;
  if (a && b && a.contacts >= 30 && b.contacts >= 30) {
    const p1 = a.replies / a.contacts, p2 = b.replies / b.contacts, p = (a.replies + b.replies) / (a.contacts + b.contacts);
    const se = Math.sqrt(p * (1 - p) * (1 / a.contacts + 1 / b.contacts));
    const z = se ? (p1 - p2) / se : 0, pval = 2 * (1 - normCdf(Math.abs(z)));
    verdict = pval < 0.05 ? `Variant ${p1 > p2 ? a.variant : b.variant} has a higher reply rate (two-proportion z-test, p = ${pval.toFixed(3)}).` : `No reliable difference yet (p = ${pval.toFixed(2)}).`;
  }
  return { arms: out, verdict };
}
function normCdf(x) { const t = 1 / (1 + 0.2316419 * x), d = 0.3989423 * Math.exp(-x * x / 2); return 1 - d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); }
