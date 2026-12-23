-- 模版提示词
-- content 里用 {{变量名}} 引用变量；variables 是变量定义数组：
--   [{"name": "主体", "default": "风衣", "options": ["风衣", "毛衣"]}]
-- 每次 content 或 variables 变化都会在 prompt_template_versions 里存一份完整快照

create table public.prompt_templates (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name            text not null check (char_length(name) between 1 and 100),
  description     text not null default '',
  content         text not null check (char_length(content) between 1 and 8000),
  variables       jsonb not null default '[]'::jsonb check (jsonb_typeof(variables) = 'array'),
  tags            text[] not null default '{}',
  current_version integer not null default 1,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index prompt_templates_user_id_idx on public.prompt_templates (user_id, updated_at desc);
create index prompt_templates_tags_idx on public.prompt_templates using gin (tags);

create trigger prompt_templates_set_updated_at
  before update on public.prompt_templates
  for each row execute function public.set_updated_at();

create table public.prompt_template_versions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  template_id uuid not null references public.prompt_templates (id) on delete cascade,
  version     integer not null,
  content     text not null,
  variables   jsonb not null,
  note        text not null default '',
  created_at  timestamptz not null default now(),
  unique (template_id, version)
);

alter table public.prompt_templates enable row level security;
alter table public.prompt_template_versions enable row level security;

create policy "owner can select" on public.prompt_templates
  for select to authenticated using (user_id = (select auth.uid()));
create policy "owner can insert" on public.prompt_templates
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "owner can update" on public.prompt_templates
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "owner can delete" on public.prompt_templates
  for delete to authenticated using (user_id = (select auth.uid()));

-- 版本只增不改
create policy "owner can select" on public.prompt_template_versions
  for select to authenticated using (user_id = (select auth.uid()));
create policy "owner can insert" on public.prompt_template_versions
  for insert to authenticated with check (user_id = (select auth.uid()));

-- 保存模版并在内容变化时记录新版本，放在一个事务里。
-- security invoker：以调用者身份执行，RLS 照常生效。
create or replace function public.save_prompt_template(
  p_id          uuid,
  p_name        text,
  p_description text,
  p_content     text,
  p_variables   jsonb,
  p_tags        text[],
  p_note        text
)
returns table (id uuid, version integer)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id      uuid;
  v_version integer;
  v_changed boolean;
begin
  if p_id is null then
    insert into public.prompt_templates (name, description, content, variables, tags, current_version)
    values (p_name, p_description, p_content, p_variables, p_tags, 1)
    returning prompt_templates.id into v_id;

    insert into public.prompt_template_versions (template_id, version, content, variables, note)
    values (v_id, 1, p_content, p_variables, p_note);

    return query select v_id, 1;
    return;
  end if;

  select t.current_version,
         (t.content is distinct from p_content or t.variables is distinct from p_variables)
    into v_version, v_changed
    from public.prompt_templates t
   where t.id = p_id
     for update;

  if not found then
    raise exception 'template % not found', p_id using errcode = 'P0002';
  end if;

  if v_changed then
    v_version := v_version + 1;
    insert into public.prompt_template_versions (template_id, version, content, variables, note)
    values (p_id, v_version, p_content, p_variables, p_note);
  end if;

  update public.prompt_templates t
     set name = p_name,
         description = p_description,
         content = p_content,
         variables = p_variables,
         tags = p_tags,
         current_version = v_version
   where t.id = p_id;

  return query select p_id, v_version;
end;
$$;

revoke execute on function public.save_prompt_template from public, anon;
grant execute on function public.save_prompt_template to authenticated;
