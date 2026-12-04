// Reproducible evaluation report.
//   node scripts/eval-report.mjs --dataset eval/datasets/synthetic-dev.json [--records reviews.json] [--out eval/reports/x.md]
// --records takes reviewed records exported from the Evaluation page (JSON array). Without it, a synthetic
// dataset is scored from its simulated outputs with automatic verdicts, and the report says so.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { extract, autoVerdicts, citationStats, summarizeEval, reportMarkdown, EVAL_FIELDS } from "../lib/eval.js";

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const ds = JSON.parse(readFileSync(arg("--dataset") || "eval/datasets/synthetic-dev.json", "utf8"));
let records, note;
if (arg("--records")) { records = JSON.parse(readFileSync(arg("--records"), "utf8")).filter((r) => r.dataset === ds.name); note = "Human-reviewed records."; }
else {
  if (!ds.synthetic || !ds.simulatedOutputs) { console.error("Real datasets need --records exported from the Evaluation page."); process.exit(1); }
  note = "Automatic verdicts on simulated outputs. Not human-reviewed, not model output, not real-world performance.";
  records = [];
  for (const t of ds.tasks) {
    const o = ds.simulatedOutputs[t.id], base = { dataset: ds.name, isSynthetic: true, taskId: t.id, method: "ai" };
    if (!o || o.failure) { records.push(Object.assign({ field: "_run", failure: (o && o.failure) || "missing", researchSeconds: o && o.researchSeconds }, base)); continue; }
    const v = autoVerdicts(t.reference, extract(o, t.website)), cs = citationStats(o);
    for (const f of EVAL_FIELDS) records.push(Object.assign({ field: f, verdict: v[f] }, base));
    records.push(Object.assign({ field: "_run", researchSeconds: o.researchSeconds, manualSeconds: t.manualMinutes != null ? t.manualMinutes * 60 : null, citationAccuracy: cs.citationAccuracy, unsupportedRate: cs.unsupportedRate, coverage: o.coverage, fit: o.fit, costUsd: o.costUsd }, base));
  }
}
const md = reportMarkdown(summarizeEval(records), { dataset: ds.name, at: process.env.REPORT_DATE || new Date().toISOString().slice(0, 10) }) + `\n\n_${note}_\n`;
const out = arg("--out") || `eval/reports/${ds.name}.md`;
mkdirSync(out.replace(/\/[^/]+$/, ""), { recursive: true });
writeFileSync(out, md);
console.log(`Wrote ${out}`);
