// Cost and ROI calculations, shared by server and page (inlined; no imports).
// A cost is only computed when every needed price is known; otherwise it's null ("unpriced").

/** prices: [{provider, model, input, output, cacheRead, cacheWrite, webSearch, effectiveFrom, sourceUrl}] per 1M tokens / 1k searches. */
export function priceFor(prices, provider, model, at) {
  const t = at ? Date.parse(at) : Date.now();
  return (prices || []).filter((p) => p.provider === provider && p.model === model && Date.parse(p.effectiveFrom) <= t).sort((a, b) => Date.parse(b.effectiveFrom) - Date.parse(a.effectiveFrom))[0] || null;
}

export function costOf(row, prices) {
  if (row.provider !== "anthropic") return null;
  const p = priceFor(prices, row.provider, row.model, row.created_at);
  if (!p) return null;
  const parts = [[row.input_tokens, p.input, 1e6], [row.output_tokens, p.output, 1e6], [row.cache_read_tokens, p.cacheRead, 1e6], [row.cache_write_tokens, p.cacheWrite, 1e6], [row.web_searches, p.webSearch, 1e3]];
  let sum = 0;
  for (const [qty, price, per] of parts) {
    if (!qty) continue;
    if (price == null || price === "") return null; // a needed price is missing
    sum += (qty / per) * Number(price);
  }
  return Math.round(sum * 1e6) / 1e6;
}

export function summarizeUsage(rows, prices) {
  const ok = rows.filter((r) => r.status === "ok"), llm = rows.filter((r) => r.provider === "anthropic");
  const costs = llm.map((r) => costOf(r, prices));
  const priced = costs.filter((c) => c != null);
  const accounts = new Set(llm.filter((r) => r.company_client_id).map((r) => r.company_client_id));
  const research = rows.filter((r) => r.operation === "research" || r.research_type === "account");
  const sum = (k) => llm.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  return {
    requests: rows.length, failed: rows.length - ok.length,
    successRate: rows.length ? ok.length / rows.length : null,
    researchSuccessRate: research.length ? research.filter((r) => r.status === "ok").length / research.length : null,
    inputTokens: sum("input_tokens"), outputTokens: sum("output_tokens"), cacheTokens: sum("cache_read_tokens") + sum("cache_write_tokens"), webSearches: sum("web_searches"),
    avgLatencyMs: ok.length ? Math.round(ok.reduce((s, r) => s + (Number(r.latency_ms) || 0), 0) / ok.length) : null,
    estimatedCost: priced.length ? Math.round(priced.reduce((a, b) => a + b, 0) * 1e4) / 1e4 : null,
    unpricedRequests: llm.length - priced.length,
    costPerAccount: priced.length && accounts.size ? Math.round((priced.reduce((a, b) => a + b, 0) / accounts.size) * 1e4) / 1e4 : null,
    apolloCreditsEst: rows.filter((r) => r.provider === "apollo").reduce((s, r) => s + (Number(r.apollo_credits_est) || 0), 0),
  };
}

export function groupBy(rows, keyFn, prices) {
  const m = new Map();
  for (const r of rows) { const k = keyFn(r) || "Unknown"; if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  return [...m.entries()].map(([k, list]) => Object.assign({ key: k }, summarizeUsage(list, prices))).sort((a, b) => b.requests - a.requests);
}

/** ROI from user-entered assumptions. Every input is labeled as an assumption by the UI. */
export function roi(i) {
  const n = Math.max(0, Number(i.accounts) || 0), hr = Math.max(0, Number(i.hourlyCost) || 0);
  const manualH = (n * (Number(i.manualMinutes) || 0)) / 60;
  const aiH = (n * ((Number(i.aiMinutes) || 0) + (Number(i.reviewMinutes) || 0))) / 60;
  const laborSaved = (manualH - aiH) * hr;
  const toolCost = (Number(i.apiCost) || 0) + (Number(i.subscriptionCost) || 0);
  const net = laborSaved - toolCost;
  return { manualHours: roundMoney(manualH), aiHours: roundMoney(aiH), hoursSaved: roundMoney(manualH - aiH), laborSaved: roundMoney(laborSaved), toolCost: roundMoney(toolCost), net: roundMoney(net), roiPct: toolCost > 0 ? roundMoney((net / toolCost) * 100) : null };
}
const roundMoney = (x) => Math.round(x * 100) / 100;
