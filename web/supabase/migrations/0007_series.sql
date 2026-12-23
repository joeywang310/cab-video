-- 套图：同一个人物、同一套设定，AI 规划多个分镜，一次生成一组
-- 每个分镜是一个独立的 generation_job，失败或不满意可以单独重新生成

create table public.series_shoots (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title          text not null check (char_length(title) between 1 and 100),
  character_id   uuid references public.characters (id) on delete set null,
  connector_id   uuid references public.ai_connectors (id) on delete set null,
  -- 本组设定：服装、场景、光线、风格，全组共用
  theme          text not null check (char_length(theme) between 1 and 2000),
  -- 分镜列表：[{"index": 1, "shot": "近景，正脸看镜头，手托下巴微笑"}]
  shots          jsonb not null default '[]'::jsonb,
  -- 生成参数，例如 {"model": "...", "size": "1024x1536"}
  params         jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index series_shoots_user_id_idx on public.series_shoots (user_id, created_at desc);

create trigger series_shoots_set_updated_at
  before update on public.series_shoots
  for each row execute function public.set_updated_at();

alter table public.series_shoots enable row level security;

create policy "owner can select" on public.series_shoots
  for select to authenticated using (user_id = (select auth.uid()));
create policy "owner can insert" on public.series_shoots
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "owner can update" on public.series_shoots
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "owner can delete" on public.series_shoots
  for delete to authenticated using (user_id = (select auth.uid()));

-- 任务属于哪组套图、第几个分镜。删套图时任务一起删（R2 文件由应用清理）
alter table public.generation_jobs
  add column if not exists series_id uuid references public.series_shoots (id) on delete cascade,
  add column if not exists shot_index integer;

create index if not exists generation_jobs_series_id_idx on public.generation_jobs (series_id, shot_index);
