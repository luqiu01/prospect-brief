# n8n workflows

Three importable workflows (n8n 1.x). `build.py` regenerates them.

**Status: not executed.** These files were validated as JSON (every connection points to a real node), and their Code nodes (signature verification, request signing, lead validation, metric calculation) were executed in automated tests against Prospect Brief's own signer and verifier. They have **not** been imported into or run on an n8n instance. Node parameter shapes can differ between n8n versions; check each node after import.

| File | Flow | Prospect Brief side |
|---|---|---|
| `01-lead-qualification.json` | Form → webhook (header token) → validation → Apollo enrichment (optional) → AI research + ICP scoring → Slack review request | Inbound `research.request`; the result is saved on the account (created if new), marked "researched by an automation" for review |
| `02-crm-automation.json` | `lead.qualified` event → signature check → Slack approve/reject links → wait → signed `crm.sync.request` → follow-up task in HubSpot → Slack log | Plans and applies the HubSpot sync with the same rules as the Integrations page; Sync history records `via: n8n` and the approver |
| `03-weekly-gtm-report.json` | Monday 8:00 → signed `report.weekly` → metrics → Claude draft from those numbers only → Slack (labeled DRAFT, raw numbers included) | Counts from stored companies, activities, stage history and usage |

Workflows 2 and 3, and storing results from workflow 1, need multi-user (Supabase) mode.

## Setup

1. **n8n environment** (Settings or the container env):
   ```
   NODE_FUNCTION_ALLOW_BUILTIN=crypto
   PB_BASE_URL=https://your-prospect-brief.example.com
   PB_WORKSPACE_ID=<workspace uuid>            # Settings page in Prospect Brief, or the workspaces table
   PB_INBOUND_SECRET=<inbound secret>          # same value stored for the workspace (DEPLOYMENT.md step 3)
   PB_WEBHOOK_SECRET=<endpoint signing secret> # shown once when you add the endpoint in Integrations
   PB_REPORT_MODEL=<Anthropic model ID you verified>
   PB_APPROVER_NAME=<name recorded as approver> # optional
   ```
2. **Credentials** in n8n:
   - Header Auth "Lead form token": header name of your choice (e.g. `x-form-token`) and a long random value; your form sends it.
   - Header Auth "Apollo API key": name `X-Api-Key`, value your Apollo key (optional; enrichment failures don't stop the flow).
   - Header Auth "Anthropic API key": name `x-api-key`.
   - HubSpot App Token: a private app token that can create tasks.
   - Slack: a bot with `chat:write`, invited to the channels named in the Slack nodes (edit names to yours).
3. **Import**: Workflows > Import from file, for each JSON. Attach the credentials, then activate.
4. **Subscribe events** in Prospect Brief > Integrations > Webhooks: add the production URL of workflow 2's "Qualified account webhook" (`/webhook/prospect-brief-qualified`) with `lead.qualified`.

## Testing

- Workflow 1: `curl -X POST "$N8N/webhook-test/prospect-brief-lead-form" -H "x-form-token: <token>" -H "content-type: application/json" -d @samples/form.lead.json`. Expect 202, then a Slack message with scores and a link to the account. Send `{"website":"bad"}` and expect 400 with errors.
- Workflow 2: in Prospect Brief, research an account that scores "prioritize", or use Integrations > Send test event (a `ping`; the workflow's IF path stops there). Open the Slack approve link; check Integrations > Sync history for a write with `via: n8n`.
- Workflow 3: open the workflow and click "Execute workflow". Expect a Slack post labeled DRAFT with the numbers.
- Signed inbound requests by hand: sign `t + "." + body` with HMAC-SHA256 using the inbound secret; samples in `samples/inbound.*.json`.

Prospect Brief works the same with n8n disconnected: events that can't be delivered are logged as failed and can be retried.
