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
  var KEY = 'sonaria-scheduler:v2';
  var VERSION = 2;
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

  // 管理者が配布する固定スタンプ（すき家初期プリセット）。「全時間帯」は店舗の募集範囲から作る
  var STAMPS = [
    { id: 'morning', name: { ja: '朝帯', en: 'Morning' }, short: { ja: '朝', en: 'M' }, from: h(9), to: h(14), enabled: true },
    { id: 'daytime', name: { ja: '昼帯', en: 'Daytime' }, short: { ja: '昼', en: 'D' }, from: h(14), to: h(18), enabled: true },
    { id: 'evening', name: { ja: '夜帯', en: 'Evening' }, short: { ja: '夜', en: 'E' }, from: h(18), to: h(22), enabled: true },
    { id: 'overnight', name: { ja: '深夜帯', en: 'Overnight' }, short: { ja: '深', en: 'N' }, from: h(22), to: h(33), enabled: true }
  ];

  var LOCATIONS = [
    // window: 希望の募集範囲（「全時間帯」スタンプの時間）。開始日を基準に持つ
    { id: 's1', name: { ja: '1号店（24時間）', en: 'Store 1 (24h)' }, tz: 'Asia/Tokyo', window: { from: h(9), to: h(33) } },
    { id: 's2', name: { ja: '2号店（24時間）', en: 'Store 2 (24h)' }, tz: 'Asia/Tokyo', window: { from: h(9), to: h(33) } },
    { id: 's3', name: { ja: '3号店（9時〜22時）', en: 'Store 3 (9:00-22:00)' }, tz: 'Asia/Tokyo', window: { from: h(9), to: h(22) } }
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

  // 本人用スタンプの初期値（仕様の例）。テスターが自由に書き換えられる
  var PERSONAL_DEFAULTS = [
    { name: '授業後', from: h(17), to: h(22), pref: false },
    { name: '土日', from: h(9), to: h(18), pref: false },
    { name: '短時間', from: h(10), to: h(14), pref: false }
  ];

  function buildUsers() {
    var users = [];
    for (var i = 1; i <= 100; i++) {
      var home = i <= 40 ? 's1' : i <= 70 ? 's2' : 's3';
      var support = [];
      if (i % 5 === 0) support.push(home === 's1' ? 's2' : home === 's2' ? 's3' : 's1');
      users.push({
        id: 't' + ('00' + i).slice(-3),
        order: i,
        name: 'テスター' + i,
        email: 'tester' + i + '@example.com',
        role: 'employee',
        homeLocationId: home,
        supportLocationIds: support,
        position: i % 2 ? 'hall' : 'kitchen',
        lang: 'ja'
      });
    }
    return users;
  }
  var ADMINS = [
    { id: 'a_corp', order: 0, name: '企業管理者', role: 'corp', locationIds: ['s1', 's2', 's3'] },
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

  function seedAvailability(state, users, ym, rand, skipUsers) {
    var dates = E.monthDates(ym);
    users.forEach(function (u) {
      if (skipUsers[u.id]) return;
      var choices = TYPES[u._type];
      var ids = choices[Math.floor(rand() * choices.length)];
      dates.forEach(function (d) {
        var r = rand();
        var rec = null;
        if (r < 0.14) rec = { status: 'unavailable', ranges: [] };
        else if (r < 0.66) {
          var ranges = E.applyStamp([], stampRanges(state, ids, u.homeLocationId), rand() < 0.22);
          rec = { status: 'available', ranges: ranges };
        }
        // それ以外は未回答
        if (rec) state.availability[u.id + '|' + d] = rec;
      });
      state.submissions[u.id + '|' + ym] = {
        submittedAt: ym === state.currentMonth ? E.addDays(ym + '-01', -12) : E.addDays(state.today, -1),
        targetDays: 12 + Math.floor(rand() * 10),
        targetHours: 15 + Math.floor(rand() * 20)
      };
    });
  }

  function locationById(state, id) { return state.locations.filter(function (l) { return l.id === id; })[0]; }
  function enabledStamps(state) { return state.settings.stamps.filter(function (s) { return s.enabled; }); }
  function requirementsFor(state, locationId, date) {
    return E.buildRequirements(state.templates[locationId], enabledStamps(state), date);
  }
  function usersForLocation(state, locationId) {
    return state.users.filter(function (u) {
      return u.role === 'employee' && (u.homeLocationId === locationId || u.supportLocationIds.indexOf(locationId) >= 0);
    });
  }

  function seed() {
    var today = todayTokyo();
    var cur = today.slice(0, 7);
    var next = shiftMonth(cur, 1);
    var rand = rng(20261207);
    var users = buildUsers();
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
      periods: {},
      templates: { hq: clone(HQ_TEMPLATE) },
      personalStamps: {},
      assignments: [],
      requests: [],
      audit: [],
      nextId: 1,
      settings: { step: 30, stamps: clone(STAMPS), stampsVersion: 1 }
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
    users.forEach(function (u) { state.personalStamps[u.id] = clone(PERSONAL_DEFAULTS); });

    state.periods[cur] = { deadline: E.addDays(cur + '-01', -10) };
    // 来月分の締切は今月20日。ただし試しやすいよう、今日から7日未満なら7日後にする
    var dl = cur + '-20';
    if (dl < E.addDays(today, 7)) dl = E.addDays(today, 7);
    state.periods[next] = { deadline: dl };

    // 今月: 全員提出済み → 仮配置案で埋めて公開済み
    seedAvailability(state, users, cur, rand, {});
    // 来月: 15名を未提出にする
    var skip = {};
    while (Object.keys(skip).length < 15) skip[users[Math.floor(rand() * users.length)].id] = true;
    seedAvailability(state, users, next, rand, skip);
    users.forEach(function (u) { delete u._type; });

    E.monthDates(cur).forEach(function (d) {
      LOCATIONS.forEach(function (loc) {
        var ctx = { users: usersForLocation(state, loc.id), availability: state.availability, assignments: state.assignments };
        E.autoFill(ctx, loc.id, d, requirementsFor(state, loc.id, d)).forEach(function (a) {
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
    load: function () {
      var s = read();
      if (!s || s.version !== VERSION) { s = seed(); write(s); }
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
    usersForLocation: usersForLocation,
    enabledStamps: enabledStamps,
    stampRanges: stampRanges,
    locationById: locationById,
    shiftMonth: shiftMonth,
    todayTokyo: todayTokyo,
    clone: clone
  };
  window.SchedStore = Store;
})();
