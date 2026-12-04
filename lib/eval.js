// Evaluation: compare research output with manually verified reference data, and summarize reviews.
// Shared by the page and scripts/eval.mjs (inlined; no imports). Synthetic data is always labeled.

export const VERDICTS = ["correct", "incorrect", "unsupported", "unknown"];
export const EVAL_FIELDS = ["identity", "industry", "location", "employees", "funding"];

const evNorm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const evWords = (s) => evNorm(s).split(" ").filter((w) => w.length > 2 && !["inc", "llc", "the", "and", "company", "group", "united", "states"].includes(w));
const evDom = (s) => String(s || "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0];

/** Pull comparable fields out of a research brief (v3) plus the input website. */
export function extract(brief, website) {
  const c = (brief && brief.company) || {};
  const nums = String(c.size_signal || "").replace(/,/g, "").match(/\d+/g);
  const fundingClaim = ((brief && brief.claims) || []).find((x) => /\b(seed|series [a-z]|raised|funding|ipo|private equity)\b/i.test(x.text));
  return { name: c.name || "", domain: evDom(website || c.website), industry: c.segment || "", location: c.location || "", employees: nums ? nums.map(Number) : [], funding: fundingClaim ? fundingClaim.text : "", fundingStatus: fundingClaim ? fundingClaim.status : null };
}

const REGION = { alabama: "al", alaska: "ak", arizona: "az", arkansas: "ar", california: "ca", colorado: "co", connecticut: "ct", delaware: "de", florida: "fl", georgia: "ga", hawaii: "hi", idaho: "id", illinois: "il", indiana: "in", iowa: "ia", kansas: "ks", kentucky: "ky", louisiana: "la", maine: "me", maryland: "md", massachusetts: "ma", michigan: "mi", minnesota: "mn", mississippi: "ms", missouri: "mo", montana: "mt", nebraska: "ne", nevada: "nv", "new hampshire": "nh", "new jersey": "nj", "new mexico": "nm", "new york": "ny", "north carolina": "nc", "north dakota": "nd", ohio: "oh", oklahoma: "ok", oregon: "or", pennsylvania: "pa", "rhode island": "ri", "south carolina": "sc", "south dakota": "sd", tennessee: "tn", texas: "tx", utah: "ut", vermont: "vt", virginia: "va", washington: "wa", "west virginia": "wv", wisconsin: "wi", wyoming: "wy", ontario: "on", quebec: "qc", "british columbia": "bc", alberta: "ab" };
/** City must match; the region matches by full name or postal abbreviation when both sides give one. */
function sameLocation(ref, got) {
  const [rc, rr] = String(ref).split(",").map((x) => evNorm(x)), [gc, gr] = String(got).split(",").map((x) => evNorm(x));
  if (!rc || !gc || rc !== gc) return false;
  if (!rr || !gr) return true;
  const ab = (x) => REGION[x] || x;
  return ab(rr) === ab(gr);
}

/** Automatic first-pass verdicts. A person confirms or overrides them in the review screen. */
export function autoVerdicts(ref, got) {
  const v = {};
  v.identity = !got.domain ? "unknown" : evDom(ref.domain) === got.domain && (!ref.name || evWords(ref.name).some((w) => evNorm(got.name).includes(w))) ? "correct" : "incorrect";
  v.industry = !got.industry ? "unknown" : !ref.industry ? "unknown" : evWords(ref.industry).some((w) => evNorm(got.industry).includes(w)) || evWords(got.industry).some((w) => evNorm(ref.industry).includes(w)) ? "correct" : "incorrect";
  v.location = !got.location ? "unknown" : !ref.location ? "unknown" : sameLocation(ref.location, got.location) ? "correct" : "incorrect";
  if (!got.employees.length || !ref.employees) v.employees = "unknown";
  else { const n = Math.max(...got.employees), lo = (ref.employees.min || 0) * 0.75, hi = (ref.employees.max || ref.employees.min || 0) * 1.25; v.employees = n >= lo && n <= hi ? "correct" : "incorrect"; }
  if (!got.funding) v.funding = ref.funding && ref.funding.stage ? "unknown" : "correct";
  else if (got.fundingStatus && !["verified", "provider", "user"].includes(got.fundingStatus)) v.funding = "unsupported";
  else v.funding = ref.funding && ref.funding.stage && evNorm(got.funding).includes(evNorm(ref.funding.stage)) ? "correct" : "incorrect";
  return v;
}

/** Citation quality from the validated claims of one brief. */
export function citationStats(brief) {
  const claims = (brief && brief.claims) || [];
  const ev = claims.flatMap((c) => c.evidence || []);
  const facts = claims.filter((c) => c.type === "fact");
  return { claims: claims.length, evidence: ev.length, matched: ev.filter((e) => e.matched).length, citationAccuracy: ev.length ? ev.filter((e) => e.matched).length / ev.length : null, unsupportedRate: facts.length ? facts.filter((c) => !["verified", "provider", "user", "conflicting"].includes(c.status)).length / facts.length : null };
}

/** records: [{dataset, isSynthetic, taskId, method, field, verdict, researchSeconds, reviewSeconds, manualSeconds, costUsd, failure}] */
export function summarizeEval(records) {
  const scored = records.filter((r) => r.verdict && r.field !== "_run");
  const tasks = new Set(records.map((r) => r.taskId));
  const by = (v) => scored.filter((r) => r.verdict === v).length;
  const decided = scored.filter((r) => r.verdict !== "unknown").length;
  const runs = records.filter((r) => r.field === "_run");
  const avg = (k, list = runs) => { const xs = list.map((r) => Number(r[k])).filter((x) => Number.isFinite(x) && x > 0); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; };
  const perField = EVAL_FIELDS.map((f) => { const xs = scored.filter((r) => r.field === f); const d = xs.filter((r) => r.verdict !== "unknown").length; return { field: f, n: xs.length, accuracy: d ? xs.filter((r) => r.verdict === "correct").length / d : null, unknown: xs.filter((r) => r.verdict === "unknown").length }; });
  const ai = runs.filter((r) => r.method !== "manual"), manual = runs.filter((r) => r.method === "manual");
  const aiTime = avg("researchSeconds", ai) != null ? avg("researchSeconds", ai) + (avg("reviewSeconds", ai) || 0) : null;
  const manualTime = avg("manualSeconds", manual) ?? avg("manualSeconds", ai);
  const failures = {};
  for (const r of runs) if (r.failure) failures[r.failure] = (failures[r.failure] || 0) + 1;
  return {
    sampleSize: tasks.size, reviewedFields: scored.length, synthetic: records.some((r) => r.isSynthetic), mixed: records.some((r) => r.isSynthetic) && records.some((r) => !r.isSynthetic),
    accuracy: decided ? by("correct") / decided : null, unsupportedRate: scored.length ? by("unsupported") / scored.length : null, unknownRate: scored.length ? by("unknown") / scored.length : null,
    citationAccuracy: avg("citationAccuracy"), claimUnsupportedRate: avg("unsupportedRate"), evidenceCoverage: avg("coverage"),
    avgResearchSeconds: avg("researchSeconds", ai), avgReviewSeconds: avg("reviewSeconds", ai), avgManualSeconds: manualTime,
    measuredTimeSavedSeconds: aiTime != null && manualTime != null ? manualTime - aiTime : null,
    costPerAccount: avg("costUsd", ai), successRate: runs.length ? runs.filter((r) => !r.failure).length / runs.length : null,
    fitSpread: fitSpread(runs), perField, failures,
  };
}

/** ICP scoring consistency: average spread of fit across repeated runs of the same task. */
function fitSpread(runs) {
  const m = new Map();
  for (const r of runs) if (Number.isFinite(Number(r.fit))) { if (!m.has(r.taskId)) m.set(r.taskId, []); m.get(r.taskId).push(Number(r.fit)); }
  const spreads = [...m.values()].filter((x) => x.length > 1).map((x) => Math.max(...x) - Math.min(...x));
  return spreads.length ? { tasksWithRepeats: spreads.length, avgSpread: spreads.reduce((a, b) => a + b, 0) / spreads.length } : null;
}

export function reportMarkdown(summary, meta) {
  const pct = (x) => (x == null ? "n/a" : (x * 100).toFixed(1) + "%");
  const sec = (x) => (x == null ? "n/a" : Math.round(x) + " s");
  return [`# Evaluation report: ${meta.dataset}`, "", summary.synthetic ? "> **SYNTHETIC DATA.** These numbers come from fictional companies and simulated or development runs. They are not real-world performance." : "> Real tasks with manually verified reference data.", "", `Generated ${meta.at}. Model: ${meta.model || "unknown"}.`, "",
    "| Metric | Value |", "|---|---|", `| Tasks (sample size) | ${summary.sampleSize} |`, `| Reviewed fields | ${summary.reviewedFields} |`, `| Field accuracy (excluding unknown) | ${pct(summary.accuracy)} |`, `| Unsupported answers | ${pct(summary.unsupportedRate)} |`, `| Citation accuracy (quotes found in sources) | ${pct(summary.citationAccuracy)} |`, `| Unsupported claim rate | ${pct(summary.claimUnsupportedRate)} |`, `| Evidence coverage | ${summary.evidenceCoverage == null ? "n/a" : Math.round(summary.evidenceCoverage)} |`, `| AI research time | ${sec(summary.avgResearchSeconds)} |`, `| Human review time | ${sec(summary.avgReviewSeconds)} |`, `| Manual research time | ${sec(summary.avgManualSeconds)} |`, `| Time saved per account (manual − AI − review) | ${sec(summary.measuredTimeSavedSeconds)} |`, `| Cost per account | ${summary.costPerAccount == null ? "unpriced" : "$" + summary.costPerAccount.toFixed(4)} |`, `| Run success rate | ${pct(summary.successRate)} |`, "",
    "## By field", "", "| Field | Reviewed | Accuracy | Unknown |", "|---|---|---|---|", ...summary.perField.map((f) => `| ${f.field} | ${f.n} | ${pct(f.accuracy)} | ${f.unknown} |`), "",
    Object.keys(summary.failures).length ? "## Failures\n\n" + Object.entries(summary.failures).map(([k, v]) => `- ${k}: ${v}`).join("\n") : "No failed runs.", "",
    summary.sampleSize < 30 ? `_Sample size ${summary.sampleSize} is small. Treat these numbers as directional._` : ""].join("\n");
}
