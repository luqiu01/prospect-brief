"""Generates the three importable n8n workflows in this folder. Run: python3 n8n/build.py
Node types and parameters target n8n 1.x (Webhook v2, Code v2, IF v2, HTTP Request v4.2, Slack v2.2, Wait v1.1).
These files have been checked for structure and their Code nodes executed in tests; they have NOT been imported
into or run on an n8n instance."""
import json, uuid, os
HERE = os.path.dirname(os.path.abspath(__file__))

VERIFY = r"""// Verifies the Prospect Brief signature: x-pb-signature = "t=<unix>,v1=<hex HMAC-SHA256(secret, t + '.' + rawBody)>".
// Needs NODE_FUNCTION_ALLOW_BUILTIN=crypto and PB_WEBHOOK_SECRET (the endpoint's signing secret) in n8n's environment.
const crypto = require('crypto');
const secret = $env.PB_WEBHOOK_SECRET;
if (!secret) throw new Error('Set PB_WEBHOOK_SECRET in the n8n environment');
const item = $input.first();
const headers = item.json.headers || {};
let raw;
try { raw = (await this.helpers.getBinaryDataBuffer(0, 'data')).toString('utf8'); } catch (e) { raw = JSON.stringify(item.json.body); }
const parts = Object.fromEntries(String(headers['x-pb-signature'] || '').split(',').map(p => p.trim().split('=')));
const ts = Number(parts.t);
if (!ts || !parts.v1) throw new Error('Missing signature');
if (Math.abs(Date.now() / 1000 - ts) > 300) throw new Error('Stale signature');
const expected = crypto.createHmac('sha256', secret).update(ts + '.' + raw).digest('hex');
if (expected.length !== parts.v1.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1))) throw new Error('Bad signature');
const event = JSON.parse(raw);
// Replay protection on the n8n side: remember event ids for 24 hours in workflow static data.
const seen = $getWorkflowStaticData('global');
seen.ids = seen.ids || {};
if (seen.ids[event.id]) return [];
seen.ids[event.id] = Date.now();
for (const [k, t] of Object.entries(seen.ids)) if (Date.now() - t > 86400000) delete seen.ids[k];
return [{ json: event }];"""

SIGN = r"""// Signs a request to Prospect Brief's inbound webhook. Needs PB_INBOUND_SECRET (the workspace's n8n secret,
// or WEBHOOK_INBOUND_SECRET in single-user mode) and NODE_FUNCTION_ALLOW_BUILTIN=crypto.
const crypto = require('crypto');
const secret = $env.PB_INBOUND_SECRET;
if (!secret) throw new Error('Set PB_INBOUND_SECRET in the n8n environment');
return $input.all().map((item) => {
  const body = JSON.stringify(item.json.request);
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', secret).update(ts + '.' + body).digest('hex');
  return { json: { raw: body, signature: `t=${ts},v1=${sig}`, eventId: 'n8n_' + crypto.randomUUID(), request: item.json.request } };
});"""

def node(name, typ, ver, pos, params, **kw):
    n = {"parameters": params, "id": str(uuid.uuid5(uuid.NAMESPACE_URL, name + typ)), "name": name, "type": typ, "typeVersion": ver, "position": pos}
    n.update(kw); return n
def signed_webhook(name, path, pos):
    return node(name, "n8n-nodes-base.webhook", 2, pos, {"httpMethod": "POST", "path": path, "responseMode": "onReceived", "options": {"rawBody": True}}, webhookId=str(uuid.uuid5(uuid.NAMESPACE_URL, path)))
def code(name, js, pos): return node(name, "n8n-nodes-base.code", 2, pos, {"jsCode": js})
def inbound_http(name, pos, timeout=95000):
    return node(name, "n8n-nodes-base.httpRequest", 4.2, pos, {"method": "POST", "url": "={{ $env.PB_BASE_URL }}/api/webhooks?inbound=1", "sendHeaders": True, "headerParameters": {"parameters": [{"name": "x-pb-signature", "value": "={{ $json.signature }}"}, {"name": "x-pb-event-id", "value": "={{ $json.eventId }}"}, {"name": "x-pb-workspace", "value": "={{ $env.PB_WORKSPACE_ID }}"}]}, "sendBody": True, "contentType": "raw", "rawContentType": "application/json", "body": "={{ $json.raw }}", "options": {"timeout": timeout, "response": {"response": {"neverError": True, "fullResponse": True}}}})
