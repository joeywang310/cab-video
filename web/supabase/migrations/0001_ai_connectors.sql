-- AI 连接器
-- driver:
--   manual             无 API 的厂商（如 Muse），任务由人工上传产物完成
--   openai_compatible  兼容 OpenAI 协议的 HTTP 接口

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table public.ai_connectors (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name          text not null check (char_length(name) between 1 and 64),
  driver        text not null check (driver in ('manual', 'openai_compatible')),
  capabilities  text[] not null default '{}'
                check (capabilities <@ array['image', 'video', 'text']::text[]),
  base_url      text,
  -- AES-256-GCM 密文，格式 iv.tag.ciphertext（base64url），只在服务端解密
  api_key_enc   text,
  api_key_last4 text,
  -- 每种能力对应的默认模型，例如 {"text": "deepseek-chat", "image": "..."}
  models        jsonb not null default '{}'::jsonb,
  -- 驱动专属配置，例如 manual 驱动的厂商网址
  config        jsonb not null default '{}'::jsonb,
  enabled       boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint openai_compatible_requires_base_url
    check (driver <> 'openai_compatible' or base_url is not null)
);

create index ai_connectors_user_id_idx on public.ai_connectors (user_id);

create trigger ai_connectors_set_updated_at
  before update on public.ai_connectors
  for each row execute function public.set_updated_at();

alter table public.ai_connectors enable row level security;

create policy "owner can select" on public.ai_connectors
  for select to authenticated using (user_id = (select auth.uid()));
create policy "owner can insert" on public.ai_connectors
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "owner can update" on public.ai_connectors
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "owner can delete" on public.ai_connectors
  for delete to authenticated using (user_id = (select auth.uid()));
