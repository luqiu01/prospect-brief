-- Prospect Brief schema for Supabase (PostgreSQL 15+).
-- Every user-owned row belongs to a workspace; Row Level Security limits access to workspace members.
-- Integration secrets are stored only as server-side AES-GCM ciphertext (see lib/crypto.js).

-- gen_random_uuid() is built into PostgreSQL 13+.

-- ---------- people and workspaces ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  display_name text,
  created_at timestamptz not null default now()
);

create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  owner_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index if not exists workspace_members_user_idx on public.workspace_members (user_id);

-- Membership check used by every policy. SECURITY DEFINER so it can read memberships without recursion.
create or replace function public.is_member(ws uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = auth.uid());
$$;
create or replace function public.is_admin(ws uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = auth.uid() and m.role in ('owner', 'admin'));
$$;

-- The creator of a workspace becomes its owner.
create or replace function public.add_owner_membership() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.workspace_members (workspace_id, user_id, role) values (new.id, new.owner_id, 'owner') on conflict do nothing;
  return new;
end $$;
drop trigger if exists workspaces_owner on public.workspaces;
create trigger workspaces_owner after insert on public.workspaces for each row execute function public.add_owner_membership();

create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- ---------- sales data ----------
create table if not exists public.playbooks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id text not null,
  name text not null,
  status text not null default 'draft' check (status in ('draft', 'active', 'archived')),
  reviewed boolean not null default false,
  origin text,
  version integer not null default 1,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, client_id)
);

create table if not exists public.playbook_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  playbook_id uuid not null references public.playbooks (id) on delete cascade,
  version integer not null,
  note text,
  data jsonb not null,
  created_at timestamptz not null default now(),
  unique (playbook_id, version)
);

create table if not exists public.companies (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id text not null,
  name text not null,
  domain text,
  stage text not null default 'New',
  owner_id uuid references auth.users (id) on delete set null,
  lead_source text,
  campaign text,
  playbook_client_id text,
  icp_fit integer check (icp_fit between 0 and 100),
  intent integer check (intent between 0 and 100),
  coverage integer check (coverage between 0 and 100),
  recommendation text,
  researched_at timestamptz,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, client_id)
);
-- One company per normalized domain per workspace.
create unique index if not exists companies_domain_uq on public.companies (workspace_id, domain) where domain is not null;
create index if not exists companies_ws_stage_idx on public.companies (workspace_id, stage);

create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid references public.companies (id) on delete cascade,
  client_key text not null,
  name text,
  title text,
  email text,
  linkedin_url text,
  provider text,
  provider_id text,
  committee_role text,
  role_basis text check (role_basis in ('hypothesis', 'confirmed')),
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, client_key)
);
create unique index if not exists contacts_email_uq on public.contacts (workspace_id, lower(email)) where email is not null;
create unique index if not exists contacts_provider_uq on public.contacts (workspace_id, provider, provider_id) where provider_id is not null;
create index if not exists contacts_company_idx on public.contacts (company_id);

create table if not exists public.research_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid references public.companies (id) on delete cascade,
  playbook_client_id text,
  playbook_version integer,
  research_type text not null default 'account' check (research_type in ('account', 'batch', 'playbook', 'outreach', 'discovery', 'evaluation')),
  status text not null check (status in ('running', 'succeeded', 'failed')),
  error text,
  model text,
  result jsonb,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists research_runs_company_idx on public.research_runs (workspace_id, company_id, started_at desc);

create table if not exists public.evidence (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  research_run_id uuid not null references public.research_runs (id) on delete cascade,
  claim_id text not null,
  status text not null check (status in ('verified', 'provider', 'user', 'inference', 'conflicting', 'unknown')),
  claim text not null,
  source_id text,
  source_url text,
  source_title text,
  quote text,
  matched boolean,
  retrieved_at timestamptz,
  published_at text,
  created_at timestamptz not null default now()
);
create index if not exists evidence_run_idx on public.evidence (research_run_id);