def slack(name, pos, channel, text):
    return node(name, "n8n-nodes-base.slack", 2.2, pos, {"select": "channel", "channelId": {"__rl": True, "mode": "name", "value": channel}, "text": text, "otherOptions": {}}, credentials={"slackApi": {"id": "", "name": "Slack account"}})
def cond(left, op, right, typ="string"):
    return {"leftValue": left, "rightValue": right, "operator": {"type": typ, "operation": op}}
def iff(name, pos, conds, combinator="and"):
    return node(name, "n8n-nodes-base.if", 2, pos, {"conditions": {"options": {"caseSensitive": True, "typeValidation": "loose"}, "combinator": combinator, "conditions": conds}, "options": {}})
def respond(name, pos, code_, body):
    return node(name, "n8n-nodes-base.respondToWebhook", 1.1, pos, {"respondWith": "json", "responseBody": body, "options": {"responseCode": code_}})
def conn(pairs):
    c = {}
    for a, b, *idx in pairs:
        i = idx[0] if idx else 0
        c.setdefault(a, {"main": []})
        while len(c[a]["main"]) <= i: c[a]["main"].append([])
        c[a]["main"][i].append({"node": b, "type": "main", "index": 0})
    return c
def wf(name, nodes, connections, notes):
    return {"name": name, "nodes": nodes + [node("Setup notes", "n8n-nodes-base.stickyNote", 1, [-460, -320], {"content": notes, "height": 420, "width": 440})], "connections": connections, "settings": {"executionOrder": "v1"}, "pinData": {}, "meta": {"templateCredsSetupCompleted": False}, "tags": []}

