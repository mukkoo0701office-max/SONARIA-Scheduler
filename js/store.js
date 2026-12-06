/*
 * データの保存（試作版はブラウザの localStorage）とテストデータの作成
 * 仮: 本番では Supabase（Postgres）に置き換える。画面からはこのファイルの関数だけを使う
 *
 * テスター: 「テスター1」〜「テスター100」（従業員）。管理者アカウントは別に用意する
 */
(function () {
  'use strict';
  var E = window.SchedEngine;
  var KEY = 'sonaria-scheduler:v1';
  var memory = null; // localStorage が使えないときの退避先

  function todayTokyo() {
    // 店舗のタイムゾーン（試作版は Asia/Tokyo 固定）で今日を決める
    var parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    return parts.slice(0, 10);
  }
  function shiftMonth(ym, n) {
    var y = Number(ym.slice(0, 4));
    var m = Number(ym.slice(5, 7)) - 1 + n;
    y += Math.floor(m / 12);
    m = ((m % 12) + 12) % 12;
    return y + '-' + (m < 9 ? '0' : '') + (m + 1);
  }

  // 再現できる乱数（同じテストデータになるように）
  function rng(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var LOCATIONS = [
    { id: 's1', name: { ja: '1号店（24時間）', en: 'Store 1 (24h)' }, tz: 'Asia/Tokyo' },
    { id: 's2', name: { ja: '2号店', en: 'Store 2' }, tz: 'Asia/Tokyo' },
    { id: 's3', name: { ja: '3号店', en: 'Store 3' }, tz: 'Asia/Tokyo' }
  ];
  function h(x) { return Math.round(x * 60); }
  var REQUIREMENTS = {
    s1: {
      weekday: [[0, 5, 1], [5, 10, 2], [10, 14, 4], [14, 17, 2], [17, 22, 4], [22, 24, 2]],
      weekend: [[0, 5, 2], [5, 10, 2], [10, 14, 5], [14, 17, 3], [17, 22, 5], [22, 24, 2]]
    },
    s2: {
      weekday: [[7, 11, 2], [11, 14, 4], [14, 17, 2], [17, 22, 4], [22, 24, 2]],
      weekend: [[7, 11, 2], [11, 14, 5], [14, 17, 3], [17, 22, 5], [22, 24, 2]]
    },
    s3: {
      weekday: [[10, 12, 2], [12, 14, 3], [14, 18, 2], [18, 22, 3], [22, 23, 1]],
      weekend: [[10, 12, 2], [12, 14, 4], [14, 18, 3], [18, 22, 4], [22, 23, 1]]
    }
  };
  function toRanges(list) { return list.map(function (r) { return { from: h(r[0]), to: h(r[1]), count: r[2] }; }); }

  // 働き方のタイプ（テストデータ用）。時間は [開始, 終了]（24 を超えると翌日）
  var TYPES = {
    early: [[5, 12], [6, 13], [7, 14]],
    day: [[9, 17], [10, 18], [10, 15], [11, 17]],
    evening: [[17, 22], [17, 23], [18, 24]],
    night: [[22, 29], [21, 29], [22, 30]],
    flex: [[0, 24]]
  };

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
    // 24時間店の所属には夜勤の人を多めに
    var r = rand();
    if (user.homeLocationId === 's1') return r < 0.22 ? 'night' : r < 0.36 ? 'early' : r < 0.62 ? 'day' : r < 0.88 ? 'evening' : 'flex';
    return r < 0.2 ? 'early' : r < 0.55 ? 'day' : r < 0.9 ? 'evening' : 'flex';
  }

  function seedAvailability(state, users, ym, rand, skipUsers) {
    var dates = E.monthDates(ym);
    users.forEach(function (u) {
      if (skipUsers[u.id]) return;
      var type = u._type;
      var choices = TYPES[type];
      if (type === 'night' && u.homeLocationId !== 's1') choices = TYPES.evening;
      var base = choices[Math.floor(rand() * choices.length)];
      dates.forEach(function (d) {
        var r = rand();
        var rec = null;
        if (r < 0.14) rec = { status: 'unavailable', ranges: [] };
        else if (r < 0.66) {
          var range = { from: h(base[0]), to: h(base[1]) };
          if (type === 'flex') range = null;
          rec = { status: rand() < 0.22 ? 'preferred' : 'available', ranges: range ? [range] : [] };
        }
        // それ以外は未回答
        if (rec) state.availability[u.id + '|' + d] = rec;
      });
      state.submissions[u.id + '|' + ym] = { submittedAt: ym === state.currentMonth ? E.addDays(ym + '-01', -12) : E.addDays(state.today, -1), targetDays: 12 + Math.floor(rand() * 10), targetHours: 15 + Math.floor(rand() * 20) };
    });
  }

  function requirementsFor(state, locationId, date) {
    var tpl = state.requirements[locationId];
    if (!tpl) return [];
    var wd = E.weekday(date);
    return (wd === 0 || wd === 6) ? tpl.weekend : tpl.weekday;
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
    var rand = rng(20261206);
    var users = buildUsers();
    users.forEach(function (u) { u._type = typeOf(u, rand); });
    var state = {
      version: 1,
      rev: 1,
      today: today,
      currentMonth: cur,
      locations: LOCATIONS,
      users: users.concat(ADMINS),
      availability: {},
      submissions: {},
      periods: {},
      requirements: {},
      assignments: [],
      requests: [],
      audit: [],
      nextId: 1,
      settings: { step: 30 }
    };
    Object.keys(REQUIREMENTS).forEach(function (k) {
      state.requirements[k] = { weekday: toRanges(REQUIREMENTS[k].weekday), weekend: toRanges(REQUIREMENTS[k].weekend) };
    });
    state.periods[cur] = { deadline: E.addDays(cur + '-01', -10) };
    // 来月分の締切は今月20日。ただし試しやすいよう、今日から7日未満なら7日後にする
    var dl = cur + '-20';
    if (dl < E.addDays(today, 7)) dl = E.addDays(today, 7);
    state.periods[next] = { deadline: dl };

    // 今月: 全員提出済み → 仮配置案で埋めて公開済み（従業員の画面に確定勤務が出るように）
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
      if (!s || s.version !== 1) { s = seed(); write(s); }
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
    shiftMonth: shiftMonth,
    todayTokyo: todayTokyo
  };
  window.SchedStore = Store;
})();
