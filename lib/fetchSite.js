// Reads a company website: the home page plus the most relevant inner pages, chosen by
// configurable crawl priorities (products, pricing, docs, customers, security, careers, press...).
// All requests go through safeFetch (SSRF checks, size and time limits).
import { safeFetch } from "./net.js";
import { isTest } from "./config.js";
import { suspicious } from "./untrusted.js";

export const DEFAULT_PRIORITIES = ["product", "solution", "platform", "pricing", "customer", "case-stud", "integration", "docs", "security", "about", "careers", "press", "news", "blog"];

export function normalizeUrl(raw) {
  let s = String(raw || "").trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = "https://" + s;
  try { const u = new URL(s); return /^https?:$/.test(u.protocol) ? u : null; } catch (_) { return null; }
}

/** Test-only allowances (ignored outside NODE_ENV=test). */
export function netOpts(extra = {}) {
  const hosts = isTest() && process.env.TEST_ALLOW_PRIVATE_NET ? process.env.TEST_ALLOW_PRIVATE_NET.split(",").map((s) => s.trim()) : undefined;
  return Object.assign(hosts ? { allowHosts: hosts, allowAnyPortInTest: true } : {}, extra);
}

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };
const meta = (html, re) => ((html.match(re) || [])[1] || "").trim();

export function htmlToText(html) {
  const title = meta(html, /<title[^>]*>([\s\S]*?)<\/title>/i);
  const desc = meta(html, /<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i);
  const body = String(html)
    .replace(/<(script|style|noscript|svg|iframe|template|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(p|div|li|h[1-6]|section|article|tr|header|footer)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#?\w+);/g, (m, e) => ENT[e] ?? (e[0] === "#" ? String.fromCharCode(Number(e.slice(1)) || 32) : " "))
    .replace(/[ \t\f\v]+/g, " ").replace(/\s*\n\s*/g, "\n").replace(/\n{2,}/g, "\n").trim();
  return { title, description: desc, text: [desc && `Description: ${desc}`, body].filter(Boolean).join("\n") };
}

export function publishedAt(html) {
  return meta(html, /<meta[^>]+property=["']article:published_time["'][^>]*content=["']([^"']+)["']/i)
    || meta(html, /<time[^>]+datetime=["']([^"']+)["']/i) || null;
}

/** Inner links ranked by the first priority keyword they match. */
export function rankLinks(html, base, priorities = DEFAULT_PRIORITIES) {
  const seen = new Set(), out = [];
  const host = new URL(base).hostname.replace(/^www\./, "");
  for (const m of String(html).matchAll(/<a\s[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let u;
    try { u = new URL(m[1], base); } catch (_) { continue; }
    if (!/^https?:$/.test(u.protocol) || u.hostname.replace(/^www\./, "") !== host) continue;
    const path = u.pathname.replace(/\/$/, "").toLowerCase();
    if (!path || seen.has(path) || /\.(pdf|jpg|png|gif|zip|mp4)$/.test(path)) continue;
    const label = m[2].replace(/<[^>]+>/g, " ").toLowerCase();
    const rank = priorities.findIndex((p) => path.includes(p.toLowerCase()) || label.includes(p.toLowerCase()));
    if (rank < 0) continue;
    seen.add(path);
    out.push({ url: u.href, rank });
  }
  return out.sort((a, b) => a.rank - b.rank).map((x) => x.url);
}

async function page(url, fetchOpts) {
  const r = await safeFetch(url, netOpts(fetchOpts));
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const type = r.headers["content-type"] || "";
  if (type && !/html|text\/plain/i.test(type)) throw new Error("not html");
  const html = r.text();
  const t = htmlToText(html);
  return { url: r.url, title: t.title, text: t.text, html, publishedAt: publishedAt(html), truncated: r.truncated };
}

/**
 * Returns {pages:[{id, url, title, text, retrievedAt, publishedAt, flags}], error?}. Never throws.
 * Each page gets a source id (W1, W2...) the research prompt cites.
 */
export async function fetchSite(raw, { maxChars = 16000, inner = 3, priorities = DEFAULT_PRIORITIES, fetchOpts = {} } = {}) {
  const u = normalizeUrl(raw);
  if (!u) return { pages: [], error: "no website" };
  let home;
  try { home = await page(u.href, fetchOpts); } catch (e) { return { pages: [], error: `could not read ${u.hostname}: ${e.message}` }; }
  const list = [home];
  if (inner > 0) {
    const links = rankLinks(home.html, home.url, priorities).slice(0, inner);
    const got = await Promise.allSettled(links.map((l) => page(l, fetchOpts)));
    for (const g of got) if (g.status === "fulfilled") list.push(g.value);
  }
  const per = Math.floor(maxChars / list.length);
  const at = new Date().toISOString();
  return {
    pages: list.map((p, i) => ({
      id: "W" + (i + 1), url: p.url, title: p.title || p.url, text: p.text.slice(0, per),
      retrievedAt: at, publishedAt: p.publishedAt, flags: suspicious(p.text) ? ["instruction-like text found"] : [],
    })),
  };
}

/** Homepage identity check used by discovery: does the site name the company? */
export async function siteIdentity(domain, name, fetchOpts = {}) {
  try {
    const p = await page("https://" + domain, Object.assign({ maxBytes: 300_000, timeoutMs: 8000 }, fetchOpts));
    const hay = (p.title + " " + p.text.slice(0, 4000)).toLowerCase();
    const tokens = String(name || "").toLowerCase().replace(/\b(inc|llc|ltd|co|corp|corporation|company|the|group|gmbh|plc)\b\.?/g, " ").split(/[^a-z0-9]+/).filter((t) => t.length > 2);
    const hit = tokens.length ? tokens.filter((t) => hay.includes(t)).length / tokens.length : 0;
    return { reachable: true, title: p.title, nameOnSite: hit >= 0.5 };
  } catch (e) {
    return { reachable: false, error: e.message };
  }
}