# ---------- 1. Automated lead qualification ----------
VALIDATE = r"""// Data validation for a website form or other lead source.
const b = $input.first().json.body || {};
const errors = [];
const company = String(b.company || '').trim();
let website = String(b.website || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[\/?#]/)[0];
const email = String(b.email || '').trim();
if (!company || company.length > 200) errors.push('company is required (max 200 characters)');
if (website && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(website)) errors.push('website must be a domain like example.com');
if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.push('email is not valid');
if (!website && email && !/@(gmail|yahoo|outlook|hotmail|icloud|aol)\./i.test(email)) website = email.split('@')[1].toLowerCase();
return [{ json: { valid: errors.length === 0, errors, lead: { company, website, email, name: String(b.name || '').slice(0, 120), message: String(b.message || '').slice(0, 2000), source: String(b.source || 'website form').slice(0, 40) } } }];"""
BUILD_RESEARCH = r"""// Combine the lead with Apollo enrichment (if it returned anything) into a research request.
const lead = $('Validate lead').first().json.lead;
const org = ($input.first().json.body || $input.first().json).organization || null;
const notes = [];
if (lead.message) notes.push('Form message: ' + lead.message);
if (lead.name || lead.email) notes.push('Submitted by: ' + [lead.name, lead.email].filter(Boolean).join(', '));
if (org) notes.push('Apollo enrichment: ' + [org.industry, org.estimated_num_employees ? org.estimated_num_employees + ' employees' : '', [org.city, org.state, org.country].filter(Boolean).join(', ')].filter(Boolean).join('; '));
return [{ json: { request: { type: 'research.request', data: { company: lead.company, website: lead.website, notes: notes.join('\n'), source: lead.source } } } }];"""
w1 = wf("Prospect Brief: Automated Lead Qualification", [
    node("Lead form webhook", "n8n-nodes-base.webhook", 2, [0, 0], {"httpMethod": "POST", "path": "prospect-brief-lead-form", "authentication": "headerAuth", "responseMode": "responseNode", "options": {}}, webhookId=str(uuid.uuid5(uuid.NAMESPACE_URL, "lead-form")), credentials={"httpHeaderAuth": {"id": "", "name": "Lead form token"}}),
    code("Validate lead", VALIDATE, [220, 0]),
    iff("Valid?", [440, 0], [cond("={{ $json.valid }}", "true", "", "boolean")]),
    respond("Reject (400)", [660, 160], 400, "={{ { accepted: false, errors: $json.errors } }}"),
    respond("Accept (202)", [660, -160], 202, "={{ { accepted: true } }}"),
    node("Enrich company (Apollo)", "n8n-nodes-base.httpRequest", 4.2, [880, -160], {"method": "GET", "url": "https://api.apollo.io/api/v1/organizations/enrich", "authentication": "genericCredentialType", "genericAuthType": "httpHeaderAuth", "sendQuery": True, "queryParameters": {"parameters": [{"name": "domain", "value": "={{ $('Validate lead').first().json.lead.website }}"}]}, "options": {"timeout": 20000}}, credentials={"httpHeaderAuth": {"id": "", "name": "Apollo API key (X-Api-Key)"}}, onError="continueRegularOutput"),
    code("Build research request", BUILD_RESEARCH, [1100, -160]),
    code("Sign research request", SIGN, [1320, -160]),
    inbound_http("AI research + ICP scoring", [1540, -160]),
    iff("Research ok?", [1760, -160], [cond("={{ $json.statusCode }}", "equals", 200, "number")]),
    slack("Human review request", [1980, -260], "#sales-leads", "=New lead researched: *{{ $json.body.scores ? $('Validate lead').first().json.lead.company : '' }}*\nICP fit {{ $json.body.scores.fit ?? 'insufficient evidence' }}, intent {{ $json.body.scores.intent }}, evidence coverage {{ $json.body.scores.coverage }}, recommendation: {{ $json.body.scores.recommendation }}.\n{{ $json.body.summary }}\nReview the claims and sources before acting: {{ $env.PB_BASE_URL }}/#acct-{{ $json.body.companyId }}"),
    slack("Research failed alert", [1980, -60], "#sales-leads", "=Research failed for {{ $('Validate lead').first().json.lead.company }}: {{ $json.body.error || $json.statusCode }}. Add it in Prospect Brief manually."),
], conn([("Lead form webhook", "Validate lead"), ("Validate lead", "Valid?"), ("Valid?", "Accept (202)", 0), ("Valid?", "Reject (400)", 1), ("Accept (202)", "Enrich company (Apollo)"), ("Enrich company (Apollo)", "Build research request"), ("Build research request", "Sign research request"), ("Sign research request", "AI research + ICP scoring"), ("AI research + ICP scoring", "Research ok?"), ("Research ok?", "Human review request", 0), ("Research ok?", "Research failed alert", 1)]),
"## 1. Automated lead qualification\nForm → webhook (header token) → validation → Apollo enrichment (optional; failures continue) → Prospect Brief research and ICP scoring (signed inbound `research.request`; the result is saved on the account, marked for review) → Slack review request.\n\n**Credentials**: Header Auth `Lead form token` (your form sends it), Header Auth `Apollo API key` (name X-Api-Key), Slack.\n**Env**: PB_BASE_URL, PB_WORKSPACE_ID, PB_INBOUND_SECRET, NODE_FUNCTION_ALLOW_BUILTIN=crypto.\nSee n8n/README.md for testing.")

