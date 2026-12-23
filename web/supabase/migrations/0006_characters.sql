-- 人物（脸模）：一组参考照 + 一段固定的外貌描述
-- 生成时把参考照和目标提示词一起发给支持参考图生图的模型，保持长相一致

create table public.characters (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 60),
  -- 固定外貌描述，每次生成拼在提示词前面
  description text not null default '' check (char_length(description) <= 2000),
  tags        text[] not null default '{}',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index characters_user_id_idx on public.characters (user_id, created_at desc);

create trigger characters_set_updated_at
  before update on public.characters
  for each row execute function public.set_updated_at();

-- 参考照。存 R2，这里只记 key
create table public.character_images (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  character_id uuid not null references public.characters (id) on delete cascade,
  r2_key       text not null unique,
  thumb_key    text,
  mime_type    text not null,
  size_bytes   bigint not null,
  width        integer,
  height       integer,
  -- 这张参考照拍的是什么角度，例如「正脸」「侧面」
  note         text not null default '',
  created_at   timestamptz not null default now()
);

create index character_images_character_id_idx on public.character_images (character_id, created_at);

alter table public.characters enable row level security;
alter table public.character_images enable row level security;

create policy "owner can select" on public.characters
  for select to authenticated using (user_id = (select auth.uid()));
create policy "owner can insert" on public.characters
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "owner can update" on public.characters
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "owner can delete" on public.characters
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "owner can select" on public.character_images
  for select to authenticated using (user_id = (select auth.uid()));
create policy "owner can insert" on public.character_images
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "owner can update" on public.character_images
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "owner can delete" on public.character_images
  for delete to authenticated using (user_id = (select auth.uid()));

-- 任务记录用了哪个人物；人物被删后任务仍在
alter table public.generation_jobs
  add column if not exists character_id uuid references public.characters (id) on delete set null;

create index if not exists generation_jobs_character_id_idx on public.generation_jobs (character_id);
