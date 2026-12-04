import test from "node:test";
import assert from "node:assert/strict";
import { buildOutreachPrompt, validateOutreach, usableClaims, ASSETS } from "../lib/outreach.js";
import outreachApi from "../api/outreach.js";
import { resetLimits } from "../lib/guard.js";
import { fakeReq, fakeRes, scriptedFetch } from "./helpers.mjs";

const brief = { claims: [{ id: "C1", text: "Opened a second ballroom", status: "verified" }, { id: "C2", text: "Probably uses Excel", status: "inference" }, { id: "C3", text: "Hiring a coordinator", status: "user" }], pains: [{ pain: "Manual seating", basis: "hypothesis" }] };

test("all ten asset types", () => {
  assert.equal(ASSETS.length, 10);
  for (const v of ["cold_email", "follow_up", "linkedin", "call_script", "discovery", "demo_script", "objections", "meeting_brief", "value_prop", "proposal"]) assert.ok(ASSETS.some((a) => a.v === v), v);
});

test("prompt only offers supported claims and forbids familiarity without history", () => {
  assert.deepEqual(usableClaims(brief).map((c) => c.id), ["C1", "C3"]);
  const p = buildOutreachPrompt({ pb: { product: "Seatwise" }, account: { company: "Jade" }, brief, contact: { name: "Amy" }, type: "cold_email", tone: "Warm", length: "Short", variants: 2, history: [] });
  assert.match(p, /C1: Opened a second ballroom/);
  assert.doesNotMatch(p, /Probably uses Excel/);
  assert.match(p, /Never imply you've met/);
  assert.match(p, /hypothesis, don't present as fact/);
});

test("drafts citing unverified claims or implying past contact are blocked", () => {
  const out = { variants: [
    { label: "A", subject: "new ballroom", body: "Hi Amy, with the second ballroom open...", claim_ids: ["C1"] },
    { label: "B", subject: "x", body: "Great chatting with you last week. Since you use Excel...", claim_ids: ["C2"] },
    { label: "C", subject: "y", body: "I hope this finds you well. Email me at me@x.com", claim_ids: ["C9"] },
  ] };
  const v = validateOutreach(out, { brief, history: [], type: "cold_email", length: "Short", allowedEmails: [] });
  assert.equal(v[0].blocked, false); assert.equal(v[0].personalized, true);
  assert.equal(v[1].blocked, true);
  assert.ok(v[1].issues.some((i) => /unverified/.test(i.text)) && v[1].issues.some((i) => /past conversation/.test(i.text)));
  assert.equal(v[2].blocked, true);
  assert.ok(v[2].body.includes("[email removed]"));
  assert.ok(v[2].issues.some((i) => /banned/.test(i.text)));
  const met = validateOutreach({ variants: [{ body: "Great chatting with you yesterday.", claim_ids: [] }] }, { brief, history: [{ type: "Call" }], type: "follow_up", length: "Short" });
  assert.equal(met[0].blocked, false, "a logged call allows referring to it");
});

test("API returns checked variants", async () => {
  const env = { ...process.env }; process.env.ANTHROPIC_API_KEY = "k";
  const real = globalThis.fetch;
  globalThis.fetch = scriptedFetch(async () => ({ json: { content: [{ type: "text", text: JSON.stringify({ variants: [{ label: "A", subject: "s", body: "Hi Amy, saw the second ballroom.", claim_ids: ["C1"] }, { label: "B", subject: "s", body: "As we discussed, ...", claim_ids: [] }] }) }] } }));
  const res = fakeRes();
  await outreachApi(fakeReq({ type: "cold_email", account: { company: "Jade" }, brief, history: [] }), res);
  globalThis.fetch = real; process.env = env; resetLimits();
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.variants.length, 2);
  assert.equal(res.body.variants[1].blocked, true);
});
