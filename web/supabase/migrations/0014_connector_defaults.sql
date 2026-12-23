-- 连接器默认：图片、识图、文本各自可以指定一个默认连接器，页面上的下拉框优先选它。可以重复执行

alter table public.ai_connectors
  add column if not exists default_for text[] not null default '{}';

alter table public.ai_connectors
  drop constraint if exists ai_connectors_default_for_check,
  add constraint ai_connectors_default_for_check
    check (default_for <@ array['image', 'text', 'vision']::text[]);

-- 每种能力最多一个默认。切换默认时先清旧的再设新的，由 set_default_connector 在一个事务里完成
create or replace function public.set_default_connector(p_id uuid, p_capability text, p_on boolean)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_capability not in ('image', 'text', 'vision') then
    raise exception 'unsupported capability %', p_capability using errcode = '22023';
  end if;

  -- 串行化同一能力的并发切换，避免出现两个默认
  perform pg_advisory_xact_lock(hashtext('ai_connectors_default:' || p_capability));

  if p_on then
    update public.ai_connectors
       set default_for = array_remove(default_for, p_capability)
     where p_capability = any (default_for) and id <> p_id;

    update public.ai_connectors
       set default_for = array_append(array_remove(default_for, p_capability), p_capability)
     where id = p_id;
  else
    update public.ai_connectors
       set default_for = array_remove(default_for, p_capability)
     where id = p_id;
  end if;
end;
$$;

revoke execute on function public.set_default_connector(uuid, text, boolean) from public, anon, authenticated;
