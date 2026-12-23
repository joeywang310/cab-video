-- 新增 Claude（Anthropic）驱动
alter table public.ai_connectors
  drop constraint if exists ai_connectors_driver_check,
  add constraint ai_connectors_driver_check
    check (driver in ('manual', 'openai_compatible', 'anthropic'));
