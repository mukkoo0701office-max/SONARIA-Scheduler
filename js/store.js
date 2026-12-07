/*
 * データの保存（試作版はブラウザの localStorage）とテストデータの作成
 * 仮: 本番では Supabase（Postgres）に置き換える。画面からはこのファイルの関数だけを使う
 *
 * テスター: 「テスター1」〜「テスター100」（従業員）。管理者アカウントは別に用意する
 * 店舗・時間帯はすき家型（24時間営業）を想定した初期値（docs/SHIFT_STAMP_AND_VIEWS_SPEC.md）
 */
(function () {
  'use strict';
  var E = window.SchedEngine;
  var KEY = 'sonaria-scheduler:v4';
  var OLD_KEY = 'sonaria-scheduler:v3'; // 以前の保存先。見つかればデータを引き継いで移す
  var VERSION = 4;
  var memory = null; // localStorage が使えないときの退避先

  function todayTokyo() {
    // 店舗のタイムゾーン（試作版は Asia/Tokyo 固定）で今日を決める
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).slice(0, 10);
  }
  function shiftMonth(ym, n) {
    var y = Number(ym.slice(0, 4));
    var m = Number(ym.slice(5, 7)) - 1 + n;
    y += Math.floor(m / 12);
    m = ((m % 12) + 12) % 12;
    return y + '-' + (m < 9 ? '0' : '') + (m + 1);
  }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }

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
   * ID は以前のデータと揃えている（morning=9〜14、daytime=14〜18 は時間が同じなので名前だけ変えた）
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
   * 店舗マスター: 蒲田ブロックの店舗候補（正式な所属は未確認 → blockStatus: 'candidate'）
   * 管理者（GM）が所属の確認・確定・変更、追加・名称変更・無効化をする
   */
  var STORE_NAMES = ['サンライズ蒲田店', '環八蒲田四丁目店', '京急蒲田駅前店', '梅屋敷駅東店', '糀谷店', '大田南六郷店', '大森町駅前店', '大田東邦医大通店', '環八穴守稲荷店', '環七平和島店'];
  function makeLocation(i, name) {
    // 希望の募集単位: 初期は月ごと（2店目は2週、3店目は週。違いを試せるように）
    return { id: 's' + (i + 1), name: { ja: name, en: name }, tz: 'Asia/Tokyo', window: clone(ALL_RANGE), block: '蒲田', blockStatus: 'candidate', active: true,
      wishUnit: i === 1 ? '2week' : i === 2 ? 'week' : 'month', leadDays: i === 1 ? 5 : i === 2 ? 3 : 10 };
  }
  var LOCATIONS = STORE_NAMES.map(function (n, i) { return makeLocation(i, n); });

  // 役職マスター: 管理職は GM・AM の2種類だけ。通常スタッフはクルー
  var ROLES = [
    { code: 'GM', name: { ja: 'ゼネラルマネージャー', en: 'General Manager' } },
    { code: 'AM', name: { ja: 'エリアマネージャー', en: 'Area Manager' } }
  ];
  // AM ができること（GM が設定で変えられる）。GM はすべてできる
  var AM_PERMS = { templates: true, overrides: true, periodUnit: true, publish: true, fixedApprove: true, staffHome: false };

  // 雛形: 曜日（0=日〜6=土）ごとの、帯の人数＋細かい時間帯の追加人数
  function makeDays(weekdayCfg, weekendCfg) {
    var days = {};
    for (var w = 0; w < 7; w++) days[w] = clone(w === 0 || w === 6 ? weekendCfg : weekdayCfg);
    return days;
  }
  var HQ_TEMPLATE = {
    name: { ja: '本部の雛形（すき家型）', en: 'Company template' },
    days: makeDays(
      { bands: { early: 1, morning: 2, daytime: 2, evening: 3, overnight: 1 }, extra: [{ from: h(11), to: h(14), count: 1 }] },
      { bands: { early: 1, morning: 2, daytime: 3, evening: 3, overnight: 2 }, extra: [{ from: h(11), to: h(14), count: 1 }, { from: h(18), to: h(21), count: 1 }] }
    )
  };

  // 働き方のタイプ（テストデータ用）。押すスタンプの組み合わせ
  var TYPES = {
    early: [['early'], ['early', 'morning']],
    morning: [['morning']],
    dayfull: [['morning', 'daytime']],
    afternoon: [['daytime', 'evening']],
    evening: [['evening'], ['daytime', 'evening']],
    night: [['overnight'], ['evening', 'overnight']],
    all: [['all']]
  };

  // マイスタンプ（本人用・2枠）の初期値。テスターが個人設定で書き換えられる
  var PERSONAL_DEFAULTS = [
    { name: '授業後', from: h(17), to: h(22), pref: false },
    { name: '土日', from: h(9), to: h(18), pref: false },
    { name: '短時間', from: h(10), to: h(14), pref: false }
  ];
  var PERSONAL_SLOTS = 3;

  /*
   * テスター1〜100 を3店舗に均等（34・33・33人）かつランダムに割り振る
   * 2割ほどは、ほかの1店舗にも応援に入れる
   */
  function buildUsers(rand) {
    var ids = [];
    for (var i = 1; i <= 100; i++) ids.push(i);
    for (var k = ids.length - 1; k > 0; k--) { var j = Math.floor(rand() * (k + 1)); var tmp = ids[k]; ids[k] = ids[j]; ids[j] = tmp; }
    var homeOf = {};
    ids.forEach(function (n, idx) { homeOf[n] = LOCATIONS[idx % LOCATIONS.length].id; });
    var users = [];
    for (var n = 1; n <= 100; n++) {
      var home = homeOf[n];
      var support = [];
      if (rand() < 0.2) {
        var others = LOCATIONS.filter(function (l) { return l.id !== home; });
        support.push(others[Math.floor(rand() * others.length)].id);
      }
      users.push({
        id: 't' + ('00' + n).slice(-3),
        order: n,
        name: 'テスター' + n,
        email: 'tester' + n + '@example.com',
        role: 'employee',
        homeLocationId: home,
        supportLocationIds: support,
        position: n % 2 ? 'hall' : 'kitchen',
        lang: 'ja'
      });
    }
    return users;
  }
  var ADMINS = [
    // title: 役職マスターの GM / AM。role は画面の権限（corp=全店、store=担当店舗だけ）
    { id: 'a_corp', order: 0, name: 'GM', title: 'GM', role: 'corp', locationIds: LOCATIONS.map(function (l) { return l.id; }) },
    { id: 'a_am1', order: 0, name: 'AM（蒲田駅周辺）', title: 'AM', role: 'store', locationIds: ['s1', 's2', 's3', 's4', 's5'] },
    { id: 'a_am2', order: 0, name: 'AM（大森・六郷）', title: 'AM', role: 'store', locationIds: ['s6', 's7', 's8', 's9', 's10'] }
  ];

  function typeOf(user, rand) {
    var r = rand();
    return r < 0.12 ? 'early' : r < 0.3 ? 'night' : r < 0.44 ? 'morning' : r < 0.58 ? 'dayfull' : r < 0.72 ? 'afternoon' : r < 0.93 ? 'evening' : 'all';
  }

  // スタンプ ID の並びから、希望の時間帯を作る
  function stampRanges(state, ids, locationId) {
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
  function usersForLocation(state, locationId) {
    return state.users.filter(function (u) {
      return u.role === 'employee' && (u.homeLocationId === locationId || u.supportLocationIds.indexOf(locationId) >= 0);
    });
  }
  // 店舗のいま受付中の募集期間
  function openPeriod(state, locationId) {
    var l = locationById(state, locationId);
    return E.openPeriod(l.wishUnit, l.leadDays, state.today);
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
  function deadlineOf(state, locationId, p) { return E.periodDeadline(p, locationById(state, locationId).leadDays); }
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
      var unit = id.split(':')[0];
      var q = E.periodOf(unit, id.split(':')[1]);
      var rec = state.submissions[k];
      if (q.start <= p.start && q.end >= p.end && rec.submittedAt) found = rec;
    });
    return found;
  }

  function seed() {
    var today = todayTokyo();
    var cur = today.slice(0, 7);
    var next = shiftMonth(cur, 1);
    var rand = rng(20261207);
    var users = buildUsers(rand);
    users.forEach(function (u) { u._type = typeOf(u, rand); });
    var state = {
      version: VERSION,
      rev: 1,
      today: today,
      currentMonth: cur,
      locations: clone(LOCATIONS),
      users: users.concat(ADMINS),
      availability: {},
      submissions: {},
      profiles: {},
      templates: { hq: clone(HQ_TEMPLATE) },
      overrides: [],
      personalStamps: {},
      assignments: [],
      requests: [],
      messages: [],
      helpRequests: [],
      fixedPatterns: [],
      audit: [],
      nextId: 1,
      settings: { step: 30, stamps: clone(STAMPS), stampsVersion: 2, allColor: 'lime', personalColor: 'pink', allRange: clone(ALL_RANGE), roles: clone(ROLES), amPerms: clone(AM_PERMS) }
    };
    // 店舗の雛形は本部の雛形を複製して、差分だけ変えた状態にしておく
    state.locations.forEach(function (l, i) {
      state.templates[l.id] = { copiedFrom: 'hq', days: clone(HQ_TEMPLATE.days) };
      // 小さめの店舗（4店目以降の偶数番）は夜・深夜を1人少なく
      if (i >= 3 && i % 2 === 1) for (var w = 0; w < 7; w++) { state.templates[l.id].days[w].bands.evening = 2; state.templates[l.id].days[w].bands.overnight = 1; state.templates[l.id].days[w].extra = []; }
    });
    // ワンオペの例外（テスト用）: 1店目・2店目の深夜 2:00〜5:00 を来月の最初の水曜だけワンオペに
    var wed = next + '-01';
    while (E.weekday(wed) !== 3) wed = E.addDays(wed, 1);
    state.overrides.push({ id: 'ov1', locationId: 's1', date: wed, from: h(2), to: h(5), count: 1, kind: 'oneop' });
    state.overrides.push({ id: 'ov2', locationId: 's2', date: wed, from: h(2), to: h(5), count: 1, kind: 'oneop' });

    users.forEach(function (u) {
      state.personalStamps[u.id] = clone(PERSONAL_DEFAULTS);
      // helpPref: ヘルプ（他店舗）を ok=受ける / limited=月 helpMax 回まで / no=受けない（本人が個人設定で決める）
      var hr = rand();
      // ngDays: 毎週の勤務不可曜日（3割ほどが1〜2曜日を設定）
      var ng = [];
      if (rand() < 0.3) { ng.push(Math.floor(rand() * 7)); if (rand() < 0.4) ng.push(Math.floor(rand() * 7)); }
      state.profiles[u.id] = Object.assign(defaultProfile(), {
        monthDays: 12 + Math.floor(rand() * 8), monthHours: 60 + Math.floor(rand() * 40), weekDays: 3 + Math.floor(rand() * 3), weekHours: 15 + Math.floor(rand() * 15),
        helpPref: hr < 0.12 ? 'no' : hr < 0.24 ? 'limited' : 'ok', helpMax: hr >= 0.12 && hr < 0.24 ? 2 : null, fixedRequest: null,
        ngDays: ng.filter(function (x, i) { return ng.indexOf(x) === i; })
      });
    });

    // 希望: 今月と来月の全日（未提出の人は、受付中の期間から先を空ける）
    var dates = E.monthDates(cur).concat(E.monthDates(next));
    var skip = {};
    while (Object.keys(skip).length < 15) skip[users[Math.floor(rand() * users.length)].id] = true;
    users.forEach(function (u) {
      var choices = TYPES[u._type];
      var ids = choices[Math.floor(rand() * choices.length)];
      var open = openPeriod(state, u.homeLocationId);
      dates.forEach(function (d) {
        var r = rand();
        if (skip[u.id] && d >= open.start) return;
        // 勤務不可曜日の日は、希望を入れない（本人が入力できない日）
        if (E.isNgDay(state.profiles[u.id], d)) return;
        var rec = null;
        if (r < 0.14) rec = { status: 'unavailable', ranges: [] };
        else if (r < 0.66) rec = { status: 'available', ranges: E.applyStamp([], stampRanges(state, ids, u.homeLocationId), false) };
        if (rec) state.availability[u.id + '|' + d] = rec;
      });
      // 提出: 受付中の期間より前は提出済み。受付中の期間は未提出の15名以外が提出済み
      var p = E.periodOf(open.unit, cur + '-01');
      for (var guard = 0; guard < 12 && p.start <= open.start; guard++) {
        if (p.start < open.start || !skip[u.id]) state.submissions[u.id + '|' + p.id] = { submittedAt: E.addDays(deadlineOf(state, u.homeLocationId, p), -1) };
        p = E.shiftPeriod(p, 1);
      }
    });
    // 固定シフトの例: 最初の3店舗で2名ずつ（承認済み）。1店目の1名は申請中
    ['s1', 's2', 's3'].forEach(function (loc, li) {
      var staff = users.filter(function (u) { return u.homeLocationId === loc; });
      [[staff[0], [1, 3, 5], h(9), h(14)], [staff[1], [2, 4], h(17), h(22)]].forEach(function (x, k) {
        state.fixedPatterns.push({ id: 'fx' + li + k, userId: x[0].id, locationId: loc, days: x[1], from: x[2], to: x[3] });
      });
    });
    var req0 = users.filter(function (u) { return u.homeLocationId === 's1'; })[2];
    state.profiles[req0.id].fixedRequest = { days: [6, 0], from: h(9), to: h(18), note: '土日は固定で入りたいです', status: 'pending', at: today };
    users.forEach(function (u) { delete u._type; });

    // ヘルプ要請の例: 京急蒲田駅前店（s3）が、受付中の期間の最初の土曜 18:00〜22:00 に1名を GM に要請
    var hp = openPeriod(state, 's3');
    var sat = hp.start;
    while (E.weekday(sat) !== 6) sat = E.addDays(sat, 1);
    state.helpRequests.push({ id: 'help0', fromLoc: 's3', toGM: true, date: sat, from: h(18), to: h(22), count: 1, note: '夕方のピークに1名お願いします', status: 'open', createdBy: 'AM（蒲田駅周辺）', at: new Date().toISOString(), helpers: [] });

    // 確定シフト: 受付中の期間より前の日（今月分）だけ、仮配置案で埋めて公開済みにする
    E.monthDates(cur).forEach(function (d) {
      state.locations.forEach(function (loc) {
        if (d >= openPeriod(state, loc.id).start) return;
        // 固定シフトを先に入れてから、残りを仮配置案で埋める
        E.expandFixed(state.fixedPatterns.filter(function (p) { return p.locationId === loc.id; }), [d], state.availability, state.assignments, ngFnFor(state)).add.forEach(function (a) {
          a.id = 'as' + state.nextId++;
          a.status = 'published';
          state.assignments.push(a);
        });
        var ctx = { users: usersForLocation(state, loc.id), availability: state.availability, assignments: state.assignments, ngFn: ngFnFor(state) };
        E.autoFill(ctx, loc.id, d, requirementsFor(state, loc.id, d), { capFor: capFor(state) }).forEach(function (a) {
          // 欠員の表示を試せるよう、ごく一部は配置しないでおく（急な欠員の想定）
          if (rand() < 0.05) return;
          a.id = 'as' + state.nextId++;
          a.status = 'published';
          state.assignments.push(a);
        });
      });
    });
    return state;
  }

  /*
   * 以前の保存データ（version 3）を引き継ぐ。希望・確定シフト・提出・履歴などはそのまま残す
   * - 時間帯マスター: 9〜14・14〜18 は名前だけ「昼帯」「午後帯」に、22〜翌9 は「深夜帯（朝帯）」に。「朝帯」5〜9 を追加
   * - 店舗: 1〜3号店をサンライズ蒲田店・環八蒲田四丁目店・京急蒲田駅前店に改名し、残り7店舗を追加（スタッフは移さない）
   * - 店長 → AM（担当店舗はそのまま）。4店目以降は新しい AM が担当
   * - マイスタンプは3枠に、個人設定（スタンプの表示・勤務不可曜日・例外日）を追加
   */
  function migrate(s) {
    if (s.version !== 3) return s;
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
    STORE_NAMES.forEach(function (name, i) {
      var id = 's' + (i + 1);
      var cur = s.locations.filter(function (l) { return l.id === id; })[0];
      if (cur) { cur.name = { ja: name, en: name }; cur.block = '蒲田'; cur.blockStatus = 'candidate'; cur.active = true; cur.window = clone(ALL_RANGE); }
      else { s.locations.push(makeLocation(i, name)); s.templates[id] = { copiedFrom: 'hq', days: clone(s.templates.hq.days) }; }
    });
    s.users.forEach(function (u) {
      if (u.id === 'a_corp') { u.title = 'GM'; u.name = 'GM'; u.locationIds = s.locations.map(function (l) { return l.id; }); }
      else if (u.role === 'store') { u.title = 'AM'; u.name = u.name.replace(/^\d号店 店長$/, function (m) { return 'AM（' + locationById(s, 's' + m.charAt(0)).name.ja + '）'; }); }
    });
    if (!s.users.some(function (u) { return u.id === 'a_am_new'; })) s.users.push({ id: 'a_am_new', order: 0, name: 'AM（追加店舗）', title: 'AM', role: 'store', locationIds: ['s4', 's5', 's6', 's7', 's8', 's9', 's10'] });
    Object.keys(s.personalStamps || {}).forEach(function (k) { while (s.personalStamps[k].length < PERSONAL_SLOTS) s.personalStamps[k].push(null); });
    s.users.forEach(function (u) { if (u.role === 'employee') s.profiles[u.id] = Object.assign(defaultProfile(), s.profiles[u.id] || {}); });
    s.version = 4;
    return s;
  }

  function read() {
    try {
      var raw = window.localStorage.getItem(KEY);
      if (!raw) {
        // 以前の保存先にデータがあれば引き継ぐ（以前のデータは消さずに残す）
        var old = window.localStorage.getItem(OLD_KEY);
        if (old) { var m = migrate(JSON.parse(old)); window.localStorage.setItem(KEY, JSON.stringify(m)); return m; }
      }
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return memory; }
  }
  function write(state) {
    memory = state;
    try { window.localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* 保存できない環境では、この画面の中だけで保持する */ }
  }

  var Store = {
    KEY: KEY,
    COLORS: COLORS,
    PERSONAL_SLOTS: PERSONAL_SLOTS,
    load: function () {
      var s = read();
      if (!s || s.version !== VERSION) { s = seed(); write(s); }
      // 後から足した項目（テストデータを作り直さずに使えるように）
      if (!s.helpRequests) s.helpRequests = [];
      if (!s.fixedPatterns) s.fixedPatterns = [];
      s.users.forEach(function (u) { if (u.role === 'employee' && !s.profiles[u.id]) s.profiles[u.id] = defaultProfile(); });
      s.users.forEach(function (u) { if (u.id === 'a_corp' && u.name === '企業管理者') u.name = 'GM'; });
      s.today = todayTokyo();
      return s;
    },
    reset: function () { var s = seed(); write(s); return s; },
    /*
     * 保存。読み込んだときの rev と保存先の rev が違えば、別の画面が先に保存している
     * → 上書きせずに false を返し、画面は最新を読み直す（同時編集の上書き対策）
     */
    commit: function (state, mutate, audit) {
      var latest = read();
      if (latest && latest.rev !== state.rev) return { ok: false, state: latest };
      mutate(state);
      state.rev += 1;
      if (audit) {
        audit.at = new Date().toISOString();
        state.audit.unshift(audit);
        if (state.audit.length > 500) state.audit.length = 500;
      }
      write(state);
      return { ok: true, state: state };
    },
    newId: function (state) { return 'as' + state.nextId++; },
    requirementsFor: requirementsFor,
    overridesOn: overridesOn,
    usersForLocation: usersForLocation,
    enabledStamps: enabledStamps,
    stampRanges: stampRanges,
    locationById: locationById,
    openPeriod: openPeriod,
    deadlineOf: deadlineOf,
    submissionFor: submissionFor,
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
