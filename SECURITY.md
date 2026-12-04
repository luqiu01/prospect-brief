# Security

## Secrets

- Anthropic, Apollo, HubSpot keys, the Supabase service-role key, `SESSION_SECRET` and `INTEGRATION_ENC_KEY` exist only in server environment variables. `api/health` reports whether a feature is configured, never a value. The built page contains no keys (the e2e suite and `npm run lint` build it from source with none present).
- Supabase access and refresh tokens are kept in an AES-256-GCM encrypted, httpOnly, SameSite=Lax cookie (Secure in production). Response bodies never include them (tested).
- HubSpot tokens saved per workspace and webhook signing secrets are encrypted with `INTEGRATION_ENC_KEY` before they reach Postgres, decrypted only on the server, and never returned to the browser (tested). A new webhook secret is shown once.
- The service-role key is used only for: distributed rate limits, inbound webhooks (which have no user session), replay records and the weekly report. Each of those queries filters by the workspace named in the signed request.

## Fail closed

In production (`NODE_ENV=production` or Vercel production), paid routes return 503 until either `ACCESS_CODE` (16+ chars) or full Supabase config (`SESSION_SECRET` 32+, service-role key) is set, `INTEGRATION_ENC_KEY` (32+) is set in multi-user mode, and no test-only override (`TEST_ALLOW_PRIVATE_NET`, non-https or local `*_BASE_URL`) is present. `npm run check:config` prints the same checks.

## Authorization

- Every private route goes through `guard()`: session or access code, workspace membership, CSRF header, rate limit, quota.
- Postgres RLS (`is_member`, `is_admin`) applies to every workspace table; the server additionally filters by workspace on every query. Tests run the real migration in embedded Postgres and confirm a second user can't read, write, or join another workspace, and that a forged `x-workspace-id` gets 403.
- Integration settings and webhook endpoints: members can read that they exist; only owners and admins can change them.

## Webhooks

- Outbound: `x-pb-signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`, `x-pb-event-id` (UUID), `x-pb-event-type`. Destinations must be https and public (checked when saved; DNS checked again at send time by the SSRF-safe client). Up to 3 attempts with backoff; 4xx (except 408/429) is not retried. Every attempt is logged.
- Inbound: signature required, 5-minute timestamp window, constant-time comparison, event ids recorded once (unique index in Postgres; memory in single-user mode). Inbound research is quota-limited per workspace per day.

## Network and content

- `lib/net.js`: http/https only, ports 80/443, no credentials in URLs, every DNS answer must be public (IPv4/IPv6 private, loopback, link-local, CGNAT, reserved, mapped and NAT64 forms), connection pinned to the checked address (blocks DNS rebinding), each redirect re-checked (max 5), connect/idle/total timeouts, streamed size caps.
- Request bodies are size-capped and schema-shaped. Model output is shaped too.
- Prompt injection: third-party text is wrapped in randomly delimited UNTRUSTED blocks; instruction-like pages are flagged; quote/id checks and contact scrubbing don't depend on the model obeying.
- Rendering escapes all provider and model text; only https links render. CSV exports neutralize cells starting with `= + - @`.

## Rate limits and budgets

Per-client per-minute limits and per-endpoint daily quotas run through `rate_limit_hit()` in Postgres when the service role is configured (shared across instances, tested), otherwise in memory (per instance). Client IP comes from `x-forwarded-for` only when `TRUST_PROXY=1` or on Vercel. Each route has a time budget under its `maxDuration` (`vercel.json`); retries stop when the budget runs out.

## Demo isolation

`PUBLIC_DEMO=1` makes every paid or writing route return 403, including integrations and webhooks (tested: no outbound request is made). The in-page demo uses fictional data, saves nothing, and makes no API calls besides health (checked in the browser test). Sample and demo records are rejected by the data API and excluded from every metric.

## Known limits

- In single-user mode, rate limits, usage logs and replay records are per server instance and reset on restart.
- Password reset and inviting people into an existing workspace are not in the UI yet (sign-up with email confirmation is handled: the page tells the user to check their inbox).
- No independent penetration test has been done.
