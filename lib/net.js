// SSRF-safe HTTP client for fetching third-party pages (company websites).
// - http/https only, no credentials in URLs, ports 80/443 only
// - every address the name resolves to must be public; the connection is pinned to the checked
//   address (no second DNS lookup), which defeats DNS rebinding
// - every redirect hop is checked the same way, at most 5 hops
// - connect, idle and total timeouts; response bodies are streamed and capped
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";
import { isTest } from "./config.js";

export class NetError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const V4_BLOCKED = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
const v4int = (ip) => ip.split(".").reduce((a, o) => (a << 8) + Number(o), 0) >>> 0;
const inV4 = (ip, [base, bits]) => bits === 0 || (v4int(ip) >>> (32 - bits)) === (v4int(base) >>> (32 - bits));

function v6words(ip) {
  let s = ip.toLowerCase().replace(/%.*$/, "");
  const m = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (m) { const n = v4int(m[1]); s = s.slice(0, -m[1].length) + ((n >>> 16).toString(16)) + ":" + ((n & 0xffff).toString(16)); }
  const [head, tail] = s.split("::");
  const h = head ? head.split(":") : [], t = tail !== undefined ? (tail ? tail.split(":") : []) : null;
  const words = t === null ? h : h.concat(Array(8 - h.length - t.length).fill("0"), t);
  return words.map((w) => parseInt(w || "0", 16));
}
const v4From = (a, b) => [a >> 8, a & 255, b >> 8, b & 255].join(".");

