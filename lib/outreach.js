// Outreach generation and checks, shared by server and page (inlined; no imports).
// Personalization may only use supported claims (verified, provider-reported or user-provided)
// from the account research, plus the seller's own playbook. Every draft is checked before a
// person can approve it.

export const ASSETS = [
  { v: "cold_email", l: "Cold email", channel: "email", subject: true },
  { v: "follow_up", l: "Follow-up email", channel: "email", subject: true },
  { v: "linkedin", l: "LinkedIn message", channel: "linkedin" },
  { v: "call_script", l: "Cold call script", channel: "call" },
  { v: "discovery", l: "Discovery questions", channel: "call" },
  { v: "demo_script", l: "Demo script", channel: "meeting" },
  { v: "objections", l: "Objection handling", channel: "call" },
  { v: "meeting_brief", l: "Meeting prep brief", channel: "internal" },
  { v: "value_prop", l: "Account value proposition", channel: "internal" },
  { v: "proposal", l: "Proposal or follow-up summary", channel: "email", subject: true },
];
export const TONES = ["Direct", "Warm", "Formal"];
export const LENGTHS = { Short: { email: 70, linkedin: 300, other: 150 }, Medium: { email: 120, linkedin: 500, other: 300 }, Long: { email: 200, linkedin: 700, other: 600 } };
export const DEFAULT_STEPS = [
  { day: 1, channel: "email", type: "cold_email", tone: "Direct", length: "Short" },
  { day: 2, channel: "linkedin", type: "linkedin", tone: "Warm", length: "Short" },
  { day: 5, channel: "email", type: "follow_up", tone: "Direct", length: "Short" },
  { day: 9, channel: "linkedin", type: "linkedin", tone: "Direct", length: "Short" },
  { day: 14, channel: "email", type: "follow_up", tone: "Direct", length: "Short" },
];
const O_SUP = new Set(["verified", "provider", "user"]);
export const O_BANNED = /\b(leverage|streamline|seamless(ly)?|game-changer|revolutioni[sz]e|cutting-edge|elevate|unlock|empower|robust|synergy|delve|hassle-free)\b|I hope this (email )?finds you well|I came across|just checking in|circle back|touch base|quick question/i;
export const O_FAMILIAR = /(great (meeting|chatting|talking|speaking) (with )?you|as (we|I) discussed|following up on our (call|conversation|chat|meeting)|loved your (talk|post|article|podcast)|we met at|nice to (see|meet) you again|as promised|per our conversation|thanks for your time (yesterday|last week|earlier))/i;
const O_MET = new Set(["Call", "Meeting", "Reply received"]);

/** Claims the writing may use. */
export function usableClaims(brief) {
  return ((brief && brief.claims) || []).filter((c) => O_SUP.has(c.status)).slice(0, 40).map((c) => ({ id: c.id, text: c.text, status: c.status }));
}

