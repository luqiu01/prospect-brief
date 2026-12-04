// Small helpers shared by the API routes.
export function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(obj));
}

export async function readJson(req, maxBytes = 200000) {
  if (req.body && typeof req.body === "object") return req.body; // Vercel parses JSON already
  if (typeof req.body === "string") return JSON.parse(req.body || "{}");
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > maxBytes) throw Object.assign(new Error("Request too large"), { status: 413 });
  }
  return raw ? JSON.parse(raw) : {};
}

// Keep the client's playbook to plain, bounded values.
export function cleanProfile(p) {
  const out = {};
  if (!p || typeof p !== "object") return out;
  for (const [k, v] of Object.entries(p).slice(0, 60)) if (typeof v === "string") out[k] = v.slice(0, 2000);
  const list = (v, n, m) => (Array.isArray(v) ? v : []).slice(0, n).map((x) => String(x == null ? "" : x).slice(0, m)).filter(Boolean);
  if (Array.isArray(p.criteria)) out.criteria = p.criteria.slice(0, 12).map((c) => ({ name: String((c && c.name) || "").slice(0, 80), weight: Math.max(1, Math.min(3, Number(c && c.weight) || 1)), look_for: String((c && c.look_for) || "").slice(0, 300) })).filter((c) => c.name);
  if (Array.isArray(p.personas)) out.personas = p.personas.slice(0, 10).map((x) => ({ title: String((x && x.title) || "").slice(0, 80), role: String((x && x.role) || "").slice(0, 40) })).filter((x) => x.title);
  out.crawlPriorities = list(p.crawlPriorities, 25, 40);
  if (p.intentWeights && typeof p.intentWeights === "object") out.intentWeights = Object.fromEntries(Object.entries(p.intentWeights).slice(0, 12).map(([k, v]) => [String(k).slice(0, 20), Math.max(0, Math.min(0.5, Number(v) || 0))]));
  return out;
}
