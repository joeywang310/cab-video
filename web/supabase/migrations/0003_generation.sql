-- 生成任务与素材
-- generation_jobs.status:
--   awaiting_upload  手动连接器：等你在厂商网站生成后上传
--   running          API 连接器：服务端生成中
--   succeeded        至少有一个产物
--   failed           API 调用失败，error 里有原因
-- 文件本身存 R2，assets 只存对象 key 和元数据

create table public.generation_jobs (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users (id) on delete cascade,
  type             text not null default 'image' check (type in ('image')),
  connector_id     uuid references public.ai_connectors (id) on delete set null,
  -- 连接器被删或改名后仍能看出当时用的是哪个
  connector_name   text not null,
  driver           text not null,
  template_id      uuid references public.prompt_templates (id) on delete set null,
  template_version integer,
  prompt           text not null check (char_length(prompt) between 1 and 8000),
  variables        jsonb not null default '{}'::jsonb,
  -- 生成参数，例如 {"model": "...", "size": "1024x1536", "n": 2}
  params           jsonb not null default '{}'::jsonb,
  status           text not null check (status in ('awaiting_upload', 'running', 'succeeded', 'failed')),
  error            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  completed_at     timestamptz
);

create index generation_jobs_user_id_idx on public.generation_jobs (user_id, created_at desc);

create trigger generation_jobs_set_updated_at
  before update on public.generation_jobs
  for each row execute function public.set_updated_at();

create table public.assets (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  job_id     uuid references public.generation_jobs (id) on delete cascade,
  type       text not null check (type in ('image', 'video')),
  source     text not null check (source in ('api', 'upload')),
  r2_key     text not null unique,
  mime_type  text not null,
  size_bytes bigint not null,
  width      integer,
  height     integer,
  created_at timestamptz not null default now()
);

create index assets_user_id_idx on public.assets (user_id, created_at desc);
create index assets_job_id_idx on public.assets (job_id);

alter table public.generation_jobs enable row level security;
alter table public.assets enable row level security;

create policy "owner can select" on public.generation_jobs
  for select to authenticated using (user_id = (select auth.uid()));
create policy "owner can insert" on public.generation_jobs
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "owner can update" on public.generation_jobs
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "owner can delete" on public.generation_jobs
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "owner can select" on public.assets
  for select to authenticated using (user_id = (select auth.uid()));
create policy "owner can insert" on public.assets
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "owner can delete" on public.assets
  for delete to authenticated using (user_id = (select auth.uid()));
