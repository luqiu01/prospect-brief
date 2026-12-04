import test from "node:test";
import assert from "node:assert/strict";
import { buildBriefPrompt, buildBatchPrompt, extractJson, normalizeBrief, computeFit, tierOf, DEFAULT_PROFILE } from "../lib/prompt.js";

test("extractJson reads bare, fenced and wrapped JSON", () => {
  assert.deepEqual(extractJson('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJson('Here:\n```json\n{"a":2}\n```'), { a: 2 });
  assert.deepEqual(extractJson('Sure. [1,2] done'), [1, 2]);
  assert.throws(() => extractJson("no json"));
});

test("normalizeBrief fills every field and clamps scores", () => {
  const b = normalizeBrief({ scorecard: [{ criterion: "x", score: 9, source: "made-up" }, { criterion: "y", score: null }], sequence: [{ channel: "fax" }] });
  assert.equal(b.scorecard[0].score, 5);
  assert.equal(b.scorecard[0].source, "inferred");
  assert.equal(b.scorecard[1].score, null);
  assert.equal(b.sequence[0].channel, "email");
  assert.deepEqual(b.call.discovery, []);
});

test("computeFit weights criteria and treats unknown as 2/5", () => {
  const crit = [{ name: "A", weight: 3 }, { name: "B", weight: 1 }];
  assert.equal(computeFit([{ criterion: "A", score: 5 }, { criterion: "B", score: 0 }], crit), 75);
  assert.equal(computeFit([{ criterion: "A", score: null }], crit), 40);
  assert.equal(tierOf(75), "A"); assert.equal(tierOf(50), "B"); assert.equal(tierOf(49), "C"); assert.equal(tierOf(null), "");
});

test("prompts carry the evidence and writing rules", () => {
  const p = buildBriefPrompt(DEFAULT_PROFILE, { company: "X", notes: "n" });
  assert.match(p, /Never invent people's names/);
  assert.match(p, /No em dashes/);
  const q = buildBatchPrompt(DEFAULT_PROFILE, [{ row_id: "1", company: "X" }]);
  assert.match(q, /row_id: 1/);
});
