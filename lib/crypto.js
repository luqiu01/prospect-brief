// AES-256-GCM for session cookies and stored integration secrets. Keys come from env only.
import { createCipheriv, createDecipheriv, randomBytes, createHash, createHmac, timingSafeEqual } from "node:crypto";

function key(name) {
  const raw = process.env[name] || "";
  if (!raw) return null;
  // Accept 32 raw bytes in base64, or derive 32 bytes from a long passphrase.
  const b = Buffer.from(raw, "base64");
  return b.length === 32 ? b : createHash("sha256").update(raw).digest();
}

export function encrypt(text, keyName = "INTEGRATION_ENC_KEY") {
  const k = key(keyName);
  if (!k) throw Object.assign(new Error(`${keyName} is not set`), { code: "server_misconfigured" });
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  const ct = Buffer.concat([c.update(String(text), "utf8"), c.final()]);
  return "v1:" + Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64url");
}

export function decrypt(blob, keyName = "INTEGRATION_ENC_KEY") {
  const k = key(keyName);
  if (!k || typeof blob !== "string" || !blob.startsWith("v1:")) return null;
  try {
    const b = Buffer.from(blob.slice(3), "base64url");
    const d = createDecipheriv("aes-256-gcm", k, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
  } catch (_) { return null; }
}

export const hmac = (secret, data) => createHmac("sha256", secret).update(data).digest("hex");
export function safeEqualHex(a, b) {
  const x = Buffer.from(String(a || ""), "hex"), y = Buffer.from(String(b || ""), "hex");
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}
export const sha256 = (s) => createHash("sha256").update(String(s)).digest("hex");
