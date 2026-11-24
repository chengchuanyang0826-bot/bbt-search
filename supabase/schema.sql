-- 一集正片。画面在 R2，这里只留 object_key。
create table episodes (
  id uuid primary key default gen_random_uuid(),
  season integer not null,
  episode integer not null,
  title text,
  object_key text,
  bytes bigint,
  created_at timestamptz not null default now(),
  unique (season, episode)
);

comment on table episodes is '一集的索引。unique(season, episode) 防止同一集导入两次变成两行。';
comment on column episodes.object_key is '形如 episodes/S01E01.mp4。上传成功后才写入。';

-- 一条台词是一个时间段。search_text 由中英文自动拼出，供搜索使用。
create table subtitle_lines (
  id uuid primary key default gen_random_uuid(),
  episode_id uuid not null references episodes(id) on delete cascade,
  seq integer not null,
  start_sec numeric(10,3) not null,
  end_sec numeric(10,3) not null,
  en text not null default '',
  zh text not null default '',
  speaker text,
  search_text text generated always as (coalesce(zh, '') || ' ' || coalesce(en, '')) stored,
  unique (episode_id, seq)
);

comment on table subtitle_lines is '播放时用 start_sec 设置 video.currentTime。';
comment on column subtitle_lines.search_text is '生成列，字幕更新时自动变化，不在脚本里单独赋值。';

-- 分享功能备用：一个 slug 对应按勾选顺序排列的若干句。
create table selected_assets (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  line_id uuid not null references subtitle_lines(id) on delete cascade,
  position integer not null,
  query text,
  created_at timestamptz not null default now(),
  unique (slug, position)
);

comment on table selected_assets is '分享短链的句子列表。query 只写在 position = 0 的那一行。';

create extension if not exists pg_trgm;
create index subtitle_lines_zh_trgm on subtitle_lines using gin (zh gin_trgm_ops);
create index subtitle_lines_en_trgm on subtitle_lines using gin (en gin_trgm_ops);
create index subtitle_lines_search_trgm on subtitle_lines using gin (search_text gin_trgm_ops);

alter table episodes enable row level security;
alter table subtitle_lines enable row level security;
alter table selected_assets enable row level security;

create policy episodes_read on episodes for select to anon, authenticated using (true);
create policy lines_read on subtitle_lines for select to anon, authenticated using (true);
create policy assets_read on selected_assets for select to anon, authenticated using (true);
create policy assets_insert on selected_assets for insert to anon, authenticated with check (true);
