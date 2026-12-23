-- 自建用户和会话，不再使用 Supabase Auth
-- 单用户系统：所有数据默认归属到初始化出来的那个账号

create table public.app_users (
  id            uuid primary key default gen_random_uuid(),
  username      text not null unique check (char_length(username) between 1 and 60),
  -- scrypt$<salt base64>$<hash base64>，哈希在应用侧计算
  password_hash text not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create trigger app_users_set_updated_at
  before update on public.app_users
  for each row execute function public.set_updated_at();

-- 登录会话。只存 token 的 sha256，泄露数据库也拿不到可用的 token
create table public.app_sessions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.app_users (id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index app_sessions_user_id_idx on public.app_sessions (user_id);
create index app_sessions_expires_at_idx on public.app_sessions (expires_at);

-- 这两个表只由服务端角色读写，不开放给 anon
alter table public.app_users enable row level security;
alter table public.app_sessions enable row level security;

-- 单用户：当前归属人。各表的 user_id 默认值都指向它
create or replace function public.current_owner_id()
returns uuid
language sql
stable
set search_path = public
as $$
  select id from public.app_users order by created_at limit 1
$$;

-- 初始化账号 admin。初始密码只用于第一次登录，0012 会强制改密码
-- 登录后到「账号」页改密码，改完这条注释就没意义了
insert into public.app_users (username, password_hash)
values (
  'admin',
  'scrypt$8mm4T9v1YL1UxOcd22gn/Q==$qB+/BRTu/9AAWkCyAszrOOC//g/Sl1Sp/wTgdH4LmllY4F4qX3+IUOydptJm3ieGrg9Pa/UPuuBhuzsHunQ83g=='
)
on conflict (username) do nothing;

-- 把已有数据的 user_id 从 auth.users 迁到 app_users
do $$
declare
  t text;
begin
  foreach t in array array[
    'ai_connectors',
    'prompt_templates',
    'prompt_template_versions',
    'generation_jobs',
    'assets',
    'characters',
    'character_images',
    'series_shoots'
  ]
  loop
    execute format('alter table public.%I drop constraint if exists %I', t, t || '_user_id_fkey');
    execute format('update public.%I set user_id = public.current_owner_id()', t);
    execute format('alter table public.%I alter column user_id set default public.current_owner_id()', t);
    execute format(
      'alter table public.%I add constraint %I foreign key (user_id) references public.app_users (id) on delete cascade',
      t, t || '_user_id_fkey'
    );
  end loop;
end
$$;

-- 旧的 RLS 策略基于 auth.uid()，服务端已经不再用 authenticated 角色，
-- 保留它们只是防御：用 anon key 什么都读不到。数据访问统一走服务端。
