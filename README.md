# Prospect Brief

**Live demo:** [brief.luciamakes.com](https://brief.luciamakes.com) (fictional companies, no sign-up, no paid calls) · **90-second walkthrough:** [docs/demo.mp4](docs/demo.mp4) · **Built by** [Lu Qiu](https://luciamakes.com) with Claude and Claude Code

AI account research for B2B sales with one rule: no claim without a source. It reads a company's site and recent news, keeps only claims it can tie to a quoted passage, explains ICP fit and buying-intent scores criterion by criterion, drafts outreach from the same evidence, and syncs to HubSpot only after a person approves a preview.

| | |
|---|---|
| Tests | 123 unit, API and database tests; 86 browser checks (`npm test`, `npm run test:e2e`) |
| Stack | Node 18+, no runtime dependencies, Vercel functions, Supabase (Postgres + row-level security), Claude API |
| Integrations | Apollo, HubSpot (dry-run + approval), n8n (3 workflows in `n8n/`), signed webhooks |
| Status | Integrations are tested against mocks and an embedded database, not yet against live accounts. See `CHANGELOG.md`. |

A B2B sales intelligence and outbound workspace: find companies, qualify them against a playbook, research them with source-checked evidence, map the buying committee, and write and track outreach that a person approves.

No dependencies. Node 18+. The UI is one HTML page built from `src/`; the server is a handful of serverless routes in `api/`.

## What's in it

| Area | What it does |
|---|---|
| Overview | What's due today (touches and tasks), setup status, recent activity, and a guided tour in demo mode. |
| Discover leads | Apollo organization search, web-search discovery, your own CSV, or labeled demo data. Filters, per-field sources, filter-match checks, dedupe by domain, bulk add, score and research. |
| Accounts | Search, filter, sort and paginate. Bulk research runs one account at a time; if the page closes mid-queue, you're offered a resume. Owner, campaign, lead source, tasks and stage history per account. |
| Account intelligence | Overview, scorecard, buying group, sequence, outreach, call prep, sources. Every conclusion has an expandable citation. |
| Contacts | Apollo people search (0 credits) and enrichment (credits). Committee roles as hypotheses, activity log, dedupe, HubSpot sync. |
| Sequences | Every active sequence with its next touch, filtered by campaign, owner and due date; tasks with due dates; next actions. |
| Pipeline | Kanban board (drag to change stage) and table view, filtered by owner and campaign. |
| Analytics | Pipeline and campaign metrics computed from logged activity: reply, positive reply, meeting and opportunity rates with the counts behind them, stage conversion, time in stage, lead source, campaign, owner, ICP distribution, A/B by first-line variant. |
| AI usage & ROI | Every model and Apollo call with tokens, cache, searches, latency, status, retries and error category. Costs from a pricing table you fill in (with source link and effective date). Breakdowns by provider/model, research type, playbook, day and week; CSV export; ROI calculator. |
| Evaluation | Benchmark datasets, field-by-field human review (correct, incorrect, unsupported, unknown), citation accuracy, timing, AI versus manual comparison, HubSpot and webhook outcomes, CSV and Markdown reports. Ships with a synthetic dataset that is labeled as such everywhere. |
| Playbooks | One per product, templates, generation from your website with checked facts, versions, review gate. |
| Integrations | HubSpot (test, mapping, dry run, approved sync, import, history, retry), webhooks and n8n (endpoints, signing secrets, test events, delivery log, retry), model check. |
| Settings | Sign-in, workspaces, storage, the browser-data import, demo. |

Three importable n8n workflows are in `n8n/`. Supabase migrations are in `supabase/migrations/`.

## How facts are kept honest

- **Source labels.** Every claim is one of: verified fact (an exact quote was found in a fetched page), provider-reported (Apollo), user-provided (your notes or file), AI inference, or conflicting. Unknowns show as Unknown.
- **Quote checks.** The model must cite a source id and copy a quote. `lib/evidence.js` checks the id exists and the quote appears in that source; otherwise the claim is downgraded to inference with a note.
- **No invented people or contact details.** Names not present in a source or the contact field are removed. Email addresses and phone numbers not in the sources are stripped. Contact emails only ever come from Apollo enrichment.
- **Pain points** are hypotheses unless a source states them.
- **Outreach** may only cite supported claims. Drafts that cite unverified claims, or imply a past conversation that isn't in the logged history, are blocked from approval until edited.
- **No silent fallbacks.** A failed live search shows an error. Demo data appears only when you pick Demo, and it uses the reserved `.example` domain.

## Scoring

The model extracts per-criterion assessments (strong, partial, weak, no match, unknown) with the claims behind them. Numbers are computed in `lib/scoring.js`, the same code for single accounts and batch lists, on the server and in the page.

- **ICP fit** uses only criteria with evidence, weighted by the playbook (1 to 3). Unknown criteria are left out, never counted as a match. If under half the criteria weight is known, fit is *insufficient evidence*.
- **Buying intent** combines observed signals (funding, hiring, expansion, launches, leadership changes, technology adoption, initiatives) by type weight and recency (under 90 days counts fully, older counts less). Signals that are only inferred count for a quarter.
- **Evidence coverage** is the share of criteria weight backed by evidence, scaled by evidence quality. It measures support, not the probability the AI is right.
- **Recommendations** never prioritize an account with coverage under 60. Changing weights rescores immediately; changing criteria names, or research older than 30 days, marks the account for a refresh. Earlier research is kept when you refresh.

## Run locally

```
cp .env.example .env        # add keys
npm start                   # http://localhost:3000
npm run check:config        # what's configured, what's missing (add -- --live to verify the model ID)
```

Without any keys the app still runs: sample accounts, demo discovery and the guided demo work, and every live feature says what it needs.

## Modes

| Mode | When | Storage | Access |
|---|---|---|---|
| Public demo | `PUBLIC_DEMO=1`, or "Explore the demo" on the sign-in page | Nothing saved | No paid or writing endpoint can run |
| Single user | No Supabase variables | Browser (or the viewer's Claude account in the artifact) | `ACCESS_CODE` |
| Multi-user | `SUPABASE_URL` + `SUPABASE_ANON_KEY` | Postgres per workspace, row-level security | Email sign-in, httpOnly session cookie |

When you first sign in, accounts and playbooks already in that browser are offered for import. Nothing is uploaded until you click Import.

## Configuration

All variables are listed with comments in `.env.example`. Setup per service (Anthropic, Apollo, Supabase, HubSpot, n8n, GitHub, Vercel) is in `DEPLOYMENT.md` and `INTEGRATIONS.md`.

## Security

See `SECURITY.md`. In short: keys only on the server; fail-closed configuration; session cookies encrypted and httpOnly; CSRF header; RLS plus server-side workspace checks; secrets encrypted at rest; HMAC-signed webhooks with timestamps and replay protection; SSRF-safe fetches with DNS pinning; prompt-injection fencing; CSV-injection protection; distributed rate limits and daily quotas.

## Providers and their limits

### Apollo

| Use | Endpoint | Cost |
|---|---|---|
| Company search | `POST /api/v1/mixed_companies/search` | 1 credit per page |
| Company details | `POST /api/v1/organizations/bulk_enrich` (10 per call) | 1 credit per company |
| People search | `POST /api/v1/mixed_people/api_search` | 0 credits |
| People details | `POST /api/v1/people/bulk_match` (10 per call) | credits per match |

- The key needs access to each endpoint (or be a master key), and the plan must include it. Apollo also requires a work-email account for some search endpoints. A 401/403 shows Apollo's own message and these requirements; a 402 is shown as out of credits.
- Company search returns names and domains only. Industry, size, location, description and funding come from enrichment; without it they're Unknown.
- Industry must be Apollo's exact lowercase name. Technology filters use Apollo technology UIDs (`google_analytics`).
- There is no funding-stage filter in the search API. Stage is checked on enriched records: mismatches are hidden (toggle to show), unknowns are kept and marked "Stage unverified".
- People search returns first names and obfuscated last names, titles and an "email available" flag. Full names, profile URLs and business emails need enrichment. Personal emails and phone numbers are never requested.
- Department isn't an Apollo people-search filter; it's matched on job title and labeled as such.
- Display limit: 100 per page, 500 pages. Rate limits depend on your plan.

### Web search

Claude runs web searches and proposes companies. The server keeps a company only if one of its sources is a page the search actually returned, then fetches the company's homepage (through the SSRF-safe client) to check it names the company. DNS resolution alone isn't treated as proof. Results are slower, at most 15 per call, with more Unknown fields.

### HubSpot

Two paths. The Contacts page's quick sync upserts selected contacts by email. The Integrations page syncs companies and contacts with a dry run first: companies match by domain, contacts by email (or a provider-id property you map), duplicates in HubSpot are skipped and never merged, custom properties are checked before use, existing values are kept unless you turn that off (scores always update), and nothing is written until you approve the exact preview. Details and scopes: `INTEGRATIONS.md`.

### CSV and demo

CSV rows are labeled user-provided and checked against your filters with what the file contains. Demo companies and people are fictional, on `.example` domains, with no emails; accounts added from demo are tagged Demo.

## Running inside Claude

The published artifact version uses the viewer's own Claude account and stores data in their Claude account. It can't browse or call Apollo or HubSpot (keys stay on servers), so research works from pasted notes, playbook generation from pasted website text, and discovery and contacts run in Demo or CSV mode.

## Deploy

`DEPLOYMENT.md` covers Vercel, Supabase, GitHub and the order to do things in.

## Tests

```
npm install         # dev-only: an embedded Postgres (PGlite) for the database tests
npm test            # 123 unit, API and database tests, no network (node --test)
npm run test:e2e    # 86 browser checks against local mocks (Python Playwright)
npm run lint        # builds the page and syntax-checks every module and the page script
npm run eval:report # writes eval/reports/<dataset>.md
```

Database tests run the real migrations in embedded Postgres (PGlite) with row-level security enforced. Integrations are tested against scripted responses and local mocks. **No live Anthropic, Apollo, Supabase, HubSpot or n8n account has been exercised by these tests.** See `CHANGELOG.md` for what was verified and how.

## Docs

| File | Contents |
|---|---|
| `ARCHITECTURE.md` | Components, data flow, schema, request lifecycle |
| `SECURITY.md` | Threat model and controls |
| `INTEGRATIONS.md` | HubSpot, webhooks, n8n, Apollo, Anthropic: setup, permissions, endpoints, payloads |
| `EVALUATION.md` | Dataset format, metrics, review workflow, reports |
| `DEPLOYMENT.md` | Environment variables, migrations, Vercel, GitHub, checks |
| `CHANGELOG.md` | What changed, test counts, what is and isn't live-tested |
| `n8n/README.md` | Importing and testing the three workflows |
