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
  var KEY = 'sonaria-scheduler:v3';
  var VERSION = 3;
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
    red: { bg: '#FEE4E2', fg: '#B42318', line: '#F04438' }
  };

  // 管理者が配布する固定スタンプ（すき家初期プリセット）。「全時間帯」は店舗の募集範囲から作る
  var STAMPS = [
    { id: 'morning', name: { ja: '朝帯', en: 'Morning' }, short: { ja: '朝', en: 'M' }, from: h(9), to: h(14), color: 'amber', enabled: true },
    { id: 'daytime', name: { ja: '昼帯', en: 'Daytime' }, short: { ja: '昼', en: 'D' }, from: h(14), to: h(18), color: 'green', enabled: true },
    { id: 'evening', name: { ja: '夜帯', en: 'Evening' }, short: { ja: '夜', en: 'E' }, from: h(18), to: h(22), color: 'blue', enabled: true },
    { id: 'overnight', name: { ja: '深夜帯', en: 'Overnight' }, short: { ja: '深', en: 'N' }, from: h(22), to: h(33), color: 'purple', enabled: true }
  ];

  var LOCATIONS = [
    // window: 希望の募集範囲（「全時間帯」スタンプの時間）。開始日を基準に持つ
    // wishUnit: 希望を集める単位（week / 2week / month）、leadDays: 締切は期間の開始の何日前か
    { id: 's1', name: { ja: '1号店（24時間）', en: 'Store 1 (24h)' }, tz: 'Asia/Tokyo', window: { from: h(9), to: h(33) }, wishUnit: 'month', leadDays: 10 },
    { id: 's2', name: { ja: '2号店（24時間）', en: 'Store 2 (24h)' }, tz: 'Asia/Tokyo', window: { from: h(9), to: h(33) }, wishUnit: '2week', leadDays: 5 },
    { id: 's3', name: { ja: '3号店（9時〜22時）', en: 'Store 3 (9:00-22:00)' }, tz: 'Asia/Tokyo', window: { from: h(9), to: h(22) }, wishUnit: 'week', leadDays: 3 }
  ];

  // 雛形: 曜日（0=日〜6=土）ごとの、帯の人数＋細かい時間帯の追加人数
  function makeDays(weekdayCfg, weekendCfg) {
    var days = {};
    for (var w = 0; w < 7; w++) days[w] = clone(w === 0 || w === 6 ? weekendCfg : weekdayCfg);
    return days;
  }
  var HQ_TEMPLATE = {
    name: { ja: '本部の雛形（すき家型）', en: 'Company template' },
    days: makeDays(
      { bands: { morning: 2, daytime: 2, evening: 3, overnight: 1 }, extra: [{ from: h(11), to: h(14), count: 1 }] },
      { bands: { morning: 2, daytime: 3, evening: 3, overnight: 2 }, extra: [{ from: h(11), to: h(14), count: 1 }, { from: h(18), to: h(21), count: 1 }] }
    )
  };

  // 働き方のタイプ（テストデータ用）。押すスタンプの組み合わせ
  var TYPES = {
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
    { name: '土日', from: h(9), to: h(18), pref: false }
  ];
  var PERSONAL_SLOTS = 2;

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
    // GM: 全店舗の上の責任者（ヘルプ要請に対応する）。店長: 自分の店舗だけ
    { id: 'a_corp', order: 0, name: 'GM', role: 'corp', locationIds: ['s1', 's2', 's3'] },
    { id: 'a_s1', order: 0, name: '1号店 店長', role: 'store', locationIds: ['s1'] },
    { id: 'a_s2', order: 0, name: '2号店 店長', role: 'store', locationIds: ['s2'] },
    { id: 'a_s3', order: 0, name: '3号店 店長', role: 'store', locationIds: ['s3'] }
  ];

  function typeOf(user, rand) {
    var r = rand();
    if (user.homeLocationId !== 's3') return r < 0.2 ? 'night' : r < 0.36 ? 'morning' : r < 0.55 ? 'dayfull' : r < 0.7 ? 'afternoon' : r < 0.92 ? 'evening' : 'all';
    return r < 0.25 ? 'morning' : r < 0.5 ? 'dayfull' : r < 0.65 ? 'afternoon' : r < 0.92 ? 'evening' : 'all';
  }

  // スタンプ ID の並びから、希望の時間帯を作る
  function stampRanges(state, ids, locationId) {
    var list = [];
    ids.forEach(function (id) {
      if (id === 'all') { var loc = locationById(state, locationId); list.push({ from: loc.window.from, to: loc.window.to }); return; }
      var s = state.settings.stamps.filter(function (x) { return x.id === id; })[0];
      if (s) list.push({ from: s.from, to: s.to });
    });
    return list;
  }

  function locationById(state, id) { return state.locations.filter(function (l) { return l.id === id; })[0]; }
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
      settings: { step: 30, stamps: clone(STAMPS), stampsVersion: 1, allColor: 'teal', personalColor: 'pink' }
    };
    // 店舗の雛形は本部の雛形を複製して、差分だけ変えた状態にしておく
    state.templates.s1 = { copiedFrom: 'hq', days: clone(HQ_TEMPLATE.days) };
    state.templates.s2 = { copiedFrom: 'hq', days: clone(HQ_TEMPLATE.days) };
    state.templates.s2.days[0].bands.overnight = 1;
    state.templates.s2.days[6].bands.overnight = 1;
    state.templates.s3 = { copiedFrom: 'hq', days: clone(HQ_TEMPLATE.days) };
    for (var w = 0; w < 7; w++) {
      state.templates.s3.days[w].bands.overnight = 0;
      state.templates.s3.days[w].bands.evening = 2;
      state.templates.s3.days[w].extra = [];
    }
    // ワンオペの例外（テスト用）: 1号店・2号店の平日深夜 2:00〜5:00 を来月の最初の水曜だけワンオペに
    var wed = next + '-01';
    while (E.weekday(wed) !== 3) wed = E.addDays(wed, 1);
    state.overrides.push({ id: 'ov1', locationId: 's1', date: wed, from: h(2), to: h(5), count: 1, kind: 'oneop' });
    state.overrides.push({ id: 'ov2', locationId: 's2', date: wed, from: h(2), to: h(5), count: 1, kind: 'oneop' });

    users.forEach(function (u) {
      state.personalStamps[u.id] = clone(PERSONAL_DEFAULTS);
      // helpPref: ヘルプ（他店舗）を ok=受ける / limited=月 helpMax 回まで / no=受けない（本人が個人設定で決める）
      var hr = rand();
      state.profiles[u.id] = {
        monthDays: 12 + Math.floor(rand() * 8), monthHours: 60 + Math.floor(rand() * 40), weekDays: 3 + Math.floor(rand() * 3), weekHours: 15 + Math.floor(rand() * 15),
        helpPref: hr < 0.12 ? 'no' : hr < 0.24 ? 'limited' : 'ok', helpMax: hr >= 0.12 && hr < 0.24 ? 2 : null, fixedRequest: null
      };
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
    // 固定シフトの例: 各店舗2名ずつ（承認済み）。1号店の1名は申請中
    ['s1', 's2', 's3'].forEach(function (loc, li) {
      var staff = users.filter(function (u) { return u.homeLocationId === loc; });
      [[staff[0], [1, 3, 5], h(9), h(14)], [staff[1], [2, 4], h(17), h(22)]].forEach(function (x, k) {
        state.fixedPatterns.push({ id: 'fx' + li + k, userId: x[0].id, locationId: loc, days: x[1], from: x[2], to: x[3] });
      });
    });
    var req0 = users.filter(function (u) { return u.homeLocationId === 's1'; })[2];
    state.profiles[req0.id].fixedRequest = { days: [6, 0], from: h(9), to: h(18), note: '土日は固定で入りたいです', status: 'pending', at: today };
    users.forEach(function (u) { delete u._type; });

    // ヘルプ依頼の例: 3号店が、受付中の期間の最初の土曜 18:00〜22:00 に1名を1号店・2号店へ依頼（スタッフにも募集）
    var hp = openPeriod(state, 's3');
    var sat = hp.start;
    while (E.weekday(sat) !== 6) sat = E.addDays(sat, 1);
    state.helpRequests.push({ id: 'help0', fromLoc: 's3', toLocs: ['s1', 's2'], date: sat, from: h(18), to: h(22), count: 1, note: '夕方のピークに1名お願いします', staffCall: true, status: 'open', createdBy: '3号店 店長', at: new Date().toISOString(), helpers: [], volunteers: [] });

    // 確定シフト: 受付中の期間より前の日（今月分）だけ、仮配置案で埋めて公開済みにする
    E.monthDates(cur).forEach(function (d) {
      state.locations.forEach(function (loc) {
        if (d >= openPeriod(state, loc.id).start) return;
        // 固定シフトを先に入れてから、残りを仮配置案で埋める
        E.expandFixed(state.fixedPatterns.filter(function (p) { return p.locationId === loc.id; }), [d], state.availability, state.assignments).add.forEach(function (a) {
          a.id = 'as' + state.nextId++;
          a.status = 'published';
          state.assignments.push(a);
        });
        var ctx = { users: usersForLocation(state, loc.id), availability: state.availability, assignments: state.assignments };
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

  function read() {
    try {
      var raw = window.localStorage.getItem(KEY);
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
    helpBlocked: helpBlocked,
    shiftMonth: shiftMonth,
    todayTokyo: todayTokyo,
    clone: clone
  };
  window.SchedStore = Store;
})();
