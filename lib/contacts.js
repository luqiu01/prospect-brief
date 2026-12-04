// Contacts: shared helpers (inlined into the page). No network here.

export const SENIORITIES = ["owner", "founder", "c_suite", "partner", "vp", "head", "director", "manager", "senior", "entry", "intern"];
export const COMMITTEE = ["Economic Buyer", "Technical Buyer", "Decision Maker", "Champion", "Influencer", "End User"];
export const DEPARTMENTS = { Engineering: /engineer|developer|devops|platform|architect|\bcto\b|technology|technical|software|infrastructure|\bit\b|information tech/i, Sales: /sales|account exec|business development|bdr|sdr|revenue/i, Marketing: /marketing|growth|brand|demand|content/i, Operations: /operations|\bops\b|\bcoo\b|logistics|facilities|events?|venue|banquet|catering/i, Finance: /finance|\bcfo\b|controller|accounting|treasur|payments?/i, Product: /product|\bcpo\b|\bux\b|design/i, Security: /security|\bciso\b|risk|compliance/i, Support: /support|customer success|\bcx\b|customer experience|contact center|service/i, HR: /people|hr\b|human resources|talent|recruit/i, Executive: /ceo|founder|owner|president|chief|general manager|\bgm\b|managing director/i };

/** Department from the job title (a label, not provider data). */
export function departmentFromTitle(title) {
  for (const [d, re] of Object.entries(DEPARTMENTS)) if (d !== "Executive" && re.test(title || "")) return d;
  return DEPARTMENTS.Executive.test(title || "") ? "Executive" : null;
}

/** Buying committee hypothesis from the title. Always marked as a hypothesis. */
export function committeeGuess(title, seniority) {
  const t = String(title || "").toLowerCase(), s = String(seniority || "");
  if (/\b(ceo|founder|owner|president|cfo|coo|general manager|managing director)\b/.test(t) || ["owner", "founder"].includes(s)) return "Economic Buyer";
  if (/\b(cto|ciso|cio|architect|vp engineering|head of (engineering|it|platform|infrastructure|security)|engineering manager|it manager)\b/.test(t)) return "Technical Buyer";
  if (/\b(vp|vice president|head of|director|chief)\b/.test(t) || ["c_suite", "vp", "head", "director"].includes(s)) return "Decision Maker";
  if (/\b(manager|lead|supervisor)\b/.test(t) || s === "manager") return "Champion";
  if (/\b(analyst|specialist|coordinator|associate|representative|agent|engineer|assistant)\b/.test(t) || ["entry", "senior", "intern"].includes(s)) return "End User";
  return "Influencer";
}

const normUrl = (u) => String(u || "").toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/\/+$/, "");
export function contactKey(c) {
  if (c.apolloId) return "a:" + c.apolloId;
  if (c.linkedin) return "l:" + normUrl(c.linkedin);
  if (c.email) return "e:" + String(c.email).toLowerCase();
  return "n:" + String(c.name || "").toLowerCase().replace(/\s+/g, " ").trim() + "|" + String(c.company || "").toLowerCase().trim();
}
export function dedupeContacts(list) {
  const m = new Map();
  for (const c of list) { const k = contactKey(c); const h = m.get(k); if (!h) m.set(k, c); else for (const f of Object.keys(c)) if ((h[f] == null || h[f] === "") && c[f] != null && c[f] !== "") h[f] = c[f]; }
  return [...m.values()];
}

export const DEMO_PEOPLE = [
  ["Avery Demo", "Banquet Manager", "Lantern Hall Events", "lanternhall.example", "manager"],
  ["Jordan Sample", "Owner", "Lantern Hall Events", "lanternhall.example", "owner"],
  ["Riley Placeholder", "Director of Events", "Copper Oak Banquets", "copperoak.example", "director"],
  ["Casey Fictional", "Event Coordinator", "Copper Oak Banquets", "copperoak.example", "entry"],
  ["Morgan Example", "VP Engineering", "Seatlight", "seatlight.example", "vp"],
  ["Taylor Mock", "Head of Customer Success", "Tablegrid", "tablegrid.example", "head"],
].map(([name, title, company, domain, seniority], i) => ({ id: "demo:" + i, name, title, company, domain, seniority, department: departmentFromTitle(title), linkedin: null, email: null, emailStatus: null, source: "demo", verification: "demo" }));

export function runDemoPeople({ domains = [], titles = [], seniorities = [] }) {
  const has = (h, n) => String(h || "").toLowerCase().includes(String(n).toLowerCase());
  return DEMO_PEOPLE.filter((p) => (!domains.length || domains.includes(p.domain)) && (!titles.length || titles.some((t) => has(p.title, t) || has(t, p.title))) && (!seniorities.length || seniorities.includes(p.seniority)));
}
