// Deterministic scoring engine, shared by the server and the page (inlined by build.mjs).
// The model only extracts evidence and per-criterion assessments; every number is computed here.
//
//   ICP fit (0-100)            weighted assessments of the criteria that have evidence;
//                               unknown criteria are left out, never scored as a match.
//                               null ("insufficient evidence") when under half the weight is known.
//   Buying intent (0-100)      observed signals, weighted by type and recency; inferred
//                               signals count for a quarter. 0 when research found none.
//   Evidence coverage (0-100)  how much of the criteria weight rests on evidence, by evidence
//                               quality. A measure of support, not a probability of being right.

export const ASSESS = { strong: 1, partial: 0.6, weak: 0.25, no_match: 0, unknown: null };
export const ASSESS_LABEL = { strong: "Strong match", partial: "Partial match", weak: "Weak match", no_match: "Doesn't match", unknown: "Unknown" };
export const EVIDENCE_QUALITY = { verified: 1, provider: 0.9, user: 0.8, source: 0.7, conflicting: 0.4, inference: 0.3, unknown: 0 };
export const EVIDENCE_LABEL = { verified: "Verified fact", provider: "Provider-reported", user: "You provided", source: "From a source (excerpt not checked)", conflicting: "Conflicting", inference: "AI inference", unknown: "Unknown" };
export const INTENT_TYPES = [
  { v: "funding", l: "Recent funding", w: 0.35 }, { v: "hiring", l: "Hiring activity", w: 0.3 },
  { v: "expansion", l: "Business expansion", w: 0.3 }, { v: "launch", l: "Product launch", w: 0.25 },
  { v: "leadership", l: "Leadership change", w: 0.25 }, { v: "tech_adoption", l: "Technology adoption", w: 0.3 },
  { v: "initiative", l: "Relevant initiative", w: 0.25 }, { v: "other", l: "Other development", w: 0.15 },
];
export const RECS = {
  prioritize: { label: "Prioritize outreach", tone: "go" },
  research: { label: "Research further", tone: "wait" },
  nurture: { label: "Nurture account", tone: "wait" },
  low_fit: { label: "Low ICP fit", tone: "stop" },
  insufficient: { label: "Insufficient evidence", tone: "stop" },
};
const OBSERVED = new Set(["verified", "provider", "user", "source"]);

/** "2026-03", "Mar 2026", "2026-03-14" -> ms, or null. */
export function parseWhen(s) {
  if (!s) return null;
  const t = String(s).trim();
  let m = t.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +(m[3] || 15));
  m = t.match(/^([A-Za-z]{3,9})\.?\s+(\d{4})$/);
  if (m) { const i = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(m[1].slice(0, 3).toLowerCase()); if (i >= 0) return Date.UTC(+m[2], i, 15); }
  m = t.match(/^(\d{4})$/);
  if (m) return Date.UTC(+m[1], 6, 1);
  return null;
}

export function recency(when, now) {
  const t = parseWhen(when);
  if (t == null) return 0.35;
  const days = (now - t) / 86400000;
  return days <= 90 ? 1 : days <= 180 ? 0.7 : days <= 365 ? 0.4 : 0.1;
}

/**
 * @param {{assessments:[{criterion, assessment, evidenceType}], signals:[{type, observed, when, evidenceType}]|null}} input
 * @param {{criteria:[{name, weight}], intentWeights?:{type:number}}} pb
 */
export function scoreAccount(input, pb, now = Date.now()) {
  const crit = Array.isArray(pb && pb.criteria) && pb.criteria.length ? pb.criteria : [];
  const byName = new Map((input.assessments || []).map((a) => [String(a.criterion).toLowerCase().trim(), a]));
  let totalW = 0, knownW = 0, got = 0, cov = 0;
  const rows = crit.map((c) => {
    const w = Math.max(0, Number(c.weight) || 1);
    const a = byName.get(String(c.name).toLowerCase().trim());
    const assessment = a && ASSESS[a.assessment] !== undefined ? a.assessment : "unknown";
    const val = ASSESS[assessment];
    const evidenceType = assessment === "unknown" ? "unknown" : (a && EVIDENCE_QUALITY[a.evidenceType] !== undefined ? a.evidenceType : "inference");
    totalW += w;
    if (val !== null) { knownW += w; got += w * val; }
    cov += w * EVIDENCE_QUALITY[evidenceType];
    return { name: c.name, weight: w, assessment, value: val, evidenceType, missing: val === null, rationale: a ? a.rationale || "" : "", evidence: a ? a.evidence || [] : [] };
  });
  const coverage = totalW ? Math.round((cov / totalW) * 100) : 0;
  const fit = totalW && knownW / totalW >= 0.5 ? Math.round((got / knownW) * 100) : null;

  let intent = null;
  const sig = [];
  if (Array.isArray(input.signals)) {
    const wmap = Object.assign({}, Object.fromEntries(INTENT_TYPES.map((t) => [t.v, t.w])), (pb && pb.intentWeights) || {});
    let miss = 1;
    for (const s of input.signals) {
      const type = wmap[s.type] !== undefined ? s.type : "other";
      const observed = Boolean(s.observed) && OBSERVED.has(s.evidenceType);
      const p = Math.min(0.95, wmap[type] * recency(s.when, now) * (observed ? 1 : 0.25));
      miss *= 1 - p;
      sig.push(Object.assign({}, s, { type, observed, points: Math.round(p * 100) }));
    }
    intent = Math.round((1 - miss) * 100);
  }
  return { fit, intent, coverage, criteria: rows, signals: sig, recommendation: recommend(fit, intent, coverage, rows) };
}