# ---------- 2. CRM automation ----------
APPROVAL_TEXT = "=*Approve HubSpot sync?* {{ $json.data.company }} qualified (fit {{ $json.data.scores.fit }}, intent {{ $json.data.scores.intent }}).\nApprove: {{ $execution.resumeUrl }}?decision=approve&by={{ encodeURIComponent($env.PB_APPROVER_NAME || 'Slack approver') }}\nReject: {{ $execution.resumeUrl }}?decision=reject\nThe sync creates or updates the company and its contacts in HubSpot, matching by domain and email, and only fills empty fields."
SYNC_REQ = r"""const ev = $('Verify signature').first().json;
const q = $input.first().json.query || {};
return [{ json: { request: { type: 'crm.sync.request', data: { companyId: ev.data.companyId, domain: ev.data.domain, approvedBy: String(q.by || 'n8n approver').slice(0, 120) } } } }];"""
w2 = wf("Prospect Brief: CRM Automation", [
    signed_webhook("Qualified account webhook", "prospect-brief-qualified", [0, 0]),
    code("Verify signature", VERIFY, [220, 0]),
    slack("Ask for approval", [440, 0], "#revops-approvals", APPROVAL_TEXT),
    node("Wait for decision", "n8n-nodes-base.wait", 1.1, [660, 0], {"resume": "webhook", "httpMethod": "GET", "limitWaitTime": True, "limitType": "afterTimeInterval", "resumeAmount": 3, "resumeUnit": "days", "options": {}}, webhookId=str(uuid.uuid5(uuid.NAMESPACE_URL, "crm-wait"))),
    iff("Approved?", [880, 0], [cond("={{ $json.query && $json.query.decision }}", "equals", "approve")]),
    node("Not approved", "n8n-nodes-base.noOp", 1, [1100, 160], {}),
    code("Build sync request", SYNC_REQ, [1100, -100]),
    code("Sign sync request", SIGN, [1320, -100]),
    inbound_http("HubSpot sync via Prospect Brief", [1540, -100], 60000),
    iff("Synced?", [1760, -100], [cond("={{ $json.statusCode }}", "equals", 200, "number"), cond("={{ $json.body.status }}", "notEquals", "failed")]),
    node("Create follow-up task", "n8n-nodes-base.httpRequest", 4.2, [1980, -200], {"method": "POST", "url": "https://api.hubapi.com/crm/v3/objects/tasks", "authentication": "predefinedCredentialType", "nodeCredentialType": "hubspotAppToken", "sendBody": True, "specifyBody": "json", "jsonBody": "={{ JSON.stringify({ properties: { hs_task_subject: 'Follow up: ' + $json.body.company, hs_task_body: 'Qualified in Prospect Brief and synced after approval. Review the account brief before reaching out.', hs_timestamp: new Date(Date.now() + 86400000).toISOString(), hs_task_status: 'NOT_STARTED', hs_task_priority: 'HIGH' }, associations: $json.body.companyHubspotId ? [{ to: { id: $json.body.companyHubspotId }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 192 }] }] : [] }) }}", "options": {}}, credentials={"hubspotAppToken": {"id": "", "name": "HubSpot private app"}}),
    slack("Log sync result", [2200, -200], "#revops-approvals", "=HubSpot sync {{ $('HubSpot sync via Prospect Brief').first().json.body.status }} for {{ $('HubSpot sync via Prospect Brief').first().json.body.company }}: {{ JSON.stringify($('HubSpot sync via Prospect Brief').first().json.body.summary) }}. Follow-up task created. Full history: Prospect Brief > Integrations > Sync history."),
    slack("Sync failure alert", [1980, 0], "#revops-approvals", "=HubSpot sync failed: {{ $json.body.error || JSON.stringify($json.body.summary) }}. Retry from Prospect Brief > Integrations."),
], conn([("Qualified account webhook", "Verify signature"), ("Verify signature", "Ask for approval"), ("Ask for approval", "Wait for decision"), ("Wait for decision", "Approved?"), ("Approved?", "Build sync request", 0), ("Approved?", "Not approved", 1), ("Build sync request", "Sign sync request"), ("Sign sync request", "HubSpot sync via Prospect Brief"), ("HubSpot sync via Prospect Brief", "Synced?"), ("Synced?", "Create follow-up task", 0), ("Synced?", "Sync failure alert", 1), ("Create follow-up task", "Log sync result")]),
"## 2. CRM automation\nPrevious step: subscribe this webhook to **lead.qualified** in Prospect Brief.\nQualified account → Slack approval (approve/reject links; anyone with the link can decide, so use a private channel) → signed `crm.sync.request` (Prospect Brief plans and applies the HubSpot sync, records it in Sync history with the approver) → follow-up task in HubSpot → Slack log.\n\n**Credentials**: Slack, HubSpot private app token (task scope).\n**Env**: PB_WEBHOOK_SECRET, PB_INBOUND_SECRET, PB_BASE_URL, PB_WORKSPACE_ID, PB_APPROVER_NAME (optional), NODE_FUNCTION_ALLOW_BUILTIN=crypto.\nNeeds Supabase sign-in mode with HubSpot connected for the workspace.")