create table if not exists public.scorecards (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  research_run_id uuid references public.research_runs (id) on delete set null,
  icp_fit integer, intent integer, coverage integer,
  recommendation text,
  criteria jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.sequences (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid references public.companies (id) on delete cascade,
  name text not null default 'Sequence',
  campaign text,
  steps jsonb not null default '[]'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'active', 'paused', 'finished')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.activities (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid references public.companies (id) on delete cascade,
  contact_id uuid references public.contacts (id) on delete set null,
  client_id text not null,
  type text not null,
  channel text,
  campaign text,
  variant text,
  subject text,
  body text,
  outcome text check (outcome in ('sent', 'no reply', 'replied', 'positive reply', 'meeting', 'bounced') or outcome is null),
  occurred_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb,
  unique (workspace_id, client_id)
);
create index if not exists activities_company_idx on public.activities (workspace_id, company_id, occurred_at desc);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid references public.companies (id) on delete cascade,
  contact_id uuid references public.contacts (id) on delete set null,
  client_id text not null,
  title text not null,
  due_at timestamptz,
  done_at timestamptz,
  assignee_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (workspace_id, client_id)
);

create table if not exists public.stage_history (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  from_stage text,
  to_stage text not null,
  changed_at timestamptz not null default now()
);
create index if not exists stage_history_company_idx on public.stage_history (company_id, changed_at);

-- ---------- integrations and logs ----------
create table if not exists public.integration_settings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  provider text not null check (provider in ('hubspot', 'apollo', 'n8n', 'webhook')),
  config jsonb not null default '{}'::jsonb,       -- non-secret settings such as field mappings
  secret_ciphertext text,                          -- AES-256-GCM, decrypted only on the server
  status text not null default 'not_connected',
  last_tested_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now(),
  unique (workspace_id, provider)
);

create table if not exists public.webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  url text not null check (url like 'https://%'),
  secret_ciphertext text not null,
  events text[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.webhook_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces (id) on delete cascade,
  endpoint_id uuid references public.webhook_endpoints (id) on delete set null,
  direction text not null check (direction in ('in', 'out')),
  event_id text not null,
  event_type text not null,
  status text not null check (status in ('pending', 'delivered', 'failed', 'accepted', 'rejected', 'duplicate')),
  attempts integer not null default 0,
  response_status integer,
  error text,
  payload jsonb,
  created_at timestamptz not null default now(),
  delivered_at timestamptz,
  unique (direction, event_id, endpoint_id)
);
-- Inbound events are processed once per workspace.
create unique index if not exists webhook_in_once on public.webhook_logs (workspace_id, event_id) where direction = 'in';

create table if not exists public.crm_sync_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  provider text not null default 'hubspot',
  mode text not null check (mode in ('dry_run', 'write', 'import')),
  status text not null check (status in ('running', 'succeeded', 'partial', 'failed')),
  summary jsonb not null default '{}'::jsonb,
  results jsonb not null default '[]'::jsonb,
  approved_by uuid references auth.users (id) on delete set null,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table if not exists public.usage_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  provider text not null,
  model text,
  operation text not null,
  research_type text,
  company_client_id text,
  playbook_client_id text,
  input_tokens integer, output_tokens integer, cache_read_tokens integer, cache_write_tokens integer,
  web_searches integer,
  apollo_credits_est numeric,
  latency_ms integer,
  status text not null check (status in ('ok', 'error')),
  retries integer not null default 0,
  error_category text,
  created_at timestamptz not null default now()
);
create index if not exists usage_ws_time_idx on public.usage_logs (workspace_id, created_at desc);

create table if not exists public.model_prices (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  provider text not null,
  model text not null,
  input_per_mtok numeric, output_per_mtok numeric, cache_read_per_mtok numeric, cache_write_per_mtok numeric,
  web_search_per_1k numeric,
  effective_from date not null,
  source_url text not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, provider, model, effective_from)
);

create table if not exists public.evaluation_records (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  dataset text not null,
  is_synthetic boolean not null default false,
  task_id text not null,
  method text not null default 'ai' check (method in ('ai', 'manual')),
  field text not null,
  expected text,
  actual text,
  verdict text check (verdict in ('correct', 'incorrect', 'unsupported', 'unknown')),
  cited boolean, citation_valid boolean,
  research_seconds numeric, review_seconds numeric, manual_seconds numeric,
  cost_usd numeric,
  reviewer_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  type text not null check (type in ('batch_research', 'crm_sync')),
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'partial', 'failed', 'cancelled')),
  total integer not null default 0, done integer not null default 0, failed integer not null default 0,
  attempts integer not null default 0,
  payload jsonb not null default '{}'::jsonb,
  result jsonb not null default '[]'::jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- rate limits (service role only) ----------
