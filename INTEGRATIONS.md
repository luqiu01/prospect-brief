# Integrations

Status legend used below: **code + mock-tested** means the code path is covered by automated tests against scripted responses or local mocks. None of these integrations has been run against a live account in this repository's tests.

## Anthropic (code + mock-tested)

- `ANTHROPIC_API_KEY`, optional `ANTHROPIC_MODEL`. The configured model is **not assumed valid**: Integrations > Check model (or `npm run check:config -- --live`) calls `GET /v1/models/{id}` and reports `model_not_found`, `bad_key` or `unreachable`.
- Every call records provider, model, input/output/cache tokens, web searches, latency, status, retries and error category (`lib/anthropic.js` → `lib/usage.js`).
- Retries: timeouts, 5xx, 529 and short 429s, at most 2–3, within the route's time budget.

## Apollo (code + mock-tested)

See README "Providers and their limits". Credit use is recorded as an **estimate** (`apollo_credits_est`) separately from AI usage; Apollo's billing page is the authority.

## HubSpot (code + mock-tested)

### Private app scopes

| Feature | Scopes |
|---|---|
| Test connection, import | `crm.objects.companies.read`, `crm.objects.contacts.read` |
| Property checks | `crm.schemas.companies.read`, `crm.schemas.contacts.read` |
| Sync | `crm.objects.companies.write`, `crm.objects.contacts.write` |
| n8n "Create HubSpot task" node | The tasks/engagements scope your portal lists for the Tasks API (check in the private app's scope list) |

Single-user mode reads `HUBSPOT_TOKEN`. Multi-user mode: an owner or admin pastes the token on the Integrations page; it is encrypted with `INTEGRATION_ENC_KEY` and never returned to the browser.

### Flow

1. **Test connection** reads one company and one contact and loads writable properties.
2. **Field mapping** (defaults in `lib/providers/hubspot.js`):
   - company: name→`name`, domain→`domain`, website→`website`, summary→`description`, icpFit→`prospect_icp_fit`, intent→`prospect_buying_intent`, coverage→`prospect_evidence_coverage`, recommendation→`prospect_recommendation`
   - contact: email→`email`, firstName→`firstname`, lastName→`lastname`, title→`jobtitle`, company→`company`, committeeRole→`prospect_committee_role` (only confirmed roles are sent), providerId→(empty)
   - The `prospect_*` properties are **not created for you**. Create them in HubSpot (Settings > Properties; number for scores, single-line text for the rest) or clear the mapping. A mapped property that doesn't exist is skipped and listed in the preview.
   - "Only fill empty HubSpot fields" (default on) leaves values a person already entered; score properties always update.
3. **Preview (dry run)**: companies matched by domain, contacts by email (or by the provider-id property if mapped). More than one HubSpot match → skipped with a reason (never merged or overwritten). No domain / no email → skipped. Nothing is written. The plan is signed by the server (HMAC, 30-minute expiry, bound to the workspace and user).
4. **Approve and apply**: the server refuses (`approval_required`) without `approved: true`, and refuses (`plan_mismatch`) if a single field differs from the previewed plan. Companies are written first, then contacts, then contact→company associations (v4 default association). Results are per record: created, updated, unchanged, skipped, failed, associated. Status is succeeded, partial or failed.
5. **History**: every preview and write is stored (`crm_sync_runs`, or memory in single-user mode). Failed records can be previewed again and re-applied.
6. **Import**: pages of 100 companies; new domains become accounts with lead source `hubspot`, existing domains are skipped.

Batches: up to 100 companies and 300 contacts per preview; the page steps through larger lists in batches.

Endpoints used: `GET /crm/v3/objects/{companies|contacts}`, `GET /crm/v3/properties/{object}`, `POST /crm/v3/objects/{object}/search`, `POST|PATCH /crm/v3/objects/{object}[/{id}]`, `PUT /crm/v4/objects/contacts/{id}/associations/default/companies/{id}`.

The older Contacts-page quick sync (`api/hubspot.js`) still upserts selected contacts by email after a lawful-basis confirmation.

## Webhooks and n8n (code + mock-tested; workflows not executed)

### Outbound events

`account.created`, `contact.added`, `research.completed`, `research.failed`, `lead.qualified`, `stage.changed`, `crm.sync.completed`, `crm.sync.failed` (plus `ping` from "Send test event").

```
POST <your endpoint>
content-type: application/json
x-pb-event-id: evt_<uuid>
x-pb-event-type: research.completed
x-pb-signature: t=1764700000,v1=<hex HMAC-SHA256(secret, "1764700000.<raw body>")>

{"id":"evt_…","type":"research.completed","created":"2026-12-02T17:01:00.000Z","workspace":"<uuid|null>","data":{…}}
```

Samples for each event are in `n8n/samples/`. Verify by recomputing the HMAC over `t + "." + raw body`, rejecting timestamps older than 5 minutes, and ignoring event ids you've seen. Delivery: up to 3 attempts (0.5 s, 2 s backoff), 8 s timeout each, 4xx other than 408/429 not retried. Every attempt is logged; failed deliveries can be retried from Integrations. The app works the same when no endpoint is configured or n8n is down.

Configure: multi-user mode on the Integrations page (owners/admins; https, public hosts only; secret shown once). Single-user mode with `N8N_WEBHOOK_URL`, `N8N_WEBHOOK_SECRET`, `WEBHOOK_EVENTS`.

### Inbound

`POST /api/webhooks?inbound=1` with headers `x-pb-signature` (same scheme), `x-pb-event-id` (8–100 chars, unique), and in multi-user mode `x-pb-workspace: <workspace uuid>`. The secret is the workspace's `n8n` integration secret (store it with an admin-only insert into `integration_settings`, provider `n8n`, encrypted via the app; see DEPLOYMENT.md) or `WEBHOOK_INBOUND_SECRET` in single-user mode.

| type | data | Result |
|---|---|---|
| `account.created` | `{company, website?, notes?, source?}` | Creates the account (multi-user mode). 409 if the domain exists. Single-user mode accepts but can't store (no server database). |
| `research.request` | `{company, website?, notes?, source?, playbook?}` | Runs research (paid; daily quota `QUOTA_INBOUND_RESEARCH_PER_DAY`, default 50). In multi-user mode the result is saved on the account (matched by domain, created if new) with a "review before acting" banner. Returns scores, summary, `companyId`, `reviewRequired: true`. Emits `research.completed` and, if prioritized, `lead.qualified`. |
| `crm.sync.request` | `{companyId \| domain, approvedBy, dryRun?}` | Multi-user mode. HubSpot sync of one account and its contacts with the same matching and fill-empty rules as the Integrations page. `approvedBy` (the person who approved in n8n) is required unless `dryRun`. Recorded in Sync history with `via: n8n`. |
| `report.weekly` | `{days?: 1–90}` | Pipeline counts, last-period outreach and rates, usage totals, all from stored rows. Multi-user mode only. |

Replays (same event id) return `{"status":"duplicate"}` without side effects.

### n8n workflows

See `n8n/README.md`. Three files: lead qualification, CRM automation, weekly GTM report. They have been validated as JSON (node names and connections), and their signature-verification and signing code has been executed in a test sandbox against this server's signer. **They have not been imported into or run on an n8n instance.**

## Supabase (code + tested against the real migrations in embedded Postgres)

Auth REST (`/auth/v1/signup`, `token?grant_type=password|refresh_token`, `logout`, `user`) and PostgREST. The test double (`tests/fakeSupabase.mjs`) implements those endpoints over PGlite running `supabase/migrations/*.sql` with the `authenticated` role, so RLS is enforced as written. It is not the real Supabase service.
