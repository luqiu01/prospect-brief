import test from "node:test";
import assert from "node:assert/strict";
import { scoreAccount, recommend, recency, parseWhen, freshness, criteriaSignature, scoreBatchItem } from "../lib/scoring.js";

const PB = { criteria: [{ name: "A", weight: 3 }, { name: "B", weight: 2 }, { name: "C", weight: 1 }] };
const NOW = Date.UTC(2026, 11, 2);

test("unknown criteria are left out of fit, never scored as a match", () => {
  const s = scoreAccount({ assessments: [{ criterion: "A", assessment: "strong", evidenceType: "verified" }, { criterion: "B", assessment: "unknown" }, { criterion: "C", assessment: "unknown" }], signals: [] }, PB, NOW);
  assert.equal(s.fit, 100, "fit over known criteria only (A = 3 of 6 weight)");
  assert.equal(s.coverage, 50);
  assert.equal(s.recommendation.key, "research", "high fit with thin evidence is not prioritized");
});

test("insufficient evidence when under half the weight is known", () => {
  const s = scoreAccount({ assessments: [{ criterion: "B", assessment: "strong", evidenceType: "verified" }], signals: null }, PB, NOW);
  assert.equal(s.fit, null);
  assert.equal(s.intent, null);
  assert.equal(s.recommendation.key, "insufficient");
});

test("evidence quality drives coverage; inference counts little", () => {
  const all = (et) => scoreAccount({ assessments: ["A", "B", "C"].map((c) => ({ criterion: c, assessment: "strong", evidenceType: et })), signals: [] }, PB, NOW);
  assert.equal(all("verified").coverage, 100);
  assert.equal(all("provider").coverage, 90);
  assert.equal(all("inference").coverage, 30);
  assert.equal(all("inference").recommendation.key, "insufficient");
});

test("intent: observed, recent signals count; inferred ones count a quarter; deterministic", () => {
  const base = { assessments: ["A", "B", "C"].map((c) => ({ criterion: c, assessment: "strong", evidenceType: "verified" })) };
  const obs = scoreAccount(Object.assign({ signals: [{ type: "funding", when: "2026-10", observed: true, evidenceType: "verified" }, { type: "hiring", when: "2026-11-01", observed: true, evidenceType: "verified" }] }, base), PB, NOW);
  assert.equal(obs.intent, Math.round((1 - (1 - 0.35) * (1 - 0.3)) * 100));
  assert.equal(obs.recommendation.key, "prioritize");
  const inf = scoreAccount(Object.assign({ signals: [{ type: "funding", when: "2026-10", observed: true, evidenceType: "inference" }] }, base), PB, NOW);
  assert.equal(inf.signals[0].observed, false, "an AI inference can't be an observed signal");
  assert.equal(inf.intent, Math.round(0.35 * 0.25 * 100));
  assert.equal(inf.recommendation.key, "nurture");
  const again = scoreAccount(Object.assign({ signals: [{ type: "funding", when: "2026-10", observed: true, evidenceType: "verified" }, { type: "hiring", when: "2026-11-01", observed: true, evidenceType: "verified" }] }, base), PB, NOW);
  assert.deepEqual(again, obs);
});

test("weights change the score immediately", () => {
  const input = { assessments: [{ criterion: "A", assessment: "strong", evidenceType: "verified" }, { criterion: "B", assessment: "no_match", evidenceType: "verified" }, { criterion: "C", assessment: "partial", evidenceType: "verified" }], signals: [] };
  const a = scoreAccount(input, PB, NOW).fit;
  const b = scoreAccount(input, { criteria: [{ name: "A", weight: 1 }, { name: "B", weight: 3 }, { name: "C", weight: 1 }] }, NOW).fit;
  assert.ok(a > b);
});

test("low fit and recency rules", () => {
  assert.equal(recommend(30, 90, 90).key, "low_fit");
  assert.equal(recency("2026-11", NOW), 1);
  assert.equal(recency("2025-01", NOW), 0.1);
  assert.equal(recency("", NOW), 0.35);
  assert.equal(parseWhen("Mar 2026"), Date.UTC(2026, 2, 15));
});

test("freshness flags old research and changed criteria", () => {
  const sig = criteriaSignature(PB.criteria);
  assert.equal(freshness(NOW - 2 * 864e5, PB.criteria, sig, NOW).state, "fresh");
  assert.equal(freshness(NOW - 40 * 864e5, PB.criteria, sig, NOW).state, "stale");
  assert.equal(freshness(NOW, [{ name: "Z" }], sig, NOW).state, "criteria_changed");
});

test("batch rows use the same engine", () => {
  const o = { criteria: [{ criterion: "A", assessment: "strong", basis: "website" }, { criterion: "B", assessment: "strong", basis: "notes" }], signals: [{ type: "funding", when: "2026-11", observed: true, basis: "website" }], opener: "x", opener_basis: "website" };
  const r = scoreBatchItem(o, PB, "1");
  const s = scoreAccount({ assessments: [{ criterion: "A", assessment: "strong", evidenceType: "source" }, { criterion: "B", assessment: "strong", evidenceType: "user" }], signals: [{ type: "funding", when: "2026-11", observed: true, evidenceType: "source" }] }, PB);
  assert.equal(r.fit_score, s.fit); assert.equal(r.coverage, s.coverage); assert.equal(r.intent, s.intent);
});