/** True for loopback, private, link-local, CGNAT, documentation, multicast and other reserved ranges. */
export function isBlockedIp(ip) {
  const fam = isIP(ip);
  if (fam === 4) return V4_BLOCKED.some((r) => inV4(ip, r));
  if (fam !== 6) return true;
  const w = v6words(ip);
  if (w.length !== 8) return true;
  if (w.every((x) => x === 0)) return true; // ::
  if (w.slice(0, 7).every((x) => x === 0) && w[7] === 1) return true; // ::1
  if (w.slice(0, 5).every((x) => x === 0) && w[5] === 0xffff) return isBlockedIp(v4From(w[6], w[7])); // ::ffff:a.b.c.d
  if (w.slice(0, 6).every((x) => x === 0)) return true; // deprecated v4-compatible
  if (w[0] === 0x64 && w[1] === 0xff9b) return isBlockedIp(v4From(w[6], w[7])); // NAT64
  if (w[0] === 0x2002) return isBlockedIp(v4From(w[1], w[2])); // 6to4
  if (w[0] === 0x2001 && w[1] < 0x200) return true; // 2001::/23 incl. Teredo
  if (w[0] === 0x2001 && w[1] === 0x0db8) return true; // documentation
  if (w[0] === 0x100 && w[1] === 0 && w[2] === 0 && w[3] === 0) return true; // discard
  if ((w[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((w[0] & 0xffc0) === 0xfe80 || (w[0] & 0xffc0) === 0xfec0) return true; // link-local, site-local
  if ((w[0] & 0xff00) === 0xff00) return true; // multicast
  return false;
}

const PORTS = new Set([80, 443]);

/**
 * Check a URL and resolve it to one vetted address.
 * opts.resolve(host) -> [{address, family}] is injectable for tests.
 * opts.allowHosts: test-only list of IPs that may be private (honoured only when NODE_ENV=test).
 */
export async function vet(rawUrl, opts = {}) {
  let u;
  try { u = new URL(rawUrl); } catch (_) { throw new NetError("bad_url", "Not a valid URL"); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new NetError("bad_protocol", "Only http and https are allowed");
  if (u.username || u.password) throw new NetError("bad_url", "URLs with credentials are not allowed");
  const port = u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80;
  const testAllow = isTest() && Array.isArray(opts.allowHosts) ? opts.allowHosts : [];
  if (!PORTS.has(port) && !(testAllow.length && opts.allowAnyPortInTest)) throw new NetError("bad_port", `Port ${port} is not allowed`);
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    if (!testAllow.includes(host)) throw new NetError("blocked_host", "That host is not allowed");
  }
  const resolve = opts.resolve || (async (h) => dnsLookup(h, { all: true, verbatim: true }));
  let addrs;
  if (isIP(host)) addrs = [{ address: host, family: isIP(host) }];
  else {
    try { addrs = await resolve(host); } catch (_) { throw new NetError("dns", `Couldn't resolve ${host}`); }
  }
  if (!addrs || !addrs.length) throw new NetError("dns", `Couldn't resolve ${host}`);
  // Every answer must be public: a name that also points inside the network is refused outright.
  for (const a of addrs) if (isBlockedIp(a.address) && !testAllow.includes(a.address)) throw new NetError("blocked_ip", "That address is private or reserved");
  return { url: u, host, port, address: addrs[0].address, family: addrs[0].family || isIP(addrs[0].address) };
}

function once(v, opts) {
  const lib = v.url.protocol === "https:" ? https : http;
  const maxBytes = opts.maxBytes ?? 1_500_000;
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn, val) => { if (!done) { done = true; clearTimeout(total); fn(val); } };
    const req = lib.request({
      method: opts.method || "GET",
      host: v.host,
      servername: isIP(v.host) ? undefined : v.host,
      port: v.port,
      path: v.url.pathname + v.url.search,
      headers: Object.assign({ "user-agent": "ProspectBrief/3.0 (+research bot)", accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", "accept-encoding": "identity" }, opts.headers || {}),
      // Pin the connection to the vetted address: no second lookup, no rebinding.
      lookup: (_h, o, cb) => (o && o.all ? cb(null, [{ address: v.address, family: v.family }]) : cb(null, v.address, v.family)),
      agent: false,
    }, (res) => {
      const status = res.statusCode || 0;
      const headers = Object.fromEntries(Object.entries(res.headers).map(([k, val]) => [k.toLowerCase(), Array.isArray(val) ? val.join(", ") : String(val)]));
      if (status >= 300 && status < 400 && headers.location) { res.resume(); return finish(resolve, { status, headers, redirect: headers.location }); }
      const chunks = []; let size = 0, truncated = false;
      res.setTimeout(opts.idleTimeoutMs ?? 8000, () => req.destroy(new NetError("timeout", "The site stopped responding")));
      res.on("data", (c) => {
        size += c.length;
        if (size > maxBytes) { truncated = true; chunks.push(c.subarray(0, c.length - (size - maxBytes))); res.destroy(); return; }
        chunks.push(c);
      });
      const end = () => finish(resolve, { status, headers, body: Buffer.concat(chunks), truncated });
      res.on("end", end);
      res.on("close", end);
      res.on("error", (e) => (truncated ? end() : finish(reject, e)));
    });
    const total = setTimeout(() => req.destroy(new NetError("timeout", "The site took too long")), opts.timeoutMs ?? 12000);
    req.setTimeout(opts.connectTimeoutMs ?? 6000, () => req.destroy(new NetError("timeout", "Couldn't connect in time")));
    req.on("error", (e) => finish(reject, e instanceof NetError ? e : new NetError("network", e.message || "Network error")));
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

/** Fetch with SSRF checks on every hop. Returns {status, headers, url, text(), truncated}. */
export async function safeFetch(rawUrl, opts = {}) {
  let url = rawUrl;
  for (let hop = 0; hop <= (opts.maxRedirects ?? 5); hop++) {
    const v = await vet(url, opts);
    const r = await once(v, opts);
    if (r.redirect) {
      let next;
      try { next = new URL(r.redirect, v.url).href; } catch (_) { throw new NetError("bad_redirect", "Bad redirect"); }
      url = next;
      continue;
    }
    return { status: r.status, ok: r.status >= 200 && r.status < 300, headers: r.headers, url: v.url.href, truncated: r.truncated, text: () => r.body.toString("utf8") };
  }
  throw new NetError("too_many_redirects", "Too many redirects");
}
