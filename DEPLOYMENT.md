# Deployment

## 1. GitHub

```
git init && git add . && git commit -m "Prospect Brief"
gh repo create prospect-brief --private --source . --push
```

`.env` is not committed (keep it out; `.env.example` lists every variable). `node_modules` is only needed for tests (PGlite); the app itself has no runtime dependencies.

## 2. Pick a mode

- **Single user**: set `ANTHROPIC_API_KEY` and a 16+ character `ACCESS_CODE`. Skip step 3.
- **Multi-user**: do step 3.
- **Public showcase**: set `PUBLIC_DEMO=1` and nothing else.

## 3. Supabase (multi-user)

1. Create a project. In Authentication > Providers, keep Email enabled. Decide whether to require email confirmation (the page handles both).
2. Run the migrations in order in the SQL editor (or `supabase db push` with the CLI):
   - `supabase/migrations/0001_init.sql`
   - `supabase/migrations/0002_usage_eval.sql`
3. Copy Project URL → `SUPABASE_URL`, anon key → `SUPABASE_ANON_KEY`, service_role key → `SUPABASE_SERVICE_ROLE_KEY` (server only).
4. Generate `SESSION_SECRET` and `INTEGRATION_ENC_KEY`: `openssl rand -hex 32` each.
5. Under Authentication > URL configuration, set the Site URL to your deployed domain.

Inbound n8n secret for a workspace (until there's a UI for it): run once on the server, with the env loaded,

```
node -e 'import("./lib/crypto.js").then(({encrypt})=>console.log(encrypt(process.argv[1])))' "<your-inbound-secret>"
```

and insert the output in the SQL editor:

```sql
insert into public.integration_settings (workspace_id, provider, secret_ciphertext, status)
values ('<workspace uuid>', 'n8n', '<output>', 'connected')
on conflict (workspace_id, provider) do update set secret_ciphertext = excluded.secret_ciphertext;
```

## 4. Vercel

1. Import the GitHub repo. Framework: Other. `vercel.json` sets the build (`npm run build` → `public/`) and each function's `maxDuration` (research and inbound webhooks 90 s, most others 60 s or less). Your plan must allow those durations; on a plan with lower limits, research uses its 80 s budget and returns a timeout error instead of hanging.
2. Add environment variables from `.env.example` for your mode. `TRUST_PROXY` is implied on Vercel.
3. Deploy, then open `/api/health`: `ok: true` means research can run; `misconfigured: true` lists nothing (by design) — run `npm run check:config` locally with the same env to see why.
4. Optional domain, e.g. `brief.luciamakes.com`.

## 5. Integrations

- Anthropic: Integrations > Check model.
- Apollo: `APOLLO_API_KEY` (see README for plan requirements).
- HubSpot: create a private app with the scopes in INTEGRATIONS.md; single-user `HUBSPOT_TOKEN`, multi-user paste on Integrations. Create any `prospect_*` properties you want to sync. Test connection → Check against HubSpot → Preview → Approve.
- n8n: see `n8n/README.md`.

## 6. Checks after deploy

```
npm run check:config -- --live   # with production env vars loaded locally
```

Then in the app: sign up, create an account, research it, confirm it appears in AI usage, add a price, sign in from a second browser and confirm the account is there, sign up a second user and confirm they see nothing.

## Local development

```
npm install            # only for tests (PGlite)
npm start              # builds the page and serves on :3000
npm test               # unit, API, database tests
npm run test:e2e       # needs: pip install playwright && python -m playwright install chromium
npm run lint
```
