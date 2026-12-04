// One error shape for every discovery provider, so the page can react to `code`.
export class ProviderError extends Error {
  /**
   * @param {number} status  HTTP status our API should answer with
   * @param {string} code    rate_limited | provider_auth | provider_unconfigured | bad_request | provider_error | timeout
   * @param {string} message plain-English message safe to show
   * @param {number|null} retryAfter seconds, when the provider said
   */
  constructor(status, code, message, retryAfter = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
    this.retryable = status === 504 || code === "timeout" || (code === "provider_error" && status >= 500);
  }
}

export function retryAfterSeconds(headers) {
  const v = headers && typeof headers.get === "function" ? headers.get("retry-after") : null;
  if (!v) return null;
  const n = Number(v);
  if (Number.isFinite(n)) return Math.max(1, Math.round(n));
  const t = Date.parse(v);
  return Number.isFinite(t) ? Math.max(1, Math.round((t - Date.now()) / 1000)) : null;
}
