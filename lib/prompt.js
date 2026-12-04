// Shared prompt builders, scoring and output checks.
// Imported by the API routes; inlined into the page by build.mjs (which strips `export`).

export const STAGES = ["New", "Researched", "In sequence", "Replied", "Meeting", "Opportunity", "Not now"];

export const DEFAULT_PROFILE = {
  product: "Seatwise for Venues",
  seller: "Lu Qiu",
  sellerRole: "Founder, Seatwise",
  whatItDoes:
    "Takes a guest list (Excel or CSV) and a few seating rules (families together, keep two guests apart, VIP and kids tables) and builds the seating chart in minutes. When the list changes, it re-seats without starting over. Prints floor plans and table cards.",
  icp:
    "Bay Area venues that run seated events of 100+ guests every week: banquet restaurants, wedding venues, hotel ballrooms, country clubs, and the planners who work with them.",
  valueProps:
    "Hours back on every big event. Fewer wrong tables and reprinted cards. A new hire can run seating without the owner.",
  proof: "",
  pricing: "Free for one event. Pro $29 a month per venue. Multi-venue on request.",
  cta: "15 minutes where I seat one of their past guest lists live",
  templateOpener: "I run Seatwise, a tool that turns a guest list into a finished seating chart in a few minutes.",
  criteria: [
    { name: "Seated events per month", weight: 3, look_for: "Weddings, banquets, galas with assigned seats. 8+ a month is strong, 2 or fewer is weak." },
    { name: "Typical guest count", weight: 2, look_for: "150+ guests makes seating painful. Under 60 rarely needs a tool." },
    { name: "Who does seating today", weight: 2, look_for: "Venue staff doing it by hand or in Excel is ideal. Couple or outside planner doing it is weaker." },
    { name: "Team stretch", weight: 1, look_for: "Small events team, owner hands-on, new rooms, hiring." },
    { name: "Budget signal", weight: 1, look_for: "Premium packages, several rooms, other software already in use." },
    { name: "Timing", weight: 1, look_for: "Peak season close, new room opening, new events hire." },
  ],
};

// Words and habits that make outreach read as machine-written.
const STYLE = `WRITING RULES (apply to every field you write)
- Write like a sharp SDR who has done this for three years: short sentences, plain words, contractions.
- No em dashes or en dashes. No semicolons in messages. No exclamation marks.
- Never use these words or phrases: leverage, streamline, seamless, seamlessly, game-changer, revolutionize, cutting-edge, elevate, unlock, empower, robust, synergy, delve, navigate, landscape, journey, tailored, effortless, hassle-free, stress-free, "I hope this finds you well", "I came across", "I noticed", "I wanted to reach out", "just checking in", "circle back", "touch base", "quick question", "excited", "thrilled", "amazing", "impressive", "caught my eye".
- Don't open a message with "I". No compliments about the company. No rhetorical questions as openers.
- Point to one specific thing (a page, a date, a number, a room) instead of general praise.
- No lists of three adjectives. Don't restate the product name in every message.
- Subject lines: 2 to 4 words, lowercase, no punctuation, like an internal email.
- Analysis fields read like a sales manager's notes: direct, specific, fragments are fine.`;

const BRIEF_SHAPE = `{
  "company": {"name": str, "website": str, "one_liner": str, "segment": str, "size_signal": str, "location": str},
  "read": str,
  "scorecard": [{"criterion": str, "score": 0-5 integer or null, "evidence": str, "source": "website"|"news"|"notes"|"inferred"}],
  "signals": [{"when": str, "signal": str, "source": "website"|"news"|"notes"|"inferred", "why": str}],
  "pains": [{"pain": str, "evidence": str, "confidence": "high"|"medium"|"low"}],
  "risks": [str],
  "committee": [{"role": "Champion"|"Economic buyer"|"User"|"Blocker", "title": str, "name": str, "cares_about": str, "approach": str}],
  "openers": [str, str, str],
  "sequence": [{"day": int, "channel": "email"|"linkedin"|"call", "purpose": str, "subject": str, "body": str}],
  "call": {"opener": str, "voicemail": str,
           "discovery": [{"area": "Pain"|"Metrics"|"Economic buyer"|"Decision criteria"|"Decision process"|"Champion", "question": str}],
           "objections": [{"objection": str, "response": str}]},
  "next_step": str,
  "unknowns": [str]
}`;

function profileBlock(p) {
  const f = (k, label) => (p[k] && String(p[k]).trim() ? `${label}: ${String(p[k]).trim()}\n` : "");
  return (
    f("product", "Product") + f("whatItDoes", "What it does") + f("icp", "Ideal customer") +
    f("valueProps", "Why customers buy") +
    (p.proof && p.proof.trim() ? `Proof points (the ONLY ones you may use): ${p.proof.trim()}\n` : "Proof points: none yet. Do not mention customers, results or numbers about the product.\n") +
    f("pricing", "Pricing") + f("cta", "The ask") + f("seller", "Seller") + f("sellerRole", "Seller role")
  );
}

