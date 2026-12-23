-- 套图的小红书文案：{ titles: string[], body: string, tags: string[], generatedAt: string }
-- 由文本模型生成，存下来下次打开还在。可以重复执行
alter table public.series_shoots
  add column if not exists caption jsonb;
