-- 原创测试句，不是剧集台词。object_key 留空，等视频上传后再写。
insert into episodes (season, episode, title)
values (0, 0, '链路测试')
on conflict (season, episode) do nothing;

insert into subtitle_lines (episode_id, seq, start_sec, end_sec, zh, en, speaker)
select e.id, v.seq, v.start_sec, v.end_sec, v.zh, v.en, v.speaker
from episodes e
cross join (
  values
    (1, 1.000::numeric, 3.200::numeric, '测试灯亮着。', 'The test lamp is on.', '旁白'),
    (2, 4.000::numeric, 7.500::numeric, '请搜这句测试台词。', 'Search for this test line.', '旁白'),
    (3, 8.000::numeric, 11.000::numeric, '画面还没有上传。', 'The picture is not uploaded yet.', '旁白')
) as v(seq, start_sec, end_sec, zh, en, speaker)
where e.season = 0 and e.episode = 0
on conflict (episode_id, seq) do nothing;