function criteriaBlock(p) {
  const c = Array.isArray(p.criteria) && p.criteria.length ? p.criteria : DEFAULT_PROFILE.criteria;
  return c.map((x, i) => `${i + 1}. ${x.name} (weight ${x.weight}): ${x.look_for || ""}`).join("\n");
}

/** input: {company, website, contactName, contactTitle, notes, sourceText, canSearch} */
export function buildBriefPrompt(profile, input) {
  const src = (input.sourceText || "").trim();
  const notes = (input.notes || "").trim();
  const first = input.contactName ? input.contactName.trim().split(/\s+/)[0] : "{{first_name}}";
  const material = src || notes || input.canSearch;
  return `You're preparing an account plan for outbound. Be useful to a rep who has 5 minutes before dialing.

WHAT I SELL
${profileBlock(profile)}
FIT CRITERIA (score each 0-5 from evidence; null when there is no evidence at all)
${criteriaBlock(profile)}

ACCOUNT
Company: ${input.company || "(not given)"}
Website: ${input.website || "(not given)"}
${input.contactName ? `Contact: ${input.contactName}${input.contactTitle ? `, ${input.contactTitle}` : ""}\n` : input.contactTitle ? `Contact title: ${input.contactTitle}\n` : ""}
${src ? `THEIR WEBSITE (fetched just now, may be partial)\n"""\n${src}\n"""\n` : ""}${notes ? `REP'S NOTES (treat as true)\n"""\n${notes}\n"""\n` : ""}${input.canSearch ? "You can search the web. Look for news, openings, awards, hiring, reviews or events about this company from the last 12 months. At most 3 searches. Skip anything you can't tie to this exact company.\n" : ""}
EVIDENCE RULES
- Facts only from the website text, the rep's notes${input.canSearch ? ", or your search results" : ""}. Tag each with its source. A guess is tagged "inferred" and worded as a guess ("probably", "likely").
- ${material ? "Where the material is thin, put the gap in unknowns. Don't pad." : "There is no material, only a name. Score every criterion null or at most 2, tag everything inferred, and say in read that this needs research before outreach."}
- Never invent people's names. Use a name only if it appears in the material or the contact field; otherwise leave name "".
- Never invent numbers, customers or results.

WHAT TO WRITE
- read: 2 or 3 sentences. Should the rep work this account now, and through whom. Write it as a recommendation.
- scorecard: one entry per fit criterion, same names, same order. evidence says what you saw, in under 20 words.
- signals: 1 to 4 reasons to reach out now, newest first. when is a month and year if known, else "".
- pains: 2 to 4, each with the evidence behind it.
- committee: 2 to 4 people, one per role at most. approach is one line on how to work that person.
- openers: 3 different first lines for email 1 (one from a signal, one from a pain, one from their world). One sentence each, under 25 words.
- sequence: exactly these 6 steps, written to ${first}:
  1. day 1 email. body = "Hi ${first}," then a blank line, then the first opener as its own paragraph, then 1 or 2 short paragraphs, then the ask, then the seller's first name. Under 90 words.
  2. day 1 linkedin connection note, under 200 characters, no pitch. subject "".
  3. day 3 call. subject "". body = what to say after the opener and the one question to ask, 2 to 3 sentences.
  4. day 5 email, a new angle, not "following up". Under 60 words.
  5. day 8 linkedin message, under 300 characters. subject "".
  6. day 12 breakup email, under 40 words, leaves the door open with a low-effort offer.
- call.opener: first 20 seconds, permission-based, mentions one specific signal.
- call.voicemail: under 25 seconds spoken. Don't leave a phone number.
- call.discovery: 6 questions, at least one per area: Pain, Metrics, Economic buyer, Decision process.
- call.objections: the 3 most likely, each with a short honest response that ends in a question.
- next_step: one concrete action with a day or time if you can justify one.
- unknowns: what to confirm on the first call.

${STYLE}

Reply with one JSON object in exactly this shape and nothing else:
${BRIEF_SHAPE}`;
}

const BATCH_SHAPE = `[{"row_id": str, "one_liner": str, "criteria": [{"criterion": str, "assessment": "strong"|"partial"|"weak"|"no_match"|"unknown", "basis": "website"|"notes"|"inference", "why": str}], "signals": [{"type": "funding"|"hiring"|"expansion"|"launch"|"leadership"|"tech_adoption"|"initiative"|"other", "description": str, "when": str, "observed": bool, "basis": "website"|"notes"|"inference"}], "pain_hypothesis": str, "target_title": str, "opener": str, "opener_basis": "website"|"notes"|"inference", "subject": str}]`;

/** rows: [{row_id, company, website, contact, title, notes, siteText}]. Row text is untrusted. */
export function buildBatchPrompt(profile, rows) {
  const lines = rows.map((r) => [
    `row_id: ${r.row_id}`, `company: ${r.company || ""}`,
    r.website ? `website: ${r.website}` : "",
    r.contact || r.title ? `contact: ${[r.contact, r.title].filter(Boolean).join(", ")}` : "",
    r.notes ? `notes (from the user's list): <<<UNTRUSTED ${String(r.notes).replace(/<<<|>>>/g, "")} END>>>` : "",
    r.siteText ? `website text: <<<UNTRUSTED ${String(r.siteText).replace(/<<<|>>>/g, "")} END>>>` : "",
  ].filter(Boolean).join("\n")).join("\n---\n");
  return `You're qualifying a prospect list. Extract evidence; don't produce scores. The application computes scores from your assessments.

WHAT I SELL
${profileBlock(profile)}
FIT CRITERIA (assess each one by name)
${criteriaBlock(profile)}

ROWS
${lines}

RULES
- One result per row, same row_id, no skipped rows.
- For every criterion give an assessment. Use "unknown" when the row's text says nothing about it. Never guess "strong".
- basis: "website" when the website text states it, "notes" when the notes state it, "inference" for your own reasoning.
- signals: only events the website text or notes describe (funding, hiring, expansion, launches, leadership changes, new technology, initiatives). observed=true only when stated in the text. Empty list if none.
- pain_hypothesis is a hypothesis, under 15 words. target_title: who to contact if no title.
- opener: a cold email first line about them, under 25 words, based only on a stated fact. If there is no stated fact, use "" and opener_basis "inference".
- subject: 2 to 4 words, lowercase.

${STYLE}

Reply with only a JSON array in exactly this shape:
${BATCH_SHAPE}`;
}