# ---------- 3. Weekly GTM report ----------
CALC = r"""// Calculate the report's numbers. Rates are null when nothing was sent, never 0%.
const r = $input.first().json.body;
if (!r || r.status !== 'ok') throw new Error('Report fetch failed: ' + JSON.stringify(r));
const pct = (x) => x == null ? 'n/a' : (Math.round(x * 1000) / 10) + '%';
const metrics = {
  period_days: r.period.days, new_accounts: r.newAccounts, total_accounts: r.pipeline.totalAccounts, qualified: r.pipeline.qualified,
  touches_sent: r.lastPeriod.outreachVolume, accounts_contacted: r.lastPeriod.accountsContacted,
  reply_rate: pct(r.lastPeriod.replyRate), meeting_rate: pct(r.lastPeriod.meetingRate),
  meetings_total: r.pipeline.counts.meetings, opportunities_total: r.pipeline.counts.opportunities,
  stage_conversion: r.pipeline.stageConversion.map(s => `${s.from}→${s.to}: ${s.advanced}/${s.reached}`).join(', '),
  ai_requests: r.usage.requests, ai_failed: r.usage.failed, tokens: r.usage.inputTokens + r.usage.outputTokens, apollo_credits_estimate: r.usage.apolloCreditsEst,
};
return [{ json: { metrics } }];"""
PROMPT = "={{ JSON.stringify({ model: $env.PB_REPORT_MODEL, max_tokens: 700, messages: [{ role: 'user', content: 'Write a short weekly GTM update for a sales team in plain English: 4 to 6 sentences, then 3 bullet points of suggested focus for next week. Use only the numbers in this JSON. Do not invent numbers, names, causes or comparisons that are not in it. Say \"n/a\" rates mean nothing was sent.\\n\\n' + JSON.stringify($json.metrics) }] }) }}"
ASSEMBLE = r"""const m = $('Calculate metrics').first().json.metrics;
const ai = $input.first().json;
const draft = ai && ai.content && ai.content[0] && ai.content[0].text ? ai.content[0].text : '(AI draft unavailable this week.)';
const lines = Object.entries(m).map(([k, v]) => `• ${k.replace(/_/g, ' ')}: ${v}`);
return [{ json: { text: `*Weekly GTM report — DRAFT written by AI from the numbers below. Check before forwarding.*\n\n${draft}\n\n*Numbers (from Prospect Brief's stored activity):*\n${lines.join('\n')}` } }];"""
w3 = wf("Prospect Brief: Weekly GTM Report", [
    node("Every Monday 8:00", "n8n-nodes-base.scheduleTrigger", 1.2, [0, 0], {"rule": {"interval": [{"field": "weeks", "triggerAtDay": [1], "triggerAtHour": 8}]}}),
    code("Build report request", "return [{ json: { request: { type: 'report.weekly', data: { days: 7 } } } }];", [220, 0]),
    code("Sign report request", SIGN, [440, 0]),
    inbound_http("Retrieve pipeline and activity data", [660, 0], 30000),
    code("Calculate metrics", CALC, [880, 0]),
    node("Generate AI report draft", "n8n-nodes-base.httpRequest", 4.2, [1100, 0], {"method": "POST", "url": "https://api.anthropic.com/v1/messages", "authentication": "genericCredentialType", "genericAuthType": "httpHeaderAuth", "sendHeaders": True, "headerParameters": {"parameters": [{"name": "anthropic-version", "value": "2023-06-01"}]}, "sendBody": True, "specifyBody": "json", "jsonBody": PROMPT, "options": {"timeout": 60000}}, credentials={"httpHeaderAuth": {"id": "", "name": "Anthropic API key (x-api-key)"}}, onError="continueRegularOutput"),
    code("Assemble report", ASSEMBLE, [1320, 0]),
    slack("Send to authorized channel", [1540, 0], "#gtm-weekly", "={{ $json.text }}"),
], conn([("Every Monday 8:00", "Build report request"), ("Build report request", "Sign report request"), ("Sign report request", "Retrieve pipeline and activity data"), ("Retrieve pipeline and activity data", "Calculate metrics"), ("Calculate metrics", "Generate AI report draft"), ("Generate AI report draft", "Assemble report"), ("Assemble report", "Send to authorized channel")]),
"## 3. Weekly GTM report\nSchedule → signed `report.weekly` (counts from stored activities) → metrics → Claude drafts a summary from those numbers only → Slack, with the raw numbers and a DRAFT label.\n\n**Credentials**: Header Auth `Anthropic API key` (name x-api-key), Slack (limit the channel to people allowed to see pipeline data).\n**Env**: PB_BASE_URL, PB_WORKSPACE_ID, PB_INBOUND_SECRET, PB_REPORT_MODEL (a model ID you verified), NODE_FUNCTION_ALLOW_BUILTIN=crypto.\nNeeds Supabase sign-in mode.")

