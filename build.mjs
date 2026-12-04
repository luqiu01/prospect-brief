// Builds public/index.html: the page with the shared prompt code inlined.
// Run: node build.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

// Shared modules have no imports; strip `export` so they run as plain script.
const prompt = ["./lib/prompt.js", "./lib/leads.js", "./lib/scoring.js", "./lib/playbooks.js", "./lib/evidence.js", "./lib/contacts.js", "./lib/outreach.js", "./lib/metrics.js", "./lib/costs.js", "./lib/eval.js"]
  .map((f) => readFileSync(new URL(f, import.meta.url), "utf8").replace(/^export\s+/gm, ""))
  .join("\n");
const page = readFileSync(new URL("./src/app.html", import.meta.url), "utf8");
if (!page.includes("/*__PROMPT_JS__*/")) throw new Error("placeholder missing in src/app.html");
const styles = readFileSync(new URL("./src/styles.css", import.meta.url), "utf8");
const discover = readFileSync(new URL("./src/discover.js", import.meta.url), "utf8");
if (!page.includes("/*__DISCOVER_JS__*/")) throw new Error("discover placeholder missing in src/app.html");
const playbooks = readFileSync(new URL("./src/playbooks.js", import.meta.url), "utf8");
const account = readFileSync(new URL("./src/account.js", import.meta.url), "utf8");
const contacts = readFileSync(new URL("./src/contacts.js", import.meta.url), "utf8");
const outreach = readFileSync(new URL("./src/outreach.js", import.meta.url), "utf8");
const authjs = readFileSync(new URL("./src/auth.js", import.meta.url), "utf8");
const synth = JSON.stringify(JSON.parse(readFileSync(new URL("./eval/datasets/synthetic-dev.json", import.meta.url), "utf8"))).replace(/</g, "\\u003c");
const views = readFileSync(new URL("./src/views.js", import.meta.url), "utf8").replace("/*__SYNTH_JSON__*/null", () => synth);
if (!page.includes("/*__VIEWS_JS__*/")) throw new Error("views placeholder missing in src/app.html");
const out = page.replace("/*__PROMPT_JS__*/", () => prompt).replace("/*__DISCOVER_JS__*/", () => discover).replace("/*__STYLES__*/", () => styles).replace("/*__PLAYBOOKS_JS__*/", () => playbooks).replace("/*__ACCOUNT_JS__*/", () => account).replace("/*__CONTACTS_JS__*/", () => contacts).replace("/*__OUTREACH_JS__*/", () => outreach).replace("/*__AUTH_JS__*/", () => authjs).replace("/*__VIEWS_JS__*/", () => views);
mkdirSync(new URL("./public/", import.meta.url), { recursive: true });
writeFileSync(new URL("./public/index.html", import.meta.url), out);
console.log(`public/index.html written (${(out.length / 1024).toFixed(1)} KB)`);
