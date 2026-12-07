-- SONARIA Scheduler — 本番のデータベース（Supabase / PostgreSQL）の初版
-- 試作版（js/store.js の localStorage）と同じ形・同じ業務ルールを、サーバー側で守るための土台
--
-- 方針
--   - 時刻は「その日の 0:00 からの分」（日跨ぎは 1440 を超える。22:00〜翌9:00 = 1320〜1980）
--   - 期限・通知などの日時は timestamptz（画面では日本時間で出す。24:00 は翌日 0:00 として保存）
--   - 店舗は消さずに active = false
--   - 通知の連投防止（クールタイム）は send_notification() の中で判定する（同時に押されても1回だけ通る）
--   - 行レベルの権限（RLS）: クルーは自分の行、AM は担当店舗、GM は全店舗
-- TODO: 組織（会社）ごとの分離（マルチテナント）、監査ログの保存期間、バックアップの方針

create extension if not exists pgcrypto;

-- ---------- マスター ----------
create table if not exists locations (
  id text primary key,                      -- 's11' など（試作版と同じ ID）
  name text not null,                       -- 正式名称（すき家 ◯◯店）
  block text not null default '蒲田',
  block_status text not null default 'candidate' check (block_status in ('candidate', 'confirmed')),
  wish_unit text not null default 'month' check (wish_unit in ('week', '2week', 'month')),
  lead_days int not null default 10,
  deadline_min int not null default 1440,   -- 締切の時刻（分）。1440 = 24:00
  active boolean not null default true
);

-- 利用者（Supabase の auth.users と1対1）
create table if not exists members (
  id uuid primary key,                      -- auth.users.id
  name text not null,
  role text not null check (role in ('gm', 'am', 'crew')),
  home_location_id text references locations(id),
  support_location_ids text[] not null default '{}',
  location_ids text[] not null default '{}', -- AM の担当店舗（GM は全店舗なので空でよい）
  is_tester boolean not null default false   -- テスト環境のテスター。本番では作らない
);

-- 個人設定（スタンプの表示・勤務不可曜日・例外日・ヘルプの設定・希望の働き方）
create table if not exists profiles (
  member_id uuid primary key references members(id) on delete cascade,
  hidden_stamps text[] not null default '{}',
  ng_days int[] not null default '{}',       -- 0=日〜6=土
  day_exceptions jsonb not null default '{}', -- { "2027-01-05": "ok" | "ng" }
  help_pref text not null default 'ok' check (help_pref in ('ok', 'limited', 'no')),
  help_max int,
  week_hours int,
  updated_at timestamptz not null default now()
);

-- ---------- 希望・提出・シフト ----------
-- 希望は「時間」で持つ（スタンプの ID ではない）
create table if not exists availability (
  member_id uuid not null references members(id) on delete cascade,
  date date not null,
  status text not null check (status in ('available', 'unavailable')),
  ranges jsonb not null default '[]',        -- [{ "from": 540, "to": 840 }]
  primary key (member_id, date)
);

create table if not exists submissions (
  member_id uuid not null references members(id) on delete cascade,
  period_id text not null,                   -- 'month:2027-01-01' など
  submitted_at timestamptz not null default now(),
  late boolean not null default false,
  primary key (member_id, period_id)
);

create table if not exists assignments (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references members(id),
  location_id text not null references locations(id),
  date date not null,
  from_min int not null check (from_min >= 0),
  to_min int not null check (to_min > from_min and to_min <= 2880),
  status text not null default 'draft' check (status in ('draft', 'published')),
  help boolean not null default false,
  help_from text references locations(id),
  breaks jsonb not null default '[]',
  -- 同じ人の重複配置を防ぐための絶対時間（開始日の 0:00 からの分を、日付に足したもの）
  span tstzrange generated always as (
    tstzrange(((date::timestamp + make_interval(mins => from_min)) at time zone 'Asia/Tokyo'),
              ((date::timestamp + make_interval(mins => to_min)) at time zone 'Asia/Tokyo'), '[)')
  ) stored
);
-- 同じ人の重複配置はハード制約（どの店舗でも不可）
create extension if not exists btree_gist;
alter table assignments drop constraint if exists assignments_no_overlap;
alter table assignments add constraint assignments_no_overlap exclude using gist (member_id with =, span with &&);