create table if not exists public.rate_limits (
  key text primary key,
  window_start timestamptz not null,
  count integer not null
);
create or replace function public.rate_limit_hit(p_key text, p_window_seconds integer, p_limit integer)
returns table (allowed boolean, remaining integer, reset_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare r public.rate_limits;
begin
  insert into public.rate_limits as rl (key, window_start, count) values (p_key, now(), 1)
  on conflict (key) do update set
    count = case when rl.window_start < now() - make_interval(secs => p_window_seconds) then 1 else rl.count + 1 end,
    window_start = case when rl.window_start < now() - make_interval(secs => p_window_seconds) then now() else rl.window_start end
  returning * into r;
  return query select r.count <= p_limit, greatest(p_limit - r.count, 0), r.window_start + make_interval(secs => p_window_seconds);
end $$;
revoke all on function public.rate_limit_hit(text, integer, integer) from public;

-- ---------- triggers ----------
drop trigger if exists t_companies_touch on public.companies;
create trigger t_companies_touch before update on public.companies for each row execute function public.touch_updated_at();
drop trigger if exists t_contacts_touch on public.contacts;
create trigger t_contacts_touch before update on public.contacts for each row execute function public.touch_updated_at();
drop trigger if exists t_playbooks_touch on public.playbooks;
create trigger t_playbooks_touch before update on public.playbooks for each row execute function public.touch_updated_at();

-- Stage changes are recorded automatically.
create or replace function public.record_stage_change() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' or new.stage is distinct from old.stage then
    insert into public.stage_history (workspace_id, company_id, from_stage, to_stage) values (new.workspace_id, new.id, case when tg_op = 'UPDATE' then old.stage end, new.stage);
  end if;
  return new;
end $$;
drop trigger if exists t_companies_stage on public.companies;
create trigger t_companies_stage after insert or update of stage on public.companies for each row execute function public.record_stage_change();

-- ---------- row level security ----------
alter table public.profiles enable row level security;
create policy profiles_self on public.profiles for all using (id = auth.uid()) with check (id = auth.uid());

alter table public.workspaces enable row level security;
create policy ws_select on public.workspaces for select using (public.is_member(id) or owner_id = auth.uid());
create policy ws_insert on public.workspaces for insert with check (owner_id = auth.uid());
create policy ws_update on public.workspaces for update using (public.is_admin(id)) with check (public.is_admin(id));
create policy ws_delete on public.workspaces for delete using (owner_id = auth.uid());

alter table public.workspace_members enable row level security;
create policy wm_select on public.workspace_members for select using (public.is_member(workspace_id));
create policy wm_admin on public.workspace_members for all using (public.is_admin(workspace_id)) with check (public.is_admin(workspace_id));

do $$
declare t text;
begin
  foreach t in array array['playbooks', 'playbook_versions', 'companies', 'contacts', 'research_runs', 'evidence', 'scorecards', 'sequences', 'activities', 'tasks', 'stage_history', 'crm_sync_runs', 'usage_logs', 'model_prices', 'evaluation_records', 'jobs', 'webhook_logs']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_member', t);
    execute format('create policy %I on public.%I for all using (public.is_member(workspace_id)) with check (public.is_member(workspace_id))', t || '_member', t);
  end loop;
end $$;

-- Secrets: members can see that an integration exists, but only admins can change it.
-- The ciphertext column is never selected by the app's browser-facing API.
alter table public.integration_settings enable row level security;
create policy integ_select on public.integration_settings for select using (public.is_member(workspace_id));
create policy integ_write on public.integration_settings for all using (public.is_admin(workspace_id)) with check (public.is_admin(workspace_id));
alter table public.webhook_endpoints enable row level security;
create policy hooks_select on public.webhook_endpoints for select using (public.is_member(workspace_id));
create policy hooks_write on public.webhook_endpoints for all using (public.is_admin(workspace_id)) with check (public.is_admin(workspace_id));

alter table public.rate_limits enable row level security; -- no policies: service role only
