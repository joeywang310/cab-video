-- 参考照：主参考照 + 是否发给模型
-- 主参考照排第一个发给模型（模型对第一张图最敏感），人物列表也用它当封面；
-- included = false 的参考照留在人物页，但生成时不发。可以重复执行

alter table public.character_images
  add column if not exists is_primary boolean not null default false;

alter table public.character_images
  add column if not exists included boolean not null default true;

-- 每个人物最多一张主参考照
create unique index if not exists character_images_one_primary_idx
  on public.character_images (character_id)
  where is_primary;
