/*
 * データの保存（試作版はブラウザの localStorage）・テストデータ・以前のデータの引き継ぎ
 * 仮: 本番では Supabase（Postgres＋Edge Functions）に置き換える。画面からはこのファイルの関数だけを使う
 *
 * このファイルは「サーバー側」の代わりも兼ねる:
 *   - 保存の直前に、保存先の最新データ（別の画面・端末の操作を含む）を読み直して検証する（commit / send）
 *   - 通知のクールタイムは、保存済みの送信履歴（notifyLog）で判定する → 画面を開き直しても、別の画面からでも有効
 *   TODO: 本番は Edge Function で同じ検証を行い、(種類・店舗・案件・対象者・時間枠) の一意制約で二重送信を防ぐ
 *
 * テストデータ: 蒲田ブロック10店舗のクルー（架空。各店舗21名・同じパターン構成、計210名。手で操作するのは5名で、ほかは自動で応答）＋ GM テスター1名 ＋ AM テスター1名
 *   すべて isTester: true。本番環境（window.SONARIA_ENV === 'production'）では作らない
 */
(function () {
  'use strict';
  var E = window.SchedEngine;
  var KEY = 'sonaria-scheduler:v5';
  var OLD_KEYS = ['sonaria-scheduler:v4', 'sonaria-scheduler:v3']; // 以前の保存先。見つかれば引き継ぐ（消さない）
  var VERSION = 5;
  var memory = null; // localStorage が使えないときの退避先
  var nowOverride = null; // テスト用の「現在時刻」（保存しない）

  function now() { return nowOverride != null ? nowOverride : Date.now(); }
  function todayTokyo() { return E.jstParts(now()).date; }
  function nowIso() { return new Date(now()).toISOString(); }
  function shiftMonth(ym, n) {
    var y = Number(ym.slice(0, 4));
    var m = Number(ym.slice(5, 7)) - 1 + n;
    y += Math.floor(m / 12);
    m = ((m % 12) + 12) % 12;
    return y + '-' + (m < 9 ? '0' : '') + (m + 1);
  }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function pad3(n) { return ('00' + n).slice(-3); }

  // 再現できる乱数（同じテストデータになるように）
  function rng(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function h(x) { return Math.round(x * 60); }

  // 本番環境かどうか。本番ではテストデータを作らない・消さない
  function isTestEnv() { return (window.SONARIA_ENV || 'test') !== 'production'; }

  /*
   * スタンプの色（背景・文字の組。文字は背景に対して 4.5:1 以上）
   * 管理者の「スタンプ設定」で選べる
   */
  var COLORS = {
    amber: { bg: '#FEF0C7', fg: '#93370D', line: '#F79009' },
    green: { bg: '#DCFAE6', fg: '#067647', line: '#17B26A' },
    blue: { bg: '#D1E9FF', fg: '#1849A9', line: '#2E90FA' },
    purple: { bg: '#EBE9FE', fg: '#4A1FB8', line: '#7A5AF8' },
    teal: { bg: '#CCFBEF', fg: '#0E6157', line: '#15B79E' },
    pink: { bg: '#FCE7F6', fg: '#9E165F', line: '#EE46BC' },
    gray: { bg: '#F2F4F7', fg: '#344054', line: '#98A2B3' },
    lime: { bg: '#ECFCCB', fg: '#3F6212', line: '#84CC16' },
    red: { bg: '#FEE4E2', fg: '#B42318', line: '#F04438' }
  };

  /*
   * 勤務時間帯マスター（全店共通）。すき家の標準テンプレート
   *   朝帯 5:00〜9:00／昼帯 9:00〜14:00／午後帯 14:00〜18:00／夜帯 18:00〜22:00／深夜帯（朝帯）22:00〜翌9:00
   * 深夜帯（朝帯）は1つのスタンプで、開始日を基準に 1320〜1980 分で持つ（日付跨ぎ）
   * 「全時間帯」0:00〜翌0:00 は「この日はいつでも勤務できる」という希望で、24時間勤務の意味ではない（ALL_RANGE）
   */
  var STAMPS = [
    { id: 'early', name: { ja: '朝帯', en: 'Early' }, short: { ja: '朝', en: 'E' }, from: h(5), to: h(9), color: 'amber', enabled: true },
    { id: 'morning', name: { ja: '昼帯', en: 'Midday' }, short: { ja: '昼', en: 'M' }, from: h(9), to: h(14), color: 'green', enabled: true },
    { id: 'daytime', name: { ja: '午後帯', en: 'Afternoon' }, short: { ja: '午', en: 'A' }, from: h(14), to: h(18), color: 'teal', enabled: true },
    { id: 'evening', name: { ja: '夜帯', en: 'Evening' }, short: { ja: '夜', en: 'Ev' }, from: h(18), to: h(22), color: 'blue', enabled: true },
    { id: 'overnight', name: { ja: '深夜帯（朝帯）', en: 'Overnight' }, short: { ja: '深', en: 'N' }, from: h(22), to: h(33), color: 'purple', enabled: true }
  ];
  var ALL_RANGE = { from: 0, to: h(24) };

  /*
   * 店舗マスター: 蒲田ブロックの初期店舗候補（2026-12 改訂版）
   * 正式な社内所属は未確認 → blockStatus: 'candidate'。GM が後から確定・修正する
   * ID は以前のデータと揃えている（同じ店舗は同じ ID）。新しい店舗は s11〜
   */
  var STORE_DEFS = [
    { id: 's11', name: 'すき家 鵜の木駅前店' },
    { id: 's12', name: 'すき家 大田久が原店' },
    { id: 's3', name: 'すき家 京急蒲田駅前店' },
    { id: 's1', name: 'すき家 サンライズ蒲田店' },
    { id: 's2', name: 'すき家 環八蒲田四丁目店' },
    { id: 's9', name: 'すき家 環八穴守稲荷店' },
    { id: 's5', name: 'すき家 糀谷店' },
    { id: 's13', name: 'すき家 池上通り中央店' },
    { id: 's6', name: 'すき家 大田南六郷店' },
    { id: 's14', name: 'すき家 大鳥居店' }
  ];
  // 改訂前（v4）の候補で、改訂版に無い店舗。データとの関連があるため削除せず「無効（候補から外した）」にする
  var REMOVED_V4 = ['s4', 's7', 's8', 's10'];
  // v3 → v4 の引き継ぎで使った店舗名（改訂前）
  var V4_STORE_NAMES = ['サンライズ蒲田店', '環八蒲田四丁目店', '京急蒲田駅前店', '梅屋敷駅東店', '糀谷店', '大田南六郷店', '大森町駅前店', '大田東邦医大通店', '環八穴守稲荷店', '環七平和島店'];

  /*
   * 店舗の設定
   *   wishUnit: 希望を集める単位（week / 2week / month）
   *   leadDays・deadlineMin: 締切 = 期間の開始の leadDays 日前の deadlineMin 分（1440 = 24:00）
   *   publishLead・publishMin: シフト確定予定 = 期間の開始の publishLead 日前の publishMin 分
   * 初期値: 3店目（京急蒲田駅前店）は週ごと・締切7日前（締切後〜開始前の期間ができ「期限超過」を試せる）、
   *         4店目（サンライズ蒲田店）は2週ごと・締切18:00、ほかは月ごと・10日前の24:00
   */
  function makeLocation(def, i) {
    return {
      id: def.id, name: { ja: def.name, en: def.name }, tz: 'Asia/Tokyo', window: clone(ALL_RANGE),
      block: '蒲田', blockStatus: 'candidate', active: true,
      wishUnit: i === 2 ? 'week' : i === 3 ? '2week' : 'month',
      leadDays: i === 2 ? 7 : i === 3 ? 5 : 10,
      deadlineMin: i === 3 ? h(18) : h(24),
      publishLead: i === 2 ? 2 : 3, publishMin: h(18)
    };
  }
  function makeLocations() { return STORE_DEFS.map(makeLocation); }

  // 役職マスター: 管理職は GM・AM の2種類だけ。通常スタッフはクルー
  var ROLES = [
    { code: 'GM', name: { ja: 'ゼネラルマネージャー', en: 'General Manager' } },
    { code: 'AM', name: { ja: 'エリアマネージャー', en: 'Area Manager' } }
  ];
  // AM ができること（GM が設定で変えられる）。GM はすべてできる
  var AM_PERMS = { templates: true, overrides: true, periodUnit: true, publish: true, fixedApprove: true, staffHome: false };

  /*
   * 通知のクールタイム（初期値。GM が設定で変えられる）
   *   remind: 未提出者への催促 24時間 / help: ヘルプ募集 3時間 / publish: シフト確定通知 同じ確定版につき1回 / broadcast: その他の一斉通知 1時間
   */
  var COOLDOWNS = { remind: 24, help: 3, publish: null, broadcast: 1 };

  // 雛形: 曜日（0=日〜6=土）ごとの、帯の人数＋細かい時間帯の追加人数
  function makeDays(weekdayCfg, weekendCfg) {
    var days = {};
    for (var w = 0; w < 7; w++) days[w] = clone(w === 0 || w === 6 ? weekendCfg : weekdayCfg);
    return days;
  }
  var HQ_TEMPLATE = {
    name: { ja: '本部の雛形（すき家型）', en: 'Company template' },
    days: makeDays(
      { bands: { early: 1, morning: 2, daytime: 2, evening: 3, overnight: 2 }, extra: [{ from: h(11), to: h(14), count: 1 }] },
      { bands: { early: 1, morning: 2, daytime: 3, evening: 3, overnight: 2 }, extra: [{ from: h(11), to: h(14), count: 1 }, { from: h(18), to: h(21), count: 1 }] }
    )
  };
  /*
   * テスト用の店舗の雛形（ピークの上乗せなし）
   * 深夜・早朝は2人体制（すき家の運用。深夜帯 22:00〜翌9:00 を2名、早朝 5:00〜9:00 は深夜の2名に朝帯1名を足して3名）
   * クルーの人数は、この雛形を自店のクルーだけで 90〜95% 埋められるように決めている（CREW_COUNTS）
   */
  var TEST_STORE_DAYS = makeDays(
    { bands: { early: 1, morning: 1, daytime: 1, evening: 2, overnight: 2 }, extra: [] },
    { bands: { early: 1, morning: 2, daytime: 1, evening: 2, overnight: 2 }, extra: [] }
  );

  var PERSONAL_SLOTS = 3;

  /*
   * テスターの希望パターン（50人が同じ希望にならないよう混ぜる）
   *   bands: よく押すスタンプ / ngDays: 勤務不可曜日 / status: 提出状況 / exception: 個別日付の例外あり
   */
  var PATTERNS = [
    { key: 'early', label: '朝帯中心', bands: ['early'] },
    { key: 'morning', label: '昼帯中心', bands: ['morning'] },
    { key: 'afternoon', label: '午後帯中心', bands: ['daytime'] },
    { key: 'evening', label: '夜帯中心', bands: ['evening'] },
    { key: 'overnight', label: '深夜帯（朝帯）中心', bands: ['overnight'] },
    { key: 'all', label: '全時間帯希望', bands: ['all'] },
    { key: 'specificDays', label: '特定曜日のみ勤務可能（月・水・金）', bands: ['morning', 'daytime'], ngDays: [0, 2, 4, 6], prefDays: [1, 3, 5] },
    { key: 'noWeekend', label: '土日勤務不可', bands: ['morning', 'daytime'], ngDays: [0, 6] },
    { key: 'noWeekday', label: '平日勤務不可', bands: ['morning', 'daytime', 'evening'], ngDays: [1, 2, 3, 4, 5] },
    { key: 'exception', label: '個別日付の例外設定あり（火曜不可・一部の日だけ可）', bands: ['evening'], ngDays: [2], exception: true },
    { key: 'unsubmitted', label: '希望未提出', bands: ['daytime', 'evening'], status: 'unsubmitted' },
    { key: 'submitted', label: '提出済み', bands: ['morning', 'evening'] },
    { key: 'late', label: '期限超過（締切までに未提出）', bands: ['evening'], status: 'late' }
  ];
  /*
   * 店舗ごとのクルーの人数（テストデータ）
   * 各店舗の必要人数（雛形・深夜2人体制）を、自店のクルーだけの仮配置案で 90〜95% 埋められる人数（2027年1月で測定）
   * 残りはヘルプ（ほかの店舗のクルー）で埋める
   * 確かめ方: tests/simulation.test.js「充足率」。雛形・パターン・希望の作り方を変えたら測り直す
   */
  var CREW_COUNTS = { s11: 20, s12: 20, s3: 20, s1: 20, s2: 20, s9: 20, s5: 20, s13: 20, s6: 20, s14: 20 };
  var CREW_DEFAULT = 20;
  /*
   * 手で操作するテスター（ログイン画面に出すのはこの5名だけ）。ほかのクルーは自動で応答するテスター
   * [店舗の並び順, 店舗の中の番号] → 番号ごとのパターン（PATTERNS[k % 13]）
   *   テスター1: 鵜の木駅前店・希望未提出 / 2: 大田久が原店・全時間帯 / 3: 京急蒲田駅前店・期限超過
   *   4: サンライズ蒲田店・例外日あり（応援登録あり） / 5: 環八蒲田四丁目店・提出済み
   */
  var MANUAL = [[0, 10], [1, 5], [2, 12], [3, 9], [4, 11]];
  function manualNo(li, k) {
    for (var i = 0; i < MANUAL.length; i++) if (MANUAL[i][0] === li && MANUAL[i][1] === k) return i + 1;
    return 0;
  }
  function crewRng(li, k) { return rng(20261208 + li * 7919 + k * 104729); }
  function crewCountFor(locId, counts) {
    var c = counts || CREW_COUNTS;
    return c[locId] != null ? c[locId] : (CREW_COUNTS[locId] != null ? CREW_COUNTS[locId] : CREW_DEFAULT);
  }
  /*
   * 店舗の中でのパターンの並び（k 番目の人 → パターン）。どの店舗も同じ並び
   * 0〜12 で13パターンを1人ずつ。13 以降は深夜帯（朝帯）の人を厚くする
   *   深夜帯 22:00〜翌9:00 を2人体制で回すと、必要な人時の半分ほどが深夜になるため
   */
  var PATTERN_SEQ = ['early', 'morning', 'afternoon', 'evening', 'overnight', 'all', 'specificDays', 'noWeekend', 'noWeekday', 'exception', 'unsubmitted', 'submitted', 'late',
    'overnight', 'overnight', 'overnight', 'evening', 'overnight', 'overnight', 'overnight', 'overnight', 'morning', 'overnight', 'afternoon', 'overnight', 'evening'];
  // 架空の氏名（実在の従業員情報は使わない）
  var SURNAMES = ['青木', '石田', '上野', '江口', '大野', '加藤', '木村', '工藤', '小池', '斉藤', '佐野', '清水', '杉山', '高田', '千葉', '土屋', '中川', '西村', '野口', '橋本', '平野', '藤井', '松本', '宮田', '森'];
  var GIVEN = ['陽菜', '蓮', '結衣', '湊', '美咲', '颯太', '葵', '大和', '凛', '悠真', '咲', '陸', '芽衣', '樹', '彩', '翔', '真央', '健', '七海', '拓海', '花', '優斗', '楓', '亮', '詩織', '駿', '菜々', '航', '紗希', '誠'];

  /*
   * テスターを作る（クルー ＋ GM・AM テスター）
   * クルーの人数は店舗ごと（CREW_COUNTS）。6人に1人がほかの1店舗にも応援に入れる
   */
  function buildTesters(rand, locations, counts) {
    void rand;
    var users = [];
    var slots = [];
    // 店舗ごとに k 番目のクルーを作る。乱数は（店舗・k）ごとに分けるので、ある店舗の人数を変えてもほかの店舗の人は変わらない
    locations.forEach(function (l, li) { for (var k = 0; k < crewCountFor(l.id, counts); k++) slots.push({ loc: l, li: li, k: k }); });
    for (var i = 0; i < slots.length; i++) {
      var loc = slots[i].loc;
      var cr = crewRng(slots[i].li, slots[i].k);
      var support = [];
      // 応援に入れる店舗: 各店舗の6人に1人が、ほかの1店舗へ（どの店舗にも同じくらい応援が来るよう順番に割り振る）
      if (slots[i].k % 6 === 3) {
        var others = locations.filter(function (l) { return l.id !== loc.id; });
        support.push(others[(slots[i].li + Math.floor(slots[i].k / 6)) % others.length].id);
      }
      cr();
      // パターンは店舗の中で順番に回す（どの店舗にも13パターンが混ざる）
      var pat = PATTERNS.filter(function (x) { return x.key === PATTERN_SEQ[slots[i].k % PATTERN_SEQ.length]; })[0];
      users.push({
        id: 'c' + pad3(i + 1),
        testerId: 'T' + pad3(i + 1),
        order: i + 1,
        name: SURNAMES[i % SURNAMES.length] + ' ' + GIVEN[(i * 7 + Math.floor(i / 150)) % GIVEN.length],
        email: 'crew' + pad3(i + 1) + '@example.test', // 架空のメールアドレス（実在の利用者には送らない）
        role: 'employee',
        homeLocationId: loc.id,
        supportLocationIds: support,
        position: i % 2 ? 'hall' : 'kitchen',
        lang: 'ja',
        isTester: true,
        pattern: pat.key,
        seedKey: slots[i].li + ':' + slots[i].k
      });
      var mn = manualNo(slots[i].li, slots[i].k);
      if (mn) users[users.length - 1].manualNo = mn;
    }
    // title: 役職マスターの GM / AM。role は画面の権限（corp=全店、store=担当店舗だけ）
    users.push({ id: 'a_corp', testerId: 'T-GM', order: 0, name: '高橋 誠', email: 'gm@example.test', title: 'GM', role: 'corp', locationIds: locations.map(function (l) { return l.id; }), isTester: true });
    users.push({ id: 'a_am1', testerId: 'T-AM', order: 0, name: '渡辺 彩花', email: 'am@example.test', title: 'AM', role: 'store', locationIds: locations.slice(0, 5).map(function (l) { return l.id; }), isTester: true });
    return users;
  }

  // スタンプ ID の並びから、希望の時間帯を作る
  function stampRanges(state, ids) {
    var list = [];
    ids.forEach(function (id) {
      if (id === 'all') { list.push(clone(allRange(state))); return; }
      var s = state.settings.stamps.filter(function (x) { return x.id === id; })[0];
      if (s) list.push({ from: s.from, to: s.to });
    });
    return list;
  }

  function locationById(state, id) { return state.locations.filter(function (l) { return l.id === id; })[0]; }
  function activeLocations(state) { return state.locations.filter(function (l) { return l.active !== false; }); }
  function allRange(state) { return (state.settings && state.settings.allRange) || ALL_RANGE; }
  // 本人の設定（勤務不可曜日・例外日）で勤務不可か。エンジンの ngFn として渡す
  function ngFnFor(state) { return function (userId, date) { return E.isNgDay(state.profiles[userId], date); }; }
  function roleName(state, code) {
    var r = (state.settings.roles || ROLES).filter(function (x) { return x.code === code; })[0];
    return r ? r.name.ja : code;
  }
  // AM の権限（GM はすべて可）
  function can(state, user, perm) {
    if (!user || user.role === 'employee') return false;
    if (user.role === 'corp') return true;
    return !!(state.settings.amPerms || AM_PERMS)[perm];
  }
  function defaultProfile() { return { hiddenStamps: [], ngDays: [], dayExceptions: {} }; }
  function enabledStamps(state) { return state.settings.stamps.filter(function (s) { return s.enabled; }); }
  function requirementsFor(state, locationId, date) {
    var base = E.buildRequirements(state.templates[locationId], enabledStamps(state), date);
    var ov = (state.overrides || []).filter(function (o) { return o.locationId === locationId; });
    return E.applyOverrides(base, ov, date);
  }
  // その日（前日の日跨ぎを含む）にかかる例外
  function overridesOn(state, locationId, date) {
    return (state.overrides || []).filter(function (o) { return o.locationId === locationId && E.onDayAxis(o, date); });
  }
  // 自店のクルー（所属がこの店舗の人）。仮配置案の1段目はこの人たちだけで組む
  function homeCrew(state, locationId) {
    return state.users.filter(function (u) { return u.role === 'employee' && u.homeLocationId === locationId; });
  }
  /*
   * 2段目（ヘルプ）: 自店で埋まらない時間を、ほかの店舗のクルーで埋める
   *   本人の設定でヘルプを受けない人・今月の上限に達した人は除く。応援登録している人を優先する
   *   入れた勤務には help: true と helpFrom（所属店舗）を付ける
   */
  // 仮配置案の判定に使う勤務だけに絞る（この店舗の前後の日と、候補の人のその週と前後の日）。結果は同じで、計算がずっと軽くなる
  function nearFor(work, locId, date, users) {
    var ids = {};
    users.forEach(function (u) { ids[u.id] = true; });
    var week = E.weekDates(date);
    var lo = E.addDays(week[0], -1);
    var hi = E.addDays(week[6], 1);
    var d0 = E.addDays(date, -1);
    var d1 = E.addDays(date, 1);
    return work.filter(function (a) {
      if (a.locationId === locId && a.date >= d0 && a.date <= d1) return true;
      return ids[a.userId] && a.date >= lo && a.date <= hi;
    });
  }
  function helpFill(state, locId, date, work, ng) {
    var used = {};
    work.forEach(function (a) { if (a.help && a.date.slice(0, 7) === date.slice(0, 7)) used[a.userId] = (used[a.userId] || 0) + 1; });
    var cands = state.users.filter(function (u) {
      if (u.role !== 'employee' || u.homeLocationId === locId) return false;
      // その日に希望がある人だけ（計算を軽くする）
      var rec = state.availability[u.id + '|' + date];
      if (!rec || rec.status === 'unavailable') return false;
      var p = state.profiles[u.id] || {};
      if (p.helpPref === 'no') return false;
      if (p.helpPref === 'limited' && (used[u.id] || 0) >= (p.helpMax || 0)) return false;
      return true;
    });
    var ctx = { users: cands, availability: state.availability, assignments: nearFor(work, locId, date, cands), ngFn: ng };
    return E.autoFill(ctx, locId, date, requirementsFor(state, locId, date), {
      capFor: capFor(state),
      bonus: function (u) { return u.supportLocationIds.indexOf(locId) >= 0 ? 400 : 0; }
    }).map(function (a) { a.help = true; a.helpFrom = state.users.filter(function (u) { return u.id === a.userId; })[0].homeLocationId; return a; });
  }
  /*
   * ヘルプで入れた勤務を、出ているヘルプ要請に結びつける（同じ店舗・同じ日・時間が重なる要請の「決まった人」にする）
   * 要請の人数に達したら、その要請は埋まった扱いになる（効果測定の「決定まで」の時間にも使う）
   * state を書き換える（commit の中で呼ぶ）
   */
  function linkHelp(state, list, by) {
    var n = 0;
    list.forEach(function (a) {
      if (!a.help) return;
      var r = (state.helpRequests || []).filter(function (x) {
        return x.status === 'open' && x.fromLoc === a.locationId && x.date === a.date && x.from < a.to && a.from < x.to && (x.helpers || []).length < x.count &&
          !(x.helpers || []).some(function (h) { return h.uid === a.userId; });
      })[0];
      if (!r) return;
      r.helpers = r.helpers || [];
      r.helpers.push({ uid: a.userId, viaLoc: a.helpFrom, assignmentId: a.id, by: by || 'auto', at: nowIso() });
      a.helpRequestId = r.id;
      n++;
    });
    return n;
  }
  function usersForLocation(state, locationId) {
    return state.users.filter(function (u) {
      return u.role === 'employee' && (u.homeLocationId === locationId || u.supportLocationIds.indexOf(locationId) >= 0);
    });
  }

  // ---------- 期限（日時） ----------
  // 期間の締切（ISO・日本時間）。期間ごとの変更・延長があればそれを使う
  function deadlineOf(state, locationId, p) {
    var ov = (state.periodDeadlines || {})[locationId + '|' + p.id];
    if (ov) return ov;
    var l = locationById(state, locationId);
    return E.periodDeadlineAt(p, l.leadDays, l.deadlineMin == null ? h(24) : l.deadlineMin);
  }
  // シフト確定予定（ISO）
  function publishPlanOf(state, locationId, p) {
    var ov = (state.publishPlans || {})[locationId + '|' + p.id];
    if (ov) return ov;
    var l = locationById(state, locationId);
    return E.jstAt(E.addDays(p.start, -(l.publishLead == null ? 3 : l.publishLead)), l.publishMin == null ? h(18) : l.publishMin);
  }
  // 店舗のいま受付中の募集期間（締切の時刻を過ぎていない、いちばん近い期間）
  function openPeriod(state, locationId) {
    var l = locationById(state, locationId);
    return E.openPeriodAt(l.wishUnit, now(), function (p) { return deadlineOf(state, locationId, p); });
  }
  function isClosed(state, locationId, p) { return E.isPast(deadlineOf(state, locationId, p), now()); }
  // 期限後の提出を管理者が許可しているか（全員 or 対象者）
  function lateAllowed(state, locationId, p, userId) {
    var la = (state.lateAllow || {})[locationId + '|' + p.id];
    return !!la && (la.all || (la.uids || []).indexOf(userId) >= 0);
  }
  function canSubmit(state, user, p) {
    return !isClosed(state, user.homeLocationId, p) || lateAllowed(state, user.homeLocationId, p, user.id);
  }

  // 仮配置案の週の上限: 本人の「希望時間（週）」（休憩を含む勤務枠で数えるため1割ほど余裕を持たせる）
  function capFor(state) {
    return function (u) {
      var p = state.profiles[u.id];
      return p && p.weekHours ? Math.round(p.weekHours * 60 * 1.1) : null;
    };
  }
  // ヘルプに出してよいか（本人の設定）。返り値: null=出せる / 'no'=受けない設定 / 'limit'=今月の上限に達した
  function helpBlocked(state, userId, date) {
    var p = state.profiles[userId] || {};
    if (p.helpPref === 'no') return 'no';
    if (p.helpPref === 'limited') {
      var used = state.assignments.filter(function (a) { return a.userId === userId && a.help && a.date.slice(0, 7) === date.slice(0, 7); }).length;
      if (used >= (p.helpMax || 0)) return 'limit';
    }
    return null;
  }
  /*
   * 期間 p の提出記録。同じ期間の記録が無くても、募集単位を変える前に出した
   * 「p をすべて含む期間」（例: 月で提出済み → その月の中の週）の記録があれば提出済みとみなす
   */
  function submissionFor(state, userId, p) {
    var direct = state.submissions[userId + '|' + p.id];
    if (direct) return direct;
    var prefix = userId + '|';
    var found = null;
    Object.keys(state.submissions).forEach(function (k) {
      if (found || k.indexOf(prefix) !== 0) return;
      var id = k.slice(prefix.length);
      var q = E.periodOf(id.split(':')[0], id.split(':')[1]);
      var rec = state.submissions[k];
      if (q.start <= p.start && q.end >= p.end && rec.submittedAt) found = rec;
    });
    return found;
  }
  // 提出の状態: submitted / late（締切を過ぎて未提出） / unsubmitted
  function submissionStatus(state, user, p) {
    var s = submissionFor(state, user.id, p);
    if (s && s.submittedAt) return 'submitted';
    return isClosed(state, user.homeLocationId, p) ? 'late' : 'unsubmitted';
  }

  // ---------- 全店舗の仮シフト（GM のコマンド） ----------
  /*
   * 全店舗の仮シフト（下書き）をまとめて組む。公開はしない
   *   opts.scope: 'open'  … 店舗ごとの受付中の期間（週・2週・月は店舗の設定どおり）
   *               'month' … opts.month（例: '2027-01'）を全店舗そろえて
   *   opts.clear: true なら、対象期間の下書きを消してから組む（公開済みは消さない）
   * 順番: 日付ごとに全店舗を回し、各店舗で 固定シフト → 仮配置案（応援の人を1つの店舗が先に使い切らないように）
   * 返り値: { add: [勤務], removed: 件数, stores: [{ loc, period, fixed, added, rate }] }（state は変えない）
   */
  // 充足率（必要な人×時間のうち、配置で埋まっている割合）
  function rateOf(state, loc, dates, assigns) {
    var need = 0;
    var have = 0;
    var mine = assigns.filter(function (a) { return a.locationId === loc; });
    dates.forEach(function (d) { var f = E.fill(requirementsFor(state, loc, d), mine, d); need += f.need; have += f.have; });
    return need ? have / need : 1;
  }
  // 埋まっていない時間（日ごと）。[{ date, from, to, count }]
  function gapsOf(state, loc, dates, assigns) {
    var mine = assigns.filter(function (a) { return a.locationId === loc; });
    var out = [];
    dates.forEach(function (d) { E.shortages(requirementsFor(state, loc, d), mine, d).forEach(function (g) { out.push({ date: d, from: g.from, to: g.to, count: g.count }); }); });
    return out;
  }
  function planAll(state, opts) {
    opts = opts || {};
    var locs = activeLocations(state);
    var ng = ngFnFor(state);
    var targets = locs.map(function (l) {
      var p = opts.scope === 'month' ? { id: 'month:' + opts.month + '-01', unit: 'month', start: opts.month + '-01', end: E.monthDates(opts.month).slice(-1)[0] } : openPeriod(state, l.id);
      return { loc: l.id, period: p, dates: E.periodDates(p), fixed: 0, added: 0, rate: 0 };
    });
    var inTarget = function (a) { return targets.some(function (x) { return a.locationId === x.loc && a.date >= x.period.start && a.date <= x.period.end; }); };
    var work = state.assignments.filter(function (a) { return !(opts.clear && a.status === 'draft' && inTarget(a)); });
    var removed = state.assignments.length - work.length;
    var added = [];
    var all = [];
    targets.forEach(function (x) { x.dates.forEach(function (d) { if (all.indexOf(d) < 0) all.push(d); }); });
    all.sort();
    all.forEach(function (d) {
      targets.forEach(function (x) {
        if (x.dates.indexOf(d) < 0) return;
        E.expandFixed(state.fixedPatterns.filter(function (fp) { return fp.locationId === x.loc; }), [d], state.availability, work, ng).add.forEach(function (a) {
          a.status = 'draft'; work.push(a); added.push(a); x.fixed++;
        });
        var crew = homeCrew(state, x.loc);
        var ctx = { users: crew, availability: state.availability, assignments: nearFor(work, x.loc, d, crew), ngFn: ng };
        E.autoFill(ctx, x.loc, d, requirementsFor(state, x.loc, d), { capFor: capFor(state) }).forEach(function (a) { work.push(a); added.push(a); x.added++; });
      });
    });
    // 1段目（自店だけ）の充足率を残してから、2段目でヘルプを入れる
    targets.forEach(function (x) { x.ownRate = rateOf(state, x.loc, x.dates, work); x.help = 0; });
    if (opts.help) {
      all.forEach(function (d) {
        targets.forEach(function (x) {
          if (x.dates.indexOf(d) < 0) return;
          helpFill(state, x.loc, d, work, ng).forEach(function (a) { work.push(a); added.push(a); x.help++; });
        });
      });
    }
    targets.forEach(function (x) {
      x.rate = rateOf(state, x.loc, x.dates, work);
      x.gaps = gapsOf(state, x.loc, x.dates, work);
      delete x.dates;
    });
    return { add: added, removed: removed, stores: targets };
  }

  // ---------- 効果測定（試験運用で見る数字） ----------
  /*
   * 店舗・期間ごとの数字
   *   submitRate: 締切までに提出した人の割合 / ownRate: 自店のクルーだけの充足率 / rate: ヘルプを含めた充足率
   *   unfilledHours: 埋まっていない人時 / helpN・helpFilled: その期間のヘルプ要請の数・埋まった数
   *   helpLeadH: ヘルプ要請から埋まるまでの時間（中央値・時間） / buildH: 直近の「仮配置案 → 公開」にかかった時間（時間）
   */
  function metrics(state, loc, p) {
    var dates = E.periodDates(p);
    var crew = homeCrew(state, loc);
    var dl = Date.parse(deadlineOf(state, loc, p));
    var onTime = crew.filter(function (u) { var s = submissionFor(state, u.id, p); return s && s.submittedAt && Date.parse(s.submittedAt) <= dl; }).length;
    var mine = state.assignments.filter(function (a) { return a.locationId === loc; });
    var need = 0;
    var have = 0;
    dates.forEach(function (d) { var f = E.fill(requirementsFor(state, loc, d), mine, d); need += f.need; have += f.have; });
    var helps = (state.helpRequests || []).filter(function (r) { return r.fromLoc === loc && r.date >= p.start && r.date <= p.end; });
    var leads = helps.filter(function (r) { return (r.helpers || []).length >= r.count; }).map(function (r) {
      var last = Math.max.apply(null, r.helpers.map(function (x) { return Date.parse(x.at); }));
      return (last - Date.parse(r.at)) / 3600000;
    }).sort(function (a, b) { return a - b; });
    // 直近の「仮配置案（または全店舗の仮シフト）」から「公開」までの時間
    var buildH = null;
    var acts = state.audit.filter(function (x) { return (x.loc === loc || x.loc === '*') && (x.type === 'hAuto' || x.type === 'hPublish'); }).slice().reverse();
    var start = null;
    acts.forEach(function (x) {
      if (x.type === 'hAuto' && start == null) start = Date.parse(x.at);
      if (x.type === 'hPublish' && x.loc === loc && start != null) { buildH = (Date.parse(x.at) - start) / 3600000; start = null; }
    });
    return {
      crew: crew.length,
      submitRate: crew.length ? onTime / crew.length : 0,
      ownRate: rateOf(state, loc, dates, state.assignments.filter(function (a) { return !a.help; })),
      rate: need ? have / need : 1,
      unfilledHours: (need - have) / 4,
      helpN: helps.length,
      helpFilled: helps.filter(function (r) { return (r.helpers || []).length >= r.count; }).length,
      helpLeadH: leads.length ? leads[Math.floor(leads.length / 2)] : null,
      buildH: buildH
    };
  }

  // ---------- 通知（クールタイムを保存側で判定） ----------
  function cooldownMs(state, type) {
    var cd = (state.settings.cooldowns || COOLDOWNS)[type];
    if (type === 'publish') return Infinity; // 同じ確定版には1回だけ
    return (cd == null ? COOLDOWNS[type] || 1 : cd) * 3600000;
  }
  function uniq(list) { return list.filter(function (x, i) { return list.indexOf(x) === i; }); }
  // 送る前の確認（画面のボタンの状態・次回送信可能時刻の表示に使う）
  function cooldownStatus(state, req) {
    var r = E.splitByCooldown(state.notifyLog || [], { type: req.type, loc: req.loc, caseKey: req.caseKey, version: req.version }, uniq(req.to || []), cooldownMs(state, req.type), now());
    var next = r.blocked.map(function (b) { return b.nextAt; }).filter(function (x) { return x != null; });
    r.nextAt = next.length ? Math.min.apply(null, next) : null;
    return r;
  }

  // ---------- テストデータ ----------
  /*
   * 期間の提出記録を、パターンに合わせて作る
   *   受付中より前の期間: 提出済み（late パターンは「締切後〜開始前の期間」を未提出のまま＝期限超過）
   *   受付中の期間: unsubmitted パターン以外は提出済み
   */
  function seedSubmissions(state, u, pat) {
    var open = openPeriod(state, u.homeLocationId);
    var p = E.periodOf(open.unit, state.currentMonth + '-01');
    for (var guard = 0; guard < 14 && p.start <= open.start; guard++) {
      var dl = deadlineOf(state, u.homeLocationId, p);
      var closedNotStarted = p.start > state.today && p.start < open.start;
      var skip = (p.id === open.id && pat.status === 'unsubmitted') || (pat.status === 'late' && (closedNotStarted || p.id === open.id));
      if (!skip) state.submissions[u.id + '|' + p.id] = { submittedAt: new Date(Math.min(E.jstMs(dl) - 3600000 * 30, now() - 3600000)).toISOString() };
      p = E.shiftPeriod(p, 1);
    }
  }

  // テスターのその日の希望（同じ人・同じ日なら毎回同じ。勤務不可曜日は呼ぶ側で除く）
  function wishRec(state, u, d) {
    var sk = u.seedKey.split(':');
    var pat = PATTERNS.filter(function (x) { return x.key === u.pattern; })[0];
    var base = state.seedMonth || state.currentMonth;
    var di = Math.round((Date.parse(d + 'T00:00:00Z') - Date.parse(base + '-01T00:00:00Z')) / 86400000);
    var idx = di + 7 * ((Number(sk[0]) * 7) % 12);
    var r;
    if (di >= 0 && idx < 62 + 7 * 12) {
      var avr = crewRng(200, Number(sk[1]));
      for (var n = 0; n <= idx; n++) r = avr();
    } else r = crewRng(300 + Number(sk[0]), Number(sk[1]) * 1000 + Math.abs(di))();
    if (r < 0.12) return { status: 'unavailable', ranges: [] };
    if (r < 0.7) return { status: 'available', ranges: E.applyStamp([], stampRanges(state, pat.bands), false) };
    return null;
  }
  function isBot(u) { return !!(u && u.isTester && u.role === 'employee' && u.seedKey && !u.manualNo); }

  /*
   * 自動で応答するテスター（テスト環境だけ）。通知を受け取ったらすぐに返す
   *   催促: 提出できれば、その期間の希望を入れて提出する（期限後で許可が無ければ既読だけ）
   *   ヘルプ募集: 本人の設定で受けられる人のうち、およそ6割が応募する
   *   確定・お知らせ: 既読にする
   * 手で操作するテスター（manualNo）と、テスター以外の利用者には何もしない
   */
  function botReply(state, msg) {
    var out = { submitted: 0, volunteered: 0, read: 0 };
    if (!isTestEnv()) return out;
    var at = now() + 1000;
    var period = null;
    if (msg.type === 'remind' && msg.caseKey) {
      var parts = String(msg.caseKey).split(':');
      period = E.periodOf(parts[0], parts[1]);
    }
    var help = msg.type === 'help' && msg.meta ? state.helpRequests.filter(function (r) { return r.id === msg.meta.helpId; })[0] : null;
    msg.to.forEach(function (uid) {
      var u = state.users.filter(function (x) { return x.id === uid; })[0];
      if (!isBot(u)) return;
      msg.readBy[uid] = new Date(at).toISOString();
      out.read++;
      if (period && canSubmit(state, u, period)) {
        var prof = state.profiles[uid] || {};
        E.periodDates(period).forEach(function (d) {
          var key = uid + '|' + d;
          if (state.availability[key] || E.isNgDay(prof, d)) return;
          var rec = wishRec(state, u, d);
          if (rec) state.availability[key] = rec;
        });
        state.submissions[uid + '|' + period.id] = { submittedAt: new Date(at).toISOString(), late: isClosed(state, u.homeLocationId, period), auto: true };
        out.submitted++;
      }
      if (help && !helpBlocked(state, uid, help.date)) {
        var sk = u.seedKey.split(':');
        if (crewRng(400 + Number(sk[0]), Number(sk[1]))() < 0.6) {
          help.volunteers = (help.volunteers || []).filter(function (v) { return v.uid !== uid; });
          help.volunteers.push({ uid: uid, at: new Date(at).toISOString(), status: 'pending', auto: true });
          out.volunteered++;
        }
      }
    });
    return out;
  }

  function seedTesters(state, rand, counts) {
    var cur = state.currentMonth;
    state.seedMonth = cur; // テスターの希望の並びの起点（wishRec）
    var next = shiftMonth(cur, 1);
    var locs = activeLocations(state);
    var users = buildTesters(rand, locs, counts);
    var crews = users.filter(function (u) { return u.role === 'employee'; });
    state.users = state.users.concat(users);
    crews.forEach(function (u) {
      var pat = PATTERNS.filter(function (x) { return x.key === u.pattern; })[0];
      // 本人ごとの乱数（店舗・番号から決まる。buildTesters で使った分の続き）
      var sk = u.seedKey.split(':');
      var rand = crewRng(Number(sk[0]) + 100, Number(sk[1]));
      void rand;
      var open = openPeriod(state, u.homeLocationId);
      var prof = defaultProfile();
      prof.ngDays = (pat.ngDays || []).slice();
      prof.prefDays = (pat.prefDays || [1, 2, 3, 4, 5, 6, 0]).slice();
      prof.prefBands = pat.bands.slice();
      prof.weekDays = 3 + Math.floor(rand() * 3);
      prof.weekHours = 15 + Math.floor(rand() * 15);
      prof.monthDays = prof.weekDays * 4;
      prof.monthHours = prof.weekHours * 4;
      var hr = rand();
      prof.helpPref = hr < 0.12 ? 'no' : hr < 0.24 ? 'limited' : 'ok';
      prof.helpMax = prof.helpPref === 'limited' ? 2 : null;
      prof.fixedRequest = null;
      // 使うスタンプ: よく押す帯と手入力・マイスタンプだけ出す（ほかの標準スタンプは非表示）
      prof.hiddenStamps = STAMPS.map(function (s) { return s.id; }).concat(['all']).filter(function (id) { return pat.bands.indexOf(id) < 0; });
      if (pat.exception) {
        // 火曜は勤務不可だが、受付中の期間の最初の火曜だけ勤務可能。ほかに1日だけ勤務不可
        var tue = open.start;
        while (E.weekday(tue) !== 2) tue = E.addDays(tue, 1);
        prof.dayExceptions[tue] = 'ok';
        prof.dayExceptions[E.addDays(tue, 2)] = 'ng';
      }
      state.profiles[u.id] = prof;
      // 個人用スタンプ（半分ほどの人が1〜2個）
      var ps = [null, null, null];
      if (rand() < 0.5) ps[0] = { name: '授業後', from: h(17), to: h(22), pref: false };
      if (rand() < 0.3) ps[1] = { name: '短時間', from: h(10), to: h(14), pref: false };
      state.personalStamps[u.id] = ps;
      // 希望: 今月と来月（未提出の人は受付中の期間から先を空ける。勤務不可の日は入れない）
      // 希望の出し方は「店舗の中で k 番目の人」ごとに共通の並びを、店舗ごとに1週ずつずらして使う
      // （どの店舗にも同じような希望の人がそろい、店舗による偏りが出ない）
      E.monthDates(cur).concat(E.monthDates(next)).forEach(function (d) {
        if (pat.status === 'unsubmitted' && d >= open.start) return;
        if (E.isNgDay(prof, d)) return;
        var rec = wishRec(state, u, d);
        if (rec) state.availability[u.id + '|' + d] = rec;
      });
      seedSubmissions(state, u, pat);
    });
    // 固定シフトの例: 1店目と2店目で1名ずつ（承認済み）。3店目の1名は申請中
    var byLoc = function (i) { return crews.filter(function (u) { return u.homeLocationId === locs[i].id; }); };
    state.fixedPatterns.push({ id: 'fx1', userId: byLoc(0)[1].id, locationId: locs[0].id, days: [1, 3, 5], from: h(9), to: h(14) });
    state.fixedPatterns.push({ id: 'fx2', userId: byLoc(1)[3].id, locationId: locs[1].id, days: [2, 4], from: h(18), to: h(22) });
    var req0 = byLoc(2)[0];
    state.profiles[req0.id].fixedRequest = { days: [6, 0], from: h(9), to: h(14), note: '土日は固定で入りたいです', status: 'pending', at: nowIso() };
    // ヘルプ要請の例: 京急蒲田駅前店が、受付中の期間の最初の土曜 18:00〜22:00 に1名（募集期限は2日前の15:30）
    var hp = openPeriod(state, 's3');
    var sat = hp.start;
    while (E.weekday(sat) !== 6) sat = E.addDays(sat, 1);
    state.helpRequests.push({ id: 'help0', fromLoc: 's3', toGM: true, date: sat, from: h(18), to: h(22), count: 1, note: '夕方のピークに1名お願いします', status: 'open', createdBy: '渡辺 彩花', at: nowIso(), deadlineAt: E.jstAt(E.addDays(sat, -2), h(15.5)), helpers: [], volunteers: [] });
    // 確定シフト: 受付中の期間より前・今日より前の日を、固定シフト → 仮配置案の順に埋めて公開済みにする
    var ng = ngFnFor(state);
    E.monthDates(cur).forEach(function (d) {
      locs.forEach(function (loc) {
        if (d >= openPeriod(state, loc.id).start) return;
        E.expandFixed(state.fixedPatterns.filter(function (p) { return p.locationId === loc.id; }), [d], state.availability, state.assignments, ng).add.forEach(function (a) {
          a.id = 'as' + state.nextId++; a.status = 'published'; state.assignments.push(a);
        });
        var ctx = { users: homeCrew(state, loc.id), availability: state.availability, assignments: state.assignments, ngFn: ng };
        E.autoFill(ctx, loc.id, d, requirementsFor(state, loc.id, d), { capFor: capFor(state) }).forEach(function (a) {
          // 欠員の表示を試せるよう、ごく一部は配置しないでおく（急な欠員の想定）
          if (rand() < 0.05) return;
          a.id = 'as' + state.nextId++; a.status = 'published'; state.assignments.push(a);
        });
      });
    });
    // 店舗間の応援勤務の例: 2店目のクルーが1店目にヘルプで入る（今月の受付済みの日）
    // 重ならない人を探す（その日のほかの勤務と重なる人は飛ばす）
    var hd = E.addDays(state.today, -1);
    byLoc(1).some(function (helper) {
      if (state.profiles[helper.id].helpPref === 'no') return false;
      var ha = { userId: helper.id, locationId: locs[0].id, date: hd, from: h(18), to: h(26), status: 'published', help: true, helpFrom: helper.homeLocationId, breaks: E.defaultBreaks(h(18), h(26)) };
      if (E.conflictsFor(state.assignments, ha).length || E.availabilityFor(state.availability, helper.id, hd, ha.from, ha.to, ng) === 'unavailable') return false;
      ha.id = 'as' + state.nextId++;
      state.assignments.push(ha);
      return true;
    });
    return state;
  }

  function baseState() {
    var today = todayTokyo();
    var locations = makeLocations();
    var state = {
      version: VERSION, rev: 1, today: today, currentMonth: today.slice(0, 7),
      locations: locations, users: [],
      availability: {}, submissions: {}, profiles: {}, templates: { hq: clone(HQ_TEMPLATE) },
      overrides: [], personalStamps: {}, assignments: [], requests: [], messages: [], helpRequests: [], fixedPatterns: [],
      notifyLog: [], periodDeadlines: {}, publishPlans: {}, lateAllow: {}, audit: [], nextId: 1,
      settings: { step: 30, stamps: clone(STAMPS), stampsVersion: 3, allColor: 'lime', personalColor: 'pink', allRange: clone(ALL_RANGE), roles: clone(ROLES), amPerms: clone(AM_PERMS), cooldowns: clone(COOLDOWNS) }
    };
    locations.forEach(function (l) { state.templates[l.id] = { copiedFrom: 'hq', days: clone(TEST_STORE_DAYS) }; });
    // ワンオペの例外（テスト用）: 1店目の来月最初の水曜 2:00〜5:00
    var wed = shiftMonth(state.currentMonth, 1) + '-01';
    while (E.weekday(wed) !== 3) wed = E.addDays(wed, 1);
    // 例外の例: 来月の最初の水曜、客の少ない 15:00〜17:00 だけワンオペ（深夜・早朝は2人体制なのでワンオペにしない）
    state.overrides.push({ id: 'ov1', locationId: locations[0].id, date: wed, from: h(15), to: h(17), count: 1, kind: 'oneop' });
    return state;
  }
  function seed() {
    var state = baseState();
    if (!isTestEnv()) return state; // 本番ではテスターを作らない
    return seedTesters(state, rng(20261208));
  }

  // テストデータ（isTester のアカウントと、その人たちに結びつくデータ）だけを消す。本番の利用者・マスターは残す
  function removeTesters(state) {
    var ids = {};
    state.users.forEach(function (u) { if (u.isTester) ids[u.id] = true; });
    function keepKey(k) { return !ids[k.split('|')[0]]; }
    state.users = state.users.filter(function (u) { return !u.isTester; });
    ['availability', 'submissions'].forEach(function (f) { Object.keys(state[f]).forEach(function (k) { if (!keepKey(k)) delete state[f][k]; }); });
    Object.keys(state.profiles).forEach(function (k) { if (ids[k]) delete state.profiles[k]; });
    Object.keys(state.personalStamps).forEach(function (k) { if (ids[k]) delete state.personalStamps[k]; });
    state.assignments = state.assignments.filter(function (a) { return !ids[a.userId]; });
    state.fixedPatterns = state.fixedPatterns.filter(function (p) { return !ids[p.userId]; });
    state.requests = state.requests.filter(function (r) { return !ids[r.userId]; });
    state.messages = state.messages.filter(function (m) { m.to = m.to.filter(function (x) { return !ids[x]; }); return m.to.length; });
    state.notifyLog = (state.notifyLog || []).filter(function (e) { return !ids[e.uid]; });
    // テスターが作ったヘルプ要請・テスターだけで埋まったヘルプは消す
    state.helpRequests = state.helpRequests.filter(function (r) { return !r.isTestData && r.id !== 'help0'; });
    state.helpRequests.forEach(function (r) { r.helpers = (r.helpers || []).filter(function (x) { return !ids[x.uid]; }); r.volunteers = (r.volunteers || []).filter(function (x) { return !ids[x.uid]; }); });
    return state;
  }

  /*
   * 以前の保存データを引き継ぐ（希望・確定シフト・提出・履歴などはそのまま）
   * v3 → v4: 時間帯マスター・店舗10店（改訂前）・役職 GM/AM・個人設定
   * v4 → v5: 蒲田ブロックの店舗候補を改訂（改訂版に無い4店は削除せず無効に）、期限の時刻・通知の送信履歴・テスター印
   */
  function migrate(s) {
    if (s.version === 3) {
      var names = { morning: ['昼帯', 'Midday', '昼'], daytime: ['午後帯', 'Afternoon', '午'], evening: ['夜帯', 'Evening', '夜'], overnight: ['深夜帯（朝帯）', 'Overnight', '深'] };
      var colors = { morning: 'green', daytime: 'teal', evening: 'blue', overnight: 'purple' };
      s.settings.stamps.forEach(function (st) {
        if (names[st.id]) { st.name = { ja: names[st.id][0], en: names[st.id][1] }; st.short = { ja: names[st.id][2], en: names[st.id][1].charAt(0) }; st.color = colors[st.id]; }
      });
      if (!s.settings.stamps.some(function (st) { return st.id === 'early'; })) s.settings.stamps.unshift(clone(STAMPS[0]));
      s.settings.stampsVersion = (s.settings.stampsVersion || 1) + 1;
      s.settings.allRange = clone(ALL_RANGE);
      s.settings.allColor = 'lime';
      s.settings.roles = clone(ROLES);
      s.settings.amPerms = clone(AM_PERMS);
      V4_STORE_NAMES.forEach(function (name, i) {
        var id = 's' + (i + 1);
        var cur = s.locations.filter(function (l) { return l.id === id; })[0];
        if (cur) { cur.name = { ja: name, en: name }; cur.block = '蒲田'; cur.blockStatus = 'candidate'; cur.active = true; cur.window = clone(ALL_RANGE); }
        else { s.locations.push({ id: id, name: { ja: name, en: name }, tz: 'Asia/Tokyo', window: clone(ALL_RANGE), block: '蒲田', blockStatus: 'candidate', active: true, wishUnit: 'month', leadDays: 10 }); s.templates[id] = { copiedFrom: 'hq', days: clone(s.templates.hq.days) }; }
      });
      s.users.forEach(function (u) {
        if (u.id === 'a_corp') { u.title = 'GM'; u.name = 'GM'; u.locationIds = s.locations.map(function (l) { return l.id; }); }
        else if (u.role === 'store') { u.title = 'AM'; u.name = u.name.replace(/^\d号店 店長$/, function (m) { return 'AM（' + locationById(s, 's' + m.charAt(0)).name.ja + '）'; }); }
      });
      if (!s.users.some(function (u) { return u.id === 'a_am_new'; })) s.users.push({ id: 'a_am_new', order: 0, name: 'AM（追加店舗）', title: 'AM', role: 'store', locationIds: ['s4', 's5', 's6', 's7', 's8', 's9', 's10'] });
      Object.keys(s.personalStamps || {}).forEach(function (k) { while (s.personalStamps[k].length < PERSONAL_SLOTS) s.personalStamps[k].push(null); });
      s.users.forEach(function (u) { if (u.role === 'employee') s.profiles[u.id] = Object.assign(defaultProfile(), s.profiles[u.id] || {}); });
      s.version = 4;
    }
    if (s.version === 4) {
      // 店舗: 改訂版の名前・並びに。改訂版に無い店舗は削除せず無効にする（勤務・履歴との関連を残す）
      var order = {};
      STORE_DEFS.forEach(function (def, i) {
        order[def.id] = i;
        var cur = locationById(s, def.id);
        if (cur) { cur.name = { ja: def.name, en: def.name }; cur.active = true; cur.block = cur.block || '蒲田'; }
        else { s.locations.push(makeLocation(def, i)); s.templates[def.id] = { copiedFrom: 'hq', days: clone(s.templates.hq.days) }; }
      });
      s.locations.forEach(function (l) {
        if (l.deadlineMin == null) l.deadlineMin = h(24);
        if (l.publishLead == null) { l.publishLead = 3; l.publishMin = h(18); }
        if (REMOVED_V4.indexOf(l.id) >= 0 && order[l.id] == null) { l.active = false; l.removedFromBlock = true; l.note = '2026-12 の店舗候補改訂で候補から外した'; }
      });
      s.locations.sort(function (a, b) { return (order[a.id] == null ? 99 : order[a.id]) - (order[b.id] == null ? 99 : order[b.id]); });
      // 試作で作ったアカウントはすべてテスト用（本番の利用者は、まだいない）
      s.users.forEach(function (u) { if (/^(t\d{3}|a_)/.test(u.id)) u.isTester = true; });
      s.users.forEach(function (u) { if (u.role === 'corp') u.locationIds = s.locations.map(function (l) { return l.id; }); });
      s.settings.cooldowns = clone(COOLDOWNS);
      s.notifyLog = s.notifyLog || [];
      s.periodDeadlines = s.periodDeadlines || {};
      s.publishPlans = s.publishPlans || {};
      s.lateAllow = s.lateAllow || {};
      s.version = 5;
    }
    return s;
  }

  function read() {
    try {
      var raw = window.localStorage.getItem(KEY);
      if (!raw) {
        // 以前の保存先にデータがあれば引き継ぐ（以前のデータは消さずに残す）
        for (var i = 0; i < OLD_KEYS.length; i++) {
          var old = window.localStorage.getItem(OLD_KEYS[i]);
          if (old) { var m = migrate(JSON.parse(old)); window.localStorage.setItem(KEY, JSON.stringify(m)); return m; }
        }
      }
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return memory; }
  }
  function write(state) {
    memory = state;
    try { window.localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* 保存できない環境では、この画面の中だけで保持する */ }
  }
  function addAudit(state, audit) {
    if (!audit) return;
    audit.at = nowIso();
    state.audit.unshift(audit);
    if (state.audit.length > 500) state.audit.length = 500;
  }

  var Store = {
    KEY: KEY,
    COLORS: COLORS,
    PERSONAL_SLOTS: PERSONAL_SLOTS,
    PATTERNS: PATTERNS,
    CREW_COUNTS: CREW_COUNTS,
    planAll: planAll,
    metrics: metrics,
    isBot: isBot,
    load: function () {
      var s = read();
      if (!s || s.version !== VERSION) { s = s ? migrate(s) : null; if (!s || s.version !== VERSION) s = seed(); write(s); }
      // 後から足した項目（テストデータを作り直さずに使えるように）
      ['helpRequests', 'fixedPatterns', 'notifyLog'].forEach(function (f) { if (!s[f]) s[f] = []; });
      ['periodDeadlines', 'publishPlans', 'lateAllow'].forEach(function (f) { if (!s[f]) s[f] = {}; });
      if (!s.settings.cooldowns) s.settings.cooldowns = clone(COOLDOWNS);
      s.users.forEach(function (u) { if (u.role === 'employee' && !s.profiles[u.id]) s.profiles[u.id] = defaultProfile(); });
      s.today = todayTokyo();
      return s;
    },
    reset: function () { var s = seed(); write(s); return s; },
    /*
     * 保存。読み込んだときの rev と保存先の rev が違えば、別の画面が先に保存している
     * → 上書きせずに false を返し、画面は最新を読み直す（同時編集の上書き対策・二重タップ対策）
     */
    commit: function (state, mutate, audit) {
      var latest = read();
      if (latest && latest.rev !== state.rev) return { ok: false, state: latest };
      mutate(state);
      state.rev += 1;
      addAudit(state, audit);
      write(state);
      return { ok: true, state: state };
    },
    /*
     * 一斉通知を送る（催促・ヘルプ募集・確定通知・その他）
     * req: { type, loc, caseKey, to:[userId], text, fromName, version?, meta? }
     * 保存先の最新の送信履歴で、対象者ごとにクールタイムを判定する（画面を開き直しても・別の端末からでも同じ結果）
     * 返り値: { ok, sent:[userId], blocked:[{uid,nextAt}], nextAt, state }
     */
    send: function (state, req, audit) {
      var latest = read() || state;
      if (latest.rev !== state.rev) return { ok: false, stale: true, sent: [], blocked: [], state: latest };
      var st = cooldownStatus(latest, req);
      if (!st.send.length) return { ok: false, sent: [], blocked: st.blocked, nextAt: st.nextAt, state: latest };
      var at = now();
      var msg = { id: 'msg' + latest.nextId++, type: req.type, caseKey: req.caseKey, version: req.version, locationId: req.loc, fromName: req.fromName, to: st.send.slice(), text: req.text, at: new Date(at).toISOString(), readBy: {}, meta: req.meta || null };
      latest.messages.unshift(msg);
      // テスト環境: 自動で応答するテスターがすぐに返す
      var bot = botReply(latest, msg);
      st.send.forEach(function (uid) { latest.notifyLog.push({ type: req.type, loc: req.loc, caseKey: req.caseKey, uid: uid, at: at, version: req.version }); });
      // 送信履歴は60日分を残す
      latest.notifyLog = latest.notifyLog.filter(function (e) { return e.at > at - 60 * 86400000; });
      latest.rev += 1;
      if (audit) { audit.detail = (audit.detail || '') + ' → ' + st.send.length + '名'; addAudit(latest, audit); }
      if (bot.submitted || bot.volunteered) addAudit(latest, { type: 'hBot', loc: req.loc, actor: 'テスター（自動）', detail: '提出 ' + bot.submitted + '名・応募 ' + bot.volunteered + '名' });
      write(latest);
      return { ok: true, sent: st.send, blocked: st.blocked, nextAt: st.nextAt, bot: bot, state: latest };
    },
    cooldownStatus: cooldownStatus,
    cooldownMs: cooldownMs,
    // テストデータの一括削除・再生成（本番環境では使えない）
    deleteTestData: function (state) {
      if (!isTestEnv()) return { ok: false, reason: 'production', state: state };
      var latest = read() || state;
      removeTesters(latest);
      latest.rev += 1;
      addAudit(latest, { type: 'hTestData', loc: '*', detail: 'delete' });
      write(latest);
      return { ok: true, state: latest };
    },
    regenerateTestData: function (state, opts) {
      if (!isTestEnv()) return { ok: false, reason: 'production', state: state };
      var latest = read() || state;
      removeTesters(latest);
      latest.today = todayTokyo();
      latest.currentMonth = latest.today.slice(0, 7);
      seedTesters(latest, rng(20261208), opts && opts.crewCounts);
      latest.rev += 1;
      addAudit(latest, { type: 'hTestData', loc: '*', detail: 'regenerate' });
      write(latest);
      return { ok: true, state: latest };
    },
    isTestEnv: isTestEnv,
    setNow: function (ms) { nowOverride = ms; }, // テスト用（保存しない）
    now: now,
    nowIso: nowIso,
    newId: function (state) { return 'as' + state.nextId++; },
    requirementsFor: requirementsFor,
    overridesOn: overridesOn,
    usersForLocation: usersForLocation,
    homeCrew: homeCrew,
    helpFill: helpFill,
    linkHelp: linkHelp,
    nearFor: nearFor,
    rateOf: rateOf,
    gapsOf: gapsOf,
    enabledStamps: enabledStamps,
    stampRanges: stampRanges,
    locationById: locationById,
    openPeriod: openPeriod,
    deadlineOf: deadlineOf,
    publishPlanOf: publishPlanOf,
    isClosed: isClosed,
    lateAllowed: lateAllowed,
    canSubmit: canSubmit,
    submissionFor: submissionFor,
    submissionStatus: submissionStatus,
    capFor: capFor,
    ngFnFor: ngFnFor,
    activeLocations: activeLocations,
    allRange: allRange,
    roleName: roleName,
    can: can,
    makeLocation: makeLocation,
    defaultProfile: defaultProfile,
    migrate: migrate,
    helpBlocked: helpBlocked,
    shiftMonth: shiftMonth,
    todayTokyo: todayTokyo,
    clone: clone
  };
  window.SchedStore = Store;
})();
