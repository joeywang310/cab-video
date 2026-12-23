-- 连接器新增「识图」能力：用视觉模型根据图片反推提示词
alter table public.ai_connectors
  drop constraint if exists ai_connectors_capabilities_check,
  add constraint ai_connectors_capabilities_check
    check (capabilities <@ array['image', 'video', 'text', 'vision']::text[]);

-- 缩略图：上传时浏览器生成 480px JPEG，列表页用它，避免加载原图
alter table public.assets add column if not exists thumb_key text;