for fn in os.listdir(HERE):
    if fn.endswith(".json") and fn[:2].isdigit(): os.remove(os.path.join(HERE, fn))
for fn, w in [("01-lead-qualification.json", w1), ("02-crm-automation.json", w2), ("03-weekly-gtm-report.json", w3)]:
    with open(os.path.join(HERE, fn), "w") as f: json.dump(w, f, indent=2)

samples = {
  "form.lead.json": {"company": "Example Venue Co", "website": "example.com", "name": "Sam Rivera", "email": "sam@example.com", "message": "Interested in seating tools for our ballroom.", "source": "website form"},
  "account.created.json": {"id": "evt_00000000-0000-4000-8000-000000000001", "type": "account.created", "created": "2026-12-02T17:00:00.000Z", "workspace": "<workspace uuid>", "data": {"companyId": "acc_example", "company": "Example Venue Co", "domain": "example.com"}},
  "research.completed.json": {"id": "evt_00000000-0000-4000-8000-000000000002", "type": "research.completed", "created": "2026-12-02T17:01:00.000Z", "workspace": "<workspace uuid>", "data": {"company": "Example Venue Co", "companyId": "acc_example", "scores": {"fit": 82, "intent": 40, "coverage": 66, "recommendation": "prioritize"}}},
  "lead.qualified.json": {"id": "evt_00000000-0000-4000-8000-000000000005", "type": "lead.qualified", "created": "2026-12-02T17:01:01.000Z", "workspace": "<workspace uuid>", "data": {"company": "Example Venue Co", "companyId": "acc_example", "domain": "example.com", "scores": {"fit": 82, "intent": 40, "coverage": 66, "recommendation": "prioritize"}}},
  "stage.changed.json": {"id": "evt_00000000-0000-4000-8000-000000000003", "type": "stage.changed", "created": "2026-12-02T17:02:00.000Z", "workspace": "<workspace uuid>", "data": {"companyId": "acc_example", "company": "Example Venue Co", "domain": "example.com", "from": "Replied", "to": "Meeting"}},
  "crm.sync.failed.json": {"id": "evt_00000000-0000-4000-8000-000000000004", "type": "crm.sync.failed", "created": "2026-12-02T17:03:00.000Z", "workspace": "<workspace uuid>", "data": {"error": "HubSpot rejected the token (401)."}},
  "inbound.research.request.json": {"type": "research.request", "data": {"company": "Example Venue Co", "website": "example.com", "notes": "Optional notes"}},
  "inbound.crm.sync.request.json": {"type": "crm.sync.request", "data": {"companyId": "acc_example", "approvedBy": "Sam Rivera"}},
  "inbound.report.weekly.json": {"type": "report.weekly", "data": {"days": 7}},
}
os.makedirs(os.path.join(HERE, "samples"), exist_ok=True)
for k, v in samples.items():
    with open(os.path.join(HERE, "samples", k), "w") as f: json.dump(v, f, indent=2)
print("wrote 3 workflows and", len(samples), "samples")
