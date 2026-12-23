-- 套图发布记录：哪天发到哪个平台、手动记的点赞 / 收藏 / 评论数
-- 发出去之后回来填数字，慢慢就能看出哪种风格更受欢迎。可以重复执行
alter table public.series_shoots add column if not exists published_on date;
alter table public.series_shoots add column if not exists publish_platform text not null default '小红书';
alter table public.series_shoots add column if not exists publish_url text;
alter table public.series_shoots add column if not exists likes integer check (likes is null or likes >= 0);
alter table public.series_shoots add column if not exists collects integer check (collects is null or collects >= 0);
alter table public.series_shoots add column if not exists comments integer check (comments is null or comments >= 0);
alter table public.series_shoots add column if not exists stats_updated_at timestamptz;

create index if not exists series_shoots_published_on_idx on public.series_shoots (published_on desc);
