-- 视频任务队列：套图页挑 1–6 张图提交，Muse 定时来取任务、出视频、直传 R2 后回填结果
-- Muse 那边只能主动访问网站（网站调不到它），所以用「排队 → 领取 → 完成」的轮询方式。可以重复执行

create table if not exists public.video_jobs (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default public.current_owner_id() references public.app_users (id) on delete cascade,
  series_id         uuid not null references public.series_shoots (id) on delete cascade,
  -- 套图里挑的图（assets.id），按顺序，一张对应一段约 10 秒的视频
  source_asset_ids  uuid[] not null check (cardinality(source_asset_ids) between 1 and 6),
  -- 全部片段共用的描述
  prompt            text not null check (char_length(prompt) between 1 and 2000),
  -- 每段的补充说明，和 source_asset_ids 一一对应，可以是空字符串
  clip_notes        text[] not null default '{}',
  -- 多段是否拼成一条
  stitch            boolean not null default true,
  status            text not null default 'pending'
                    check (status in ('pending', 'claimed', 'done', 'failed', 'cancelled')),
  claimed_at        timestamptz,
  finished_at       timestamptz,
  error             text,
  result_video_key  text,
  result_cover_key  text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists video_jobs_series_id_idx on public.video_jobs (series_id, created_at desc);
create index if not exists video_jobs_status_idx on public.video_jobs (status, created_at);

drop trigger if exists video_jobs_set_updated_at on public.video_jobs;
create trigger video_jobs_set_updated_at
  before update on public.video_jobs
  for each row execute function public.set_updated_at();

-- 和其他表一样只在服务端用 service role 读写，打开 RLS 且不建策略 = 前端直连一律拒绝
alter table public.video_jobs enable row level security;