export function recommend(fit, intent, coverage, rows = []) {
  const missing = rows.filter((r) => r.missing).map((r) => r.name);
  const why = (s) => s;
  if (fit == null || coverage < 40) return { key: "insufficient", ...RECS.insufficient, why: why(missing.length ? `Not enough evidence yet. Missing: ${missing.slice(0, 4).join(", ")}.` : "Not enough evidence to score this account.") };
  if (fit < 45) return { key: "low_fit", ...RECS.low_fit, why: `ICP fit is ${fit}.` };
  if (fit >= 70 && coverage >= 60 && intent != null && intent >= 40) return { key: "prioritize", ...RECS.prioritize, why: `Strong fit (${fit}) with observed buying signals (${intent}) and solid evidence (${coverage}).` };
  if (coverage < 60) return { key: "research", ...RECS.research, why: `Fit looks ${fit >= 70 ? "strong" : "possible"}, but evidence coverage is only ${coverage}.${missing.length ? ` Check: ${missing.slice(0, 3).join(", ")}.` : ""}` };
  if (intent == null || intent < 40) return { key: "nurture", ...RECS.nurture, why: `Fit is ${fit} but there are few recent buying signals.` };
  return { key: "research", ...RECS.research, why: `Moderate fit (${fit}) with some signals. Confirm the gaps before outreach.` };
}

export const tierOfFit = (fit) => (fit == null ? "" : fit >= 75 ? "A" : fit >= 50 ? "B" : "C");

/** Signature of the criteria a research run was scored against; a change means re-research. */
export const criteriaSignature = (crit) => (crit || []).map((c) => String(c.name).toLowerCase().trim()).sort().join("|");

export function freshness(researchedAt, crit, researchedSig, now = Date.now(), maxDays = 30) {
  if (!researchedAt) return { state: "none", label: "Not researched" };
  const days = Math.floor((now - researchedAt) / 86400000);
  if (researchedSig && crit && researchedSig !== criteriaSignature(crit)) return { state: "criteria_changed", days, label: "Playbook criteria changed since this research. Refresh it." };
  if (days > maxDays) return { state: "stale", days, label: `Researched ${days} days ago. Refresh before outreach.` };
  return { state: "fresh", days, label: days === 0 ? "Researched today" : `Researched ${days} day${days === 1 ? "" : "s"} ago` };
}

/** Batch rows use the same engine as full research. */
export function scoreBatchItem(o, pb, rowId) {
  const basis = (b) => (b === "website" ? "source" : b === "notes" ? "user" : "inference");
  const assessments = (Array.isArray(o.criteria) ? o.criteria : []).map((c) => ({ criterion: String((c && c.criterion) || ""), assessment: ASSESS[c && c.assessment] !== undefined ? c.assessment : "unknown", evidenceType: basis(c && c.basis), rationale: String((c && c.why) || "").slice(0, 200) }));
  const signals = (Array.isArray(o.signals) ? o.signals : []).slice(0, 6).map((s) => ({ type: String((s && s.type) || "other"), description: String((s && s.description) || "").slice(0, 200), when: String((s && s.when) || ""), observed: Boolean(s && s.observed), evidenceType: basis(s && s.basis) }));
  const scores = scoreAccount({ assessments, signals }, pb);
  const str = (v, n) => String(v == null ? "" : v).slice(0, n);
  return {
    row_id: String(rowId), one_liner: str(o.one_liner, 160), pain_hypothesis: str(o.pain_hypothesis, 200), target_title: str(o.target_title, 100),
    opener: o.opener_basis === "inference" ? "" : str(o.opener, 300), subject: str(o.subject, 80),
    assessments, signals, fit_score: scores.fit, intent: scores.intent, coverage: scores.coverage, recommendation: scores.recommendation.key, tier: tierOfFit(scores.fit),
  };
}