-- 期間ごとの締切の変更・延長、期限後の提出の許可
create table if not exists period_deadlines (
  location_id text not null references locations(id),
  period_id text not null,
  deadline_at timestamptz not null,
  primary key (location_id, period_id)
);
create table if not exists late_allow (
  location_id text not null references locations(id),
  period_id text not null,
  all_members boolean not null default false,
  member_ids uuid[] not null default '{}',
  primary key (location_id, period_id)
);

-- ヘルプ要請（AM → GM）と応募
create table if not exists help_requests (
  id uuid primary key default gen_random_uuid(),
  from_location_id text not null references locations(id),
  date date not null,
  from_min int not null,
  to_min int not null,
  count int not null check (count > 0),
  note text not null default '',
  status text not null default 'open' check (status in ('open', 'closed')),
  created_by uuid references members(id),
  created_at timestamptz not null default now(),
  deadline_at timestamptz not null
);
create table if not exists help_volunteers (
  request_id uuid not null references help_requests(id) on delete cascade,
  member_id uuid not null references members(id),
  at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  primary key (request_id, member_id)
);

-- ---------- 通知（クールタイムつき） ----------
create table if not exists notify_settings (
  type text primary key check (type in ('remind', 'help', 'broadcast', 'publish')),
  cooldown_hours int                         -- publish は null（同じ版に1回）
);
insert into notify_settings (type, cooldown_hours) values ('remind', 24), ('help', 3), ('broadcast', 1), ('publish', null)
on conflict (type) do nothing;

create table if not exists messages (
  id uuid primary key default gen_random_uuid(),
  type text not null,
  location_id text not null references locations(id),
  case_key text not null,
  version text,
  from_member uuid references members(id),
  text text not null,
  meta jsonb,
  created_at timestamptz not null default now()
);
create table if not exists message_recipients (
  message_id uuid not null references messages(id) on delete cascade,
  member_id uuid not null references members(id),
  read_at timestamptz,
  primary key (message_id, member_id)
);
-- 送信履歴（クールタイムの判定に使う。種類・店舗・案件・相手ごと）
create table if not exists notify_log (
  type text not null,
  location_id text not null,
  case_key text not null,
  member_id uuid not null,
  version text,
  sent_at timestamptz not null default now()
);
create index if not exists notify_log_key on notify_log (type, location_id, case_key, member_id, sent_at desc);

-- ---------- 権限の判定 ----------
create or replace function current_member() returns members
language sql stable security definer set search_path = public as $$
  select * from members where id = auth.uid()
$$;

-- その店舗を管理できるか（GM は全店舗、AM は担当店舗）
create or replace function can_manage(loc text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from members m
    where m.id = auth.uid() and (m.role = 'gm' or (m.role = 'am' and loc = any (m.location_ids)))
  )
$$;

/*
 * 通知を送る（催促・ヘルプ募集・確定・お知らせ）
 *   - 送れるのは、その店舗を管理できる人だけ
 *   - 相手ごとに、同じ（種類・店舗・案件）の最後の送信からクールタイムが過ぎているかを見る
 *     publish は同じ版（version）にはもう送らない（中身が変わって版が変わったら送れる）
 *   - 同じ案件への同時の送信は、案件ごとのロックで1つずつ処理する（二重タップ・別の端末からの同時送信でも1回だけ）
 * 返り値: sent（送った相手）, blocked（送らなかった相手と次回送信可能な時刻）
 */
