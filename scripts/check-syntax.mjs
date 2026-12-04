// Lint stand-in (no dependencies): syntax-checks every server module and the built page script.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const files = ["server.mjs", "build.mjs"].concat(...["api", "lib", "lib/providers", "scripts", "tests"].map((d) => readdirSync(d).filter((f) => /\.(m?js)$/.test(f)).map((f) => `${d}/${f}`)));
let bad = 0;
for (const f of files) { try { execFileSync(process.execPath, ["--check", f], { stdio: "pipe" }); } catch (e) { bad++; console.error(f, String(e.stderr)); } }
const html = readFileSync("public/index.html", "utf8");
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).sort((a, b) => b.length - a.length)[0];
writeFileSync("/tmp/pb-page-check.js", script);
try { execFileSync(process.execPath, ["--check", "/tmp/pb-page-check.js"], { stdio: "pipe" }); } catch (e) { bad++; console.error("public/index.html script", String(e.stderr)); }
const dupes = [...script.matchAll(/^(?:async )?function ([A-Za-z0-9_]+)/gm)].map((m) => m[1]).filter((n, i, a) => a.indexOf(n) !== i);
if (dupes.length) { bad++; console.error("Duplicate page functions:", dupes.join(", ")); }
console.log(bad ? `${bad} problem(s)` : `Syntax OK: ${files.length} files and the page script`);
process.exitCode = bad ? 1 : 0;
