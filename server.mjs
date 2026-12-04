// Local server: serves public/ and the api/ routes, the same way Vercel does.
// Run: ANTHROPIC_API_KEY=sk-... npm start   then open http://localhost:3000
import http from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";

// Load .env if present (KEY=value per line).
if (existsSync(".env")) {
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const routes = {
  "/api/health": (await import("./api/health.js")).default,
  "/api/research": (await import("./api/research.js")).default,
  "/api/batch": (await import("./api/batch.js")).default,
  "/api/discover": (await import("./api/discover.js")).default,
  "/api/playbook": (await import("./api/playbook.js")).default,
  "/api/contacts": (await import("./api/contacts.js")).default,
  "/api/hubspot": (await import("./api/hubspot.js")).default,
  "/api/outreach": (await import("./api/outreach.js")).default,
  "/api/auth": (await import("./api/auth.js")).default,
  "/api/data": (await import("./api/data.js")).default,
  "/api/integrations": (await import("./api/integrations.js")).default,
  "/api/webhooks": (await import("./api/webhooks.js")).default,
  "/api/usage": (await import("./api/usage.js")).default,
};

const port = Number(process.env.PORT || 3000);
http.createServer(async (req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  if (routes[path]) return routes[path](req, res);
  if (path === "/" || path === "/index.html") {
    res.setHeader("content-type", "text/html; charset=utf-8");
    return res.end(await readFile(new URL("./public/index.html", import.meta.url)));
  }
  res.statusCode = 404;
  res.end("Not found");
}).listen(port, () => console.log(`Prospect Brief on http://localhost:${port}`));
