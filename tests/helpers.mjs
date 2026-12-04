// Test helpers: fake req/res for API handlers and a scripted fetch.
export function fakeReq(body, headers = {}, method = "POST") {
  return { method, headers, body };
}

export function fakeRes() {
  const res = {
    statusCode: 200, headers: {}, body: null,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    end(s) { this.raw = s; try { this.body = JSON.parse(s); } catch (_) { this.body = s; } },
  };
  return res;
}

/** fetch stand-in: routes(url, init) returns {status, json, headers}. Records calls. */
export function scriptedFetch(routes) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const out = await routes(String(url), init);
    const h = new Map(Object.entries(out.headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
    return {
      status: out.status || 200,
      ok: (out.status || 200) < 400,
      headers: { get: (k) => h.get(k.toLowerCase()) ?? null },
      json: async () => out.json,
      text: async () => (typeof out.text === "string" ? out.text : JSON.stringify(out.json)),
      url: String(url),
    };
  };
  fn.calls = calls;
  return fn;
}
