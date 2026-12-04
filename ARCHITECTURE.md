# Architecture

## Shape

```
Browser (one HTML page, built from src/ + shared lib/)            Server (Node 18+, no dependencies)
 ├─ views: overview, discover, accounts, account, contacts,        ├─ api/*.js   Vercel functions (also served by server.mjs locally)
 │  sequences, pipeline, analytics, usage, evaluation,              ├─ lib/       guard, session, supabase REST client, providers,
 │  playbooks, integrations, settings, login                       │             scoring, evidence, metrics, costs, eval, webhooks
 ├─ storage: browser | Claude account (artifact) | server API      └─ supabase/migrations  Postgres schema + RLS
 └─ shared logic inlined from lib/: scoring, evidence, leads,
    playbooks, contacts, outreach, metrics, costs, eval
```

`build.mjs` inlines `src/*.js` and the shared `lib/` modules (which have no imports) into `public/index.html`, plus the synthetic evaluation dataset. The same scoring, metrics, cost and evaluation code runs in the page and on the server.

## Modes

- **Public demo** (`PUBLIC_DEMO=1` or the in-page demo): fictional data, no writes, every paid or writing endpoint returns 403. The page also refuses to call paid routes while in demo mode (`callServer` throws `demo_only`), and e2e checks that no `/api/` request (other than health) is made.
- **Single user**: `ACCESS_CODE` protects paid routes. Accounts live in the browser (or the viewer's Claude account when run as an artifact). Usage logs, prices, evaluation records, sync history and webhook logs are kept in server memory and the UI says so.
- **Multi-user**: Supabase Auth + Postgres. The server holds the user's tokens in an AES-GCM encrypted httpOnly cookie; the browser never sees them. Each request carries `x-workspace-id`; the server checks membership, then queries PostgREST with the user's token so RLS applies.

## Request lifecycle (private endpoints)

`lib/guard.js`:
1. Demo lock → 403 `demo_only` for paid routes.
2. Fail-closed config (`lib/config.js`) → 503 `server_misconfigured` in production when secrets are missing or test overrides are present.
3. Session (`lib/session.js`): decrypt cookie, refresh tokens near expiry, verify the user, check workspace membership (403 if not a member).
4. CSRF: signed-in requests must send `x-pb-client: 1` (a header cross-site forms can't set); cookies are SameSite=Lax.
5. Single-user mode: timing-safe `ACCESS_CODE` check.
6. Per-minute rate limit and per-day quota via `rate_limit_hit` in Postgres (service role) or memory.

Every route then validates its body (`lib/validate.js`), applies a time budget below the function's `maxDuration`, and maps provider errors to actionable messages (`lib/providers/errors.js`).

## Research pipeline (`lib/researchRun.js`)

Fetch the site (SSRF-safe, crawl priorities from the playbook) → web-search news with citations (skipped if the budget is short) → one extraction call that must cite source ids and quotes → `validateResearch` checks every id and quote, downgrades unsupported claims, scrubs invented names and contact details → `scoreAccount` computes fit, intent, coverage and a recommendation. Each model call reports usage to `lib/usage.js`. Results emit `research.completed`, `research.failed`, `lead.qualified`.

## Data model (`supabase/migrations`)

| Table | Purpose | Keys and constraints |
|---|---|---|
| profiles | One row per auth user | PK = auth.users.id |
| workspaces, workspace_members | Tenancy; roles owner, admin, member | Trigger adds the owner as a member |
| playbooks, playbook_versions | Playbooks per workspace, version history | unique (workspace_id, client_id), (playbook_id, version) |
| companies | Accounts. `data` jsonb is the page's source; columns are for queries | unique (workspace_id, client_id); partial unique (workspace_id, domain) |
| contacts | Relational copy of contacts | unique client_key; unique lower(email); unique (provider, provider_id) per workspace |
| research_runs, evidence, scorecards, sequences | Relational copy of each research result (once per research time) | FK to companies / runs |
| activities, tasks, stage_history | Outreach and outcomes; tasks; stage changes (trigger on companies.stage) | unique (workspace_id, client_id) |
| integration_settings | Per-workspace provider config; secret encrypted by the server | unique (workspace_id, provider); admins write |
| webhook_endpoints, webhook_logs | Outbound endpoints and the delivery/inbound log | https check; unique inbound (workspace_id, event_id) for replay protection |
| crm_sync_runs | HubSpot dry runs and writes with per-record results | |
| usage_logs, model_prices | AI and provider usage; user-entered prices with source and effective date | unique (workspace_id, provider, model, effective_from) |
| evaluation_records | Field verdicts and run timings per dataset | |
| jobs | Reserved for server-side job queues (not used by the current UI; see limitations) | |
| rate_limits | Distributed counters; no RLS policies, so only the service role can touch them | `rate_limit_hit()` granted to service_role only |

RLS: `is_member(workspace_id)` for read/write on workspace tables, `is_admin` for integration settings and webhook endpoints. Both are `SECURITY DEFINER` with a fixed search path.

## Metrics

- `lib/metrics.js`: pipeline metrics (reply, positive reply, meeting and opportunity rates, stage conversion, time in stage, breakdowns, ICP distribution) and A/B (two-proportion z-test only when each arm has 30+ contacted people). Inputs are logged activities. Sample and demo rows are dropped. Rates are `null` when there is nothing to divide by.
- `lib/costs.js`: cost only when every needed price is known for the model at that date; otherwise "unpriced". ROI is a projection from inputs.
- `lib/eval.js`: automatic first-pass verdicts, citation accuracy, summary, Markdown report.

## Long-running work

Each serverless call does one bounded unit (one account's research, up to 100 companies + 300 contacts per HubSpot plan, one webhook delivery with ≤3 attempts). The page drives batches: bulk research is a queue that saves each account's state as it goes, survives reloads (interrupted work is offered for resume, not silently re-run), and reports partial success; HubSpot sync works in batches of 100 companies with per-record results and a "preview the failed ones again" retry; failed webhook deliveries can be retried from the log.

## Files

| Path | Role |
|---|---|
| `src/app.html`, `src/styles.css` | Shell, routing, storage, pipeline, import |
| `src/discover.js`, `src/account.js`, `src/playbooks.js`, `src/contacts.js`, `src/outreach.js` | Original page modules |
| `src/auth.js` | Sign-in, workspaces, server storage, browser-data import, settings, demo |
| `src/views.js` | Overview, sequences, analytics, AI usage & ROI, evaluation, integrations |
| `lib/scoring.js`, `evidence.js`, `leads.js`, `playbooks.js`, `contacts.js`, `outreach.js`, `prompt.js`, `metrics.js`, `costs.js`, `eval.js` | Shared logic (page and server) |
| `lib/guard.js`, `session.js`, `supabase.js`, `crypto.js`, `config.js`, `net.js`, `validate.js`, `retry.js`, `untrusted.js` | Security, auth, data access |
| `lib/researchRun.js`, `usage.js`, `webhooks.js`, `integrations.js`, `providers/*` | Research, usage tracking, events, integration settings, Apollo/web/HubSpot |
| `api/*` | health, auth, data, discover, research, batch, playbook, contacts, hubspot, outreach, integrations, webhooks, usage |
| `n8n/` | Three importable workflows, sample payloads |
| `eval/` | Datasets (synthetic, labeled) and generated reports |
| `scripts/` | check-config, eval-report, check-syntax |
| `tests/` | Unit, API, database (PGlite) and browser tests, mocks |