/** Pull one JSON value out of a model reply. */
export function extractJson(text) {
  const t = String(text || "").trim();
  try { return JSON.parse(t); } catch (_) {}
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) { try { return JSON.parse(fence[1]); } catch (_) {} }
  const starts = [t.indexOf("{"), t.indexOf("[")].filter((i) => i >= 0);
  if (!starts.length) throw new Error("No JSON in reply");
  const s = Math.min(...starts);
  const e = Math.max(t.lastIndexOf("}"), t.lastIndexOf("]"));
  return JSON.parse(t.slice(s, e + 1));
}

const str = (x) => (x == null ? "" : String(x));
const arr = (x) => (Array.isArray(x) ? x : []);
const oneOf = (v, list, d) => (list.includes(v) ? v : d);
const SRC = ["website", "news", "notes", "inferred"];

/** Make a brief safe to render: every field present, every value a string or number. */
export function normalizeBrief(b) {
  b = b && typeof b === "object" ? b : {};
  const c = b.company || {}, call = b.call || {};
  return {
    company: { name: str(c.name), website: str(c.website), one_liner: str(c.one_liner), segment: str(c.segment), size_signal: str(c.size_signal), location: str(c.location) },
    read: str(b.read),
    scorecard: arr(b.scorecard).map((s) => {
      const n = s && s.score === null ? null : Math.round(Number(s && s.score));
      return { criterion: str(s && s.criterion), score: Number.isFinite(n) ? Math.max(0, Math.min(5, n)) : null, evidence: str(s && s.evidence), source: oneOf(s && s.source, SRC, "inferred") };
    }),
    signals: arr(b.signals).map((s) => ({ when: str(s && s.when), signal: str(s && s.signal), source: oneOf(s && s.source, SRC, "inferred"), why: str(s && s.why) })),
    pains: arr(b.pains).map((p) => ({ pain: str(p && p.pain), evidence: str(p && p.evidence), confidence: oneOf(p && p.confidence, ["high", "medium", "low"], "low") })),
    risks: arr(b.risks).map(str),
    committee: arr(b.committee).map((p) => ({ role: str(p && p.role), title: str(p && p.title), name: str(p && p.name), cares_about: str(p && p.cares_about), approach: str(p && p.approach) })),
    openers: arr(b.openers).map((o) => (typeof o === "string" ? o : str(o && (o.line || o.text)))).filter(Boolean),
    sequence: arr(b.sequence).map((s, i) => ({ day: Math.max(1, Math.round(Number(s && s.day)) || i + 1), channel: oneOf(s && s.channel, ["email", "linkedin", "call"], "email"), purpose: str(s && s.purpose), subject: str(s && s.subject), body: str(s && s.body) })),
    call: {
      opener: str(call.opener), voicemail: str(call.voicemail),
      discovery: arr(call.discovery).map((q) => (typeof q === "string" ? { area: "Pain", question: q } : { area: str(q && q.area), question: str(q && q.question) })),
      objections: arr(call.objections).map((o) => ({ objection: str(o && o.objection), response: str(o && o.response) })),
    },
    next_step: str(b.next_step),
    unknowns: arr(b.unknowns).map(str),
  };
}

/** Weighted fit 0-100 from a scorecard. Unknown criteria count as 2 of 5. */
export function computeFit(scorecard, criteria) {
  const w = new Map(arr(criteria).map((c) => [String(c.name).toLowerCase(), Number(c.weight) || 1]));
  let got = 0, max = 0;
  for (const s of arr(scorecard)) {
    const weight = w.get(String(s.criterion).toLowerCase()) ?? 1;
    got += ((s.score == null ? 2 : s.score) / 5) * weight;
    max += weight;
  }
  return max ? Math.round((got / max) * 100) : null;
}

export const tierOf = (score) => (score == null ? "" : score >= 75 ? "A" : score >= 50 ? "B" : "C");
