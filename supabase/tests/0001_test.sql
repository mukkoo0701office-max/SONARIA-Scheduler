-- supabase/migrations/0001_init.sql の確かめ（scripts/test-sql.sh から、手元の PostgreSQL で流す）
-- 失敗すると例外で止まる
\set ON_ERROR_STOP on
set client_min_messages = warning;

insert into locations (id, name) values ('s11', 'すき家 鵜の木駅前店'), ('s12', 'すき家 大田久が原店');
insert into members (id, name, role, home_location_id, location_ids) values
  ('00000000-0000-0000-0000-0000000000a1', 'GM', 'gm', null, '{}'),
  ('00000000-0000-0000-0000-0000000000a2', 'AM', 'am', null, '{s11}'),
  ('00000000-0000-0000-0000-000000000001', 'クルー1', 'crew', 's11', '{}'),
  ('00000000-0000-0000-0000-000000000002', 'クルー2', 'crew', 's11', '{}'),
  ('00000000-0000-0000-0000-000000000003', 'クルー3', 'crew', 's12', '{}');

-- 1. 催促: 1回目は2名に届き、24時間以内の2回目は0名（次回送信可能な時刻つき）
select set_config('test.uid', '00000000-0000-0000-0000-0000000000a2', false) \g /dev/null
do $$
declare n int; m int; nx timestamptz;
begin
  select count(*) filter (where sent) into n from send_notification('remind', 's11', 'month:2027-01-01',
    array['00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002']::uuid[], '提出してください');
  if n <> 2 then raise exception '1回目は2名に送るはず: %', n; end if;
  select count(*) filter (where sent), min(next_at) into m, nx from send_notification('remind', 's11', 'month:2027-01-01',
    array['00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002']::uuid[], '提出してください');
  if m <> 0 then raise exception '24時間以内は送らないはず: %', m; end if;
  if nx is null or nx < now() + interval '23 hours' then raise exception '次回送信可能な時刻が出るはず: %', nx; end if;
  -- 別の期間（案件）は止めない
  select count(*) filter (where sent) into n from send_notification('remind', 's11', 'month:2027-02-01',
    array['00000000-0000-0000-0000-000000000001']::uuid[], '提出してください');
  if n <> 1 then raise exception '別の案件は送れるはず: %', n; end if;
end $$;

-- 2. 24時間たてば送れる（送信履歴を25時間前にずらして確かめる）
update notify_log set sent_at = sent_at - interval '25 hours' where case_key = 'month:2027-01-01';
do $$
declare n int;
begin
  select count(*) filter (where sent) into n from send_notification('remind', 's11', 'month:2027-01-01',
    array['00000000-0000-0000-0000-000000000001']::uuid[], '提出してください');
  if n <> 1 then raise exception '24時間後は送れるはず: %', n; end if;
end $$;

-- 3. 確定: 同じ版には1回だけ。版が変われば送れる
do $$
declare n int;
begin
  perform send_notification('publish', 's11', 'pub:month:2027-01', array['00000000-0000-0000-0000-000000000001']::uuid[], '確定', 'v1');
  select count(*) filter (where sent) into n from send_notification('publish', 's11', 'pub:month:2027-01', array['00000000-0000-0000-0000-000000000001']::uuid[], '確定', 'v1');
  if n <> 0 then raise exception '同じ版は送らないはず'; end if;
  select count(*) filter (where sent) into n from send_notification('publish', 's11', 'pub:month:2027-01', array['00000000-0000-0000-0000-000000000001']::uuid[], '確定', 'v2');
  if n <> 1 then raise exception '版が変われば送れるはず'; end if;
end $$;

-- 4. AM は担当外の店舗に送れない
do $$
begin
  begin
    perform send_notification('broadcast', 's12', 'b:x', array['00000000-0000-0000-0000-000000000003']::uuid[], 'お知らせ');
    raise exception '担当外は送れないはず';
  exception when insufficient_privilege then null;
  end;
end $$;

-- 5. GM はどの店舗にも送れる
select set_config('test.uid', '00000000-0000-0000-0000-0000000000a1', false) \g /dev/null
do $$
declare n int;
begin
  select count(*) filter (where sent) into n from send_notification('broadcast', 's12', 'b:x', array['00000000-0000-0000-0000-000000000003']::uuid[], 'お知らせ');
  if n <> 1 then raise exception 'GM は送れるはず'; end if;
end $$;

-- 6. 同じ人の重複配置は、店舗をまたいでも入らない（日跨ぎ 22:00〜翌9:00 と翌 8:00〜 が重なる）
insert into assignments (member_id, location_id, date, from_min, to_min) values ('00000000-0000-0000-0000-000000000001', 's11', '2027-01-05', 1320, 1980);
do $$
begin
  begin
    insert into assignments (member_id, location_id, date, from_min, to_min) values ('00000000-0000-0000-0000-000000000001', 's12', '2027-01-06', 480, 720);
    raise exception '重複配置は入らないはず';
  exception when exclusion_violation then null;
  end;
  -- 9:00 から始まる勤務は重ならない
  insert into assignments (member_id, location_id, date, from_min, to_min) values ('00000000-0000-0000-0000-000000000001', 's12', '2027-01-06', 540, 720);
end $$;

select 'ok: all sql tests passed' as result;
