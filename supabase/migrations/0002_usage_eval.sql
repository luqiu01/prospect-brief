-- 0002: columns used by the AI usage & ROI and evaluation screens.
alter table public.model_prices add column if not exists note text;
alter table public.evaluation_records add column if not exists user_id uuid references auth.users (id) on delete set null;
alter table public.evaluation_records add column if not exists company_client_id text;
alter table public.evaluation_records add column if not exists failure text;
alter table public.evaluation_records add column if not exists reviewer text;
alter table public.evaluation_records add column if not exists metrics jsonb not null default '{}'::jsonb;
create index if not exists eval_ws_dataset_idx on public.evaluation_records (workspace_id, dataset, created_at desc);
create index if not exists activities_ws_time_idx on public.activities (workspace_id, occurred_at desc);