export function buildOutreachPrompt({ pb, account, brief, contact, type, tone, length, variants, persona, history, step }) {
  const a = ASSETS.find((x) => x.v === type) || ASSETS[0];
  const claims = usableClaims(brief);
  const lim = LENGTHS[length] || LENGTHS.Short;
  const words = a.channel === "email" ? `under ${lim.email} words` : a.channel === "linkedin" ? `under ${lim.linkedin} characters` : `about ${lim.other} words`;
  const past = (history || []).slice(-8).map((h) => `- ${new Date(h.at).toISOString().slice(0, 10)} ${h.type || h.channel}: ${String(h.note || h.subject || "").slice(0, 120)}${h.outcome ? ` (outcome: ${h.outcome})` : ""}`).join("\n");
  const met = (history || []).some((h) => O_MET.has(h.type) || ["replied", "meeting"].includes(h.outcome));
  const n = Math.max(1, Math.min(3, Number(variants) || 1));
  const pains = ((brief && brief.pains) || []).slice(0, 4).map((p) => `- ${p.pain} (${p.basis === "stated" ? "stated in a source" : "hypothesis, don't present as fact"})`).join("\n");
  return `Write ${n} variant${n === 1 ? "" : "s"} of: ${a.l}${step ? ` (sequence day ${step.day})` : ""}.

SELLER (trusted)
Product: ${pb.product || ""}
What it does: ${pb.whatItDoes || ""}
Value: ${pb.valueProps || ""}
Proof points: ${pb.proof ? pb.proof : "none, so don't mention customers or results"}
The ask: ${pb.cta || "a short call"}
Seller: ${pb.seller || ""}${pb.sellerRole ? ", " + pb.sellerRole : ""}
${(pb.objections || []).length ? `Known objections: ${pb.objections.map((o) => o.objection).join("; ")}\n` : ""}
RECIPIENT
Company: ${account.company}${account.website ? ` (${account.website})` : ""}
Person: ${contact && contact.name ? contact.name : "{{first_name}}"}${contact && contact.title ? `, ${contact.title}` : ""}${persona ? `\nPersona: ${persona.title} (${persona.role}). Cares about: ${persona.cares_about || "unknown"}` : ""}

FACTS YOU MAY USE ABOUT THEM (cite their ids; use nothing else as fact)
${claims.length ? claims.map((c) => `${c.id}: ${c.text}`).join("\n") : "(none: keep it generic and ask a question instead of claiming anything about them)"}
${pains ? `PAIN POINTS\n${pains}\n` : ""}
PAST CONTACT
${past || "(none logged)"}

RULES
- ${met ? "You may refer to the logged interactions above, accurately." : "There has been no contact. Never imply you've met, talked, or know them."}
- No compliments. No flattery. Don't claim you read or loved anything.
- Hypothetical pains are framed as questions or what others see, never as their confirmed problem.
- Tone: ${tone || "Direct"}. Length: ${words}.${a.subject ? " Subject: 2 to 4 lowercase words." : ""}
- No em dashes. Never use: leverage, streamline, seamless, game-changer, revolutionize, cutting-edge, elevate, unlock, empower, robust, synergy, delve, "I hope this finds you well", "I came across", "just checking in", "circle back", "touch base", "quick question".
- Make the variants genuinely different in angle, not just wording.

Reply with JSON only: {"variants":[{"label":str,"subject":str,"body":str,"claim_ids":[str]}]}`;
}

const O_EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

/** Check drafts: cited claims exist and are supported, no invented familiarity, banned words, length, contact details. */
export function validateOutreach(out, { brief, history, type, length, allowedEmails = [] }) {
  const a = ASSETS.find((x) => x.v === type) || ASSETS[0];
  const ok = new Map(usableClaims(brief).map((c) => [c.id, c]));
  const all = new Set(((brief && brief.claims) || []).map((c) => c.id));
  const met = (history || []).some((h) => O_MET.has(h.type) || ["replied", "meeting"].includes(h.outcome));
  const lim = LENGTHS[length] || LENGTHS.Short;
  const allow = new Set(allowedEmails.map((e) => String(e).toLowerCase()));
  return (Array.isArray(out && out.variants) ? out.variants : []).slice(0, 3).map((v, i) => {
    let body = String((v && v.body) || "").slice(0, 6000).replace(O_EMAIL, (m) => (allow.has(m.toLowerCase()) ? m : "[email removed]"));
    const subject = String((v && v.subject) || "").slice(0, 100);
    const cited = (Array.isArray(v && v.claim_ids) ? v.claim_ids : []).map(String);
    const issues = [];
    const unsupported = cited.filter((id) => !ok.has(id));
    if (unsupported.some((id) => all.has(id))) issues.push({ level: "block", text: `Cites unverified research (${unsupported.join(", ")}).` });
    else if (unsupported.length) issues.push({ level: "block", text: `Cites claims that don't exist (${unsupported.join(", ")}).` });
    if (!met && O_FAMILIAR.test(body + " " + subject)) issues.push({ level: "block", text: "Implies a past conversation that isn't logged." });
    if (O_BANNED.test(body + " " + subject)) issues.push({ level: "warn", text: "Uses a phrase on the banned list." });
    if (/[—]/.test(body)) { body = body.replace(/\s*—\s*/g, ", "); }
    const words = body.trim().split(/\s+/).filter(Boolean).length;
    if (a.channel === "email" && words > lim.email * 1.25) issues.push({ level: "warn", text: `Long for an email: ${words} words.` });
    if (a.channel === "linkedin" && body.length > lim.linkedin * 1.2) issues.push({ level: "warn", text: `Long for LinkedIn: ${body.length} characters.` });
    if (/\[email removed\]/.test(body)) issues.push({ level: "warn", text: "An email address that isn't on file was removed." });
    return { id: "v" + (i + 1), label: String((v && v.label) || `Variant ${i + 1}`).slice(0, 60), subject, body, claim_ids: cited.filter((id) => ok.has(id)), personalized: cited.some((id) => ok.has(id)), issues, blocked: issues.some((x) => x.level === "block") };
  }).filter((v) => v.body.trim());
}
