# Changelog

## 3.1.0 — 2026-12-03 (remaining V3 features)

### Added
- **Supabase sign-in and workspaces**: email sign-up/sign-in/sign-out, encrypted httpOnly session cookie with refresh, workspaces with owner/admin/member roles, workspace switcher, server-side storage for accounts, contacts, activities, tasks, playbooks and versions, and relational copies of research runs, evidence, scorecards and sequences. Browser data is imported only after the user clicks Import.
- **Migrations** `supabase/migrations/0001_init.sql`, `0002_usage_eval.sql`: 23 tables with keys, foreign keys, indexes, uniqueness rules, a stage-history trigger, RLS on every workspace table, and a service-only rate-limit function.
- **HubSpot**: connection test, status, configurable field mapping checked against the portal's properties, signed dry-run preview, approval-gated apply with per-record results (created/updated/unchanged/skipped/failed/associated), company↔contact associations, duplicate detection, fill-empty-only default, company import, sync history and retry of failed records, 100-company batches.
- **Webhooks and n8n**: eight outbound event types, HMAC-SHA256 signatures with timestamps, event ids, delivery retries and logs, endpoint management with https/public-host validation, test events, manual retry; signed inbound requests (`account.created`, `research.request`, `crm.sync.request`, `report.weekly`) with replay protection; three n8n workflows and sample payloads.
- **AI usage & ROI**: usage captured for every Anthropic call (model, tokens, cache, searches, latency, status, retries, error category, operation, account, playbook) and Apollo credit estimates; pricing table with effective dates and source links; dashboard with filters, daily chart, breakdowns, weekly table, failures, request log with pagination, CSV; ROI calculator whose inputs say whether they're measured or entered.
- **Pipeline and campaigns**: owner, campaign, lead source, tasks with due dates, stage history; Sequences page; pipeline table view and filters; Analytics page (reply, positive reply, meeting and opportunity rates with counts, stage conversion, time in stage, lead source/campaign/owner breakdowns, ICP distribution, A/B with a significance test only at 30+ per arm).
- **Evaluation**: dataset format, synthetic dataset (labeled), run/review UI with four verdicts and measured review time, dashboard, integration outcomes, CSV, Markdown report, `npm run eval:report`.
- **Production**: distributed rate limits and quotas in Postgres, trusted-proxy setting, per-route time budgets aligned with `vercel.json`, model availability check, `npm run check:config`, `npm run lint`, demo lock covering integrations and webhooks, resume prompt for interrupted bulk research, review banner for automation-researched accounts.
- **Navigation**: Overview, Discover leads, Accounts, Contacts, Sequences, Pipeline, Analytics, AI usage & ROI, Evaluation, Playbooks, Integrations, Settings; guided demo tour; sort and pagination on Accounts.
- Docs: ARCHITECTURE, SECURITY, INTEGRATIONS, EVALUATION, DEPLOYMENT, n8n/README, this file; `.env.example` rewritten.

### Fixed
- `guard()` is now async and applied to every private route, including the new ones; misconfigured production fails closed for multi-user mode too (session secret, service-role key, encryption key).
- Rates could exceed 100% when replies or meetings were logged without the send; a logged reply or meeting now counts the account as contacted.
- Accounts left "queued" after a page reload were stuck; they now get a resume or cancel prompt and nothing is re-run silently.
- Webhook destinations pointing at localhost or private IP literals are rejected when saved (DNS is still checked at send time).
- The AI usage page could show demo rows while the server check was still in flight; server-backed pages now wait for it.

### Verification (actual results, 2026-12-03)
- `npm test`: **123 tests, 123 passed, 0 failed** (82 before this release, all still passing).
- `npm run build`: page written (about 396 KB).
- `npm run lint` (syntax check, no linter or type checker configured): 67 files and the page script OK.
- `npm run test:e2e`: **86 checks passed** in headless Chromium against local mocks (Anthropic, Apollo, HubSpot stand-ins).
- Supabase: tested against the real migration SQL in embedded Postgres (PGlite) through a local Auth/PostgREST stand-in. **Not tested against a live Supabase project.**
- HubSpot, Apollo, Anthropic: scripted responses and local mocks only. **No live account was used.**
- n8n: workflow JSON structure and Code-node logic tested. **Not imported into or run on n8n.**
- Evaluation numbers in `eval/reports/` come from the synthetic dataset and are not real-world performance.

## 3.0.0
Comprehensive V3 upgrade (playbooks, scoring, evidence, contacts, outreach, security hardening, modular frontend): 82 tests, 64 browser checks.

## 2.x
Discover Leads module; rebuilt interface.
