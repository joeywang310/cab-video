-- 登录安全：失败次数限制 + 初始密码强制修改。可以重复执行

-- 账号连续输错锁定
alter table public.app_users add column if not exists failed_attempts integer not null default 0;
alter table public.app_users add column if not exists locked_until timestamptz;

-- 为 true 时登录后只能进「账号」页改密码，改完才能用其他功能
alter table public.app_users add column if not exists must_change_password boolean not null default false;

-- 还在用 0008 初始化的默认密码的账号，标记为必须改密码。
-- 这里比对的是 0008 里写死的那个哈希，已经改过密码的账号不受影响
update public.app_users
set must_change_password = true
where password_hash = 'scrypt$8mm4T9v1YL1UxOcd22gn/Q==$qB+/BRTu/9AAWkCyAszrOOC//g/Sl1Sp/wTgdH4LmllY4F4qX3+IUOydptJm3ieGrg9Pa/UPuuBhuzsHunQ83g==';

-- 按 IP 记录登录尝试，用来限制撞库。只由服务端角色读写
create table if not exists public.login_attempts (
  id         bigint generated always as identity primary key,
  ip         text not null,
  username   text not null default '',
  success    boolean not null,
  created_at timestamptz not null default now()
);

create index if not exists login_attempts_ip_created_idx on public.login_attempts (ip, created_at desc);

alter table public.login_attempts enable row level security;