create or replace function send_notification(
  p_type text, p_location text, p_case text, p_to uuid[], p_text text,
  p_version text default null, p_meta jsonb default null
) returns table (member_id uuid, sent boolean, next_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare
  v_cd int;
  v_msg uuid;
  v_now timestamptz := now();
begin
  if not can_manage(p_location) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select cooldown_hours into v_cd from notify_settings where type = p_type;
  if not found then raise exception 'unknown type %', p_type; end if;
  -- 案件ごとのロック（トランザクションが終わるまで、同じ案件の送信は待つ）
  perform pg_advisory_xact_lock(hashtext(p_type || '|' || p_location || '|' || p_case));

  create temp table if not exists _targets (member_id uuid primary key, ok boolean, next_at timestamptz) on commit drop;
  truncate _targets;
  insert into _targets (member_id, ok, next_at)
  select t.id,
         case
           when last.sent_at is null then true
           when p_type = 'publish' then false
           else last.sent_at + make_interval(hours => v_cd) <= v_now
         end,
         case when last.sent_at is null or p_type = 'publish' then null else last.sent_at + make_interval(hours => v_cd) end
  from (select distinct unnest(p_to) as id) t
  left join lateral (
    select l.sent_at from notify_log l
    where l.type = p_type and l.location_id = p_location and l.case_key = p_case and l.member_id = t.id
      and (p_type <> 'publish' or l.version is not distinct from p_version)
    order by l.sent_at desc limit 1
  ) last on true;

  if exists (select 1 from _targets where ok) then
    insert into messages (type, location_id, case_key, version, from_member, text, meta)
    values (p_type, p_location, p_case, p_version, auth.uid(), p_text, p_meta) returning id into v_msg;
    insert into message_recipients (message_id, member_id) select v_msg, x.member_id from _targets x where x.ok;
    insert into notify_log (type, location_id, case_key, member_id, version, sent_at)
    select p_type, p_location, p_case, x.member_id, p_version, v_now from _targets x where x.ok;
  end if;

  return query select x.member_id, x.ok, case when x.ok then null else x.next_at end from _targets x;
end
$$;

-- ---------- 行レベルの権限（RLS） ----------
alter table members enable row level security;
alter table profiles enable row level security;
alter table availability enable row level security;
alter table submissions enable row level security;
alter table assignments enable row level security;
alter table messages enable row level security;
alter table message_recipients enable row level security;
alter table notify_log enable row level security;

-- 自分の行は見られる。管理者は自分が管理できる店舗の人を見られる
drop policy if exists members_read on members;
create policy members_read on members for select using (
  id = auth.uid() or can_manage(home_location_id)
);
drop policy if exists profiles_rw on profiles;
create policy profiles_rw on profiles for all using (
  member_id = auth.uid() or exists (select 1 from members m where m.id = profiles.member_id and can_manage(m.home_location_id))
);
-- 希望: 本人が書く。管理者は読む
drop policy if exists availability_own on availability;
create policy availability_own on availability for all using (member_id = auth.uid()) with check (member_id = auth.uid());
drop policy if exists availability_manager on availability;
create policy availability_manager on availability for select using (
  exists (select 1 from members m where m.id = availability.member_id and (can_manage(m.home_location_id) or exists (select 1 from unnest(m.support_location_ids) s where can_manage(s))))
);
drop policy if exists submissions_own on submissions;
create policy submissions_own on submissions for all using (member_id = auth.uid()) with check (member_id = auth.uid());
drop policy if exists submissions_manager on submissions;
create policy submissions_manager on submissions for select using (
  exists (select 1 from members m where m.id = submissions.member_id and can_manage(m.home_location_id))
);
-- シフト: 管理者が書く。クルーは公開済みの自分の店舗の分を読む（他人の分は名前と時間だけを画面で出す）
drop policy if exists assignments_manager on assignments;
create policy assignments_manager on assignments for all using (can_manage(location_id)) with check (can_manage(location_id));
drop policy if exists assignments_crew on assignments;
create policy assignments_crew on assignments for select using (
  member_id = auth.uid() or (status = 'published' and location_id = (select home_location_id from members where id = auth.uid()))
);
-- 通知: 受け取った人は自分の分を読み、既読にできる。直接の追加はできない（send_notification を使う）
drop policy if exists recipients_own on message_recipients;
create policy recipients_own on message_recipients for select using (member_id = auth.uid());
drop policy if exists recipients_read on message_recipients;
create policy recipients_read on message_recipients for update using (member_id = auth.uid()) with check (member_id = auth.uid());
drop policy if exists messages_read on messages;
create policy messages_read on messages for select using (
  can_manage(location_id) or exists (select 1 from message_recipients r where r.message_id = messages.id and r.member_id = auth.uid())
);
-- notify_log はポリシーなし（send_notification の中だけで使う）
