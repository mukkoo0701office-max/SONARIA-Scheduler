/*
 * SONARIA Scheduler — 判定エンジン（画面に依存しない純粋なロジック）
 *
 * 時刻は「その日の 0:00 からの分」で持つ。日跨ぎは 1440 を超える値で表す
 *   例: 22:00〜翌05:00 → from=1320, to=1740
 * 日付は "YYYY-MM-DD"。タイムゾーンは店舗の設定（初期は Asia/Tokyo）で解釈する前提。
 * TODO: 夏時間のある地域は、日付＋分ではなく UTC の絶対時刻に変換して判定する。
 *
 * ブラウザでは window.SchedEngine、Node では require() で読み込める。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SchedEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DAY = 1440;
  // 不足判定は常に最小単位（15分）で行う（仕様 5: 最小単位の時刻で 必要数−配置数 を判定）
  var JUDGE_STEP = 15;

  function addDays(date, n) {
    var d = new Date(date + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function dayNumber(date) {
    return Math.round(Date.parse(date + 'T00:00:00Z') / 86400000);
  }
  function weekday(date) {
    return new Date(date + 'T00:00:00Z').getUTCDay();
  }
  function monthDates(ym) {
    var out = [];
    var d = ym + '-01';
    while (d.slice(0, 7) === ym) { out.push(d); d = addDays(d, 1); }
    return out;
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  // 24:00 以降は「翌」を付けるかどうかを呼び出し側が決められるよう、分解して返す
  function splitTime(min) {
    var next = min >= DAY;
    var m = next ? min - DAY : min;
    return { next: next, text: pad(Math.floor(m / 60)) + ':' + pad(m % 60) };
  }
  function overlaps(a, b) { return a.from < b.to && b.from < a.to; }
  function absRange(item) {
    var base = dayNumber(item.date) * DAY;
    return { from: base + item.from, to: base + item.to };
  }

  // 勤務（または希望）を、日付 date の時間軸（0〜1440）に写す。前日の日跨ぎ分も拾う
  function onDayAxis(item, date) {
    if (item.date === date) return { from: item.from, to: Math.min(item.to, DAY) };
    if (item.to > DAY && item.date === addDays(date, -1)) return { from: Math.max(0, item.from - DAY), to: item.to - DAY };
    return null;
  }

  // 15分ごとの 必要数・配置数 を計算する
  function coverage(requirements, assignments, date) {
    var slots = [];
    for (var t = 0; t < DAY; t += JUDGE_STEP) slots.push({ from: t, to: t + JUDGE_STEP, need: 0, have: 0 });
    (requirements || []).forEach(function (r) {
      slots.forEach(function (s) { if (r.from <= s.from && r.to >= s.to) s.need += r.count; });
    });
    (assignments || []).forEach(function (a) {
      var ax = onDayAxis(a, date);
      if (!ax) return;
      // 枠の一部だけ入っている勤務は、その枠の配置に数えない（15分単位で入力する前提）
      slots.forEach(function (s) { if (ax.from <= s.from && ax.to >= s.to) s.have += 1; });
    });
    return slots;
  }

  // 隣り合う、差が同じ枠をまとめる。sign=+1 で不足、-1 で過剰
  function mergeDiff(slots, sign) {
    var out = [];
    slots.forEach(function (s) {
      var diff = sign > 0 ? s.need - s.have : s.have - s.need;
      if (diff <= 0) return;
      var last = out[out.length - 1];
      if (last && last.to === s.from && last.count === diff) last.to = s.to;
      else out.push({ from: s.from, to: s.to, count: diff });
    });
    return out;
  }
  function shortages(requirements, assignments, date) {
    return mergeDiff(coverage(requirements, assignments, date), +1);
  }
  function overages(requirements, assignments, date) {
    // 必要数 0 の時間帯にいる人も「過剰」に含める
    return mergeDiff(coverage(requirements, assignments, date), -1);
  }

  // 同じ人の、時間が重なる勤務（店舗を問わない）。ハード制約
  function conflictsFor(assignments, cand) {
    var r = absRange(cand);
    return (assignments || []).filter(function (a) {
      return a.userId === cand.userId && a.id !== cand.id && overlaps(absRange(a), r);
    });
  }

  /*
   * 希望の状態を判定する
   * availability: { "userId|date": { status, ranges:[{from,to}], reason } }
   * status: available（勤務可能）/ preferred（優先希望）/ unavailable（勤務不可）
   * 記録が無い日は unanswered（未回答）。未回答を勤務可能として扱わない（仕様 4）
   * 返り値: preferred / available / outside（希望時間の外）/ unanswered / unavailable
   */
  function availabilityFor(availability, userId, date, from, to) {
    var spans = [];
    var unavailable = false;
    var answered = false;
    function collect(rec, shift) {
      if (!rec) return;
      var ranges = rec.ranges && rec.ranges.length ? rec.ranges : [{ from: 0, to: DAY }];
      ranges.forEach(function (r) {
        var s = { from: r.from - shift, to: r.to - shift };
        if (s.to <= 0) return;
        if (rec.status === 'unavailable') {
          if (overlaps(s, { from: from, to: to })) unavailable = true;
        } else spans.push({ from: s.from, to: s.to, status: rec.status });
      });
    }
    var own = availability[userId + '|' + date];
    if (own) answered = true;
    collect(own, 0);
    // 前日の日跨ぎの希望（例: 前日 22:00〜翌05:00）
    var prev = availability[userId + '|' + addDays(date, -1)];
    if (prev && prev.status !== 'unavailable') collect(prev, DAY);
    // 翌日にはみ出す勤務は、翌日の勤務不可とも照合する
    if (to > DAY) {
      var next = availability[userId + '|' + addDays(date, 1)];
      // 翌日の勤務可能の時間帯も、翌日の 00:00 以降を覆う希望としてつなげる
      if (next) collect(next, -DAY);
    }
    if (unavailable) return 'unavailable';
    // 連続する希望をつないでから、勤務時間を覆っているかを見る
    spans.sort(function (a, b) { return a.from - b.from; });
    var cursor = from;
    var preferred = true;
    for (var i = 0; i < spans.length && cursor < to; i++) {
      var s = spans[i];
      if (s.from > cursor) break;
      if (s.to > cursor) {
        if (s.status !== 'preferred') preferred = false;
        cursor = s.to;
      }
    }
    if (cursor >= to) return preferred ? 'preferred' : 'available';
    if (!answered && !spans.length) return 'unanswered';
    return 'outside';
  }

  // 期間内の配置時間（分）
  function minutesFor(assignments, userId, dates) {
    var set = {};
    dates.forEach(function (d) { set[d] = true; });
    return (assignments || []).reduce(function (sum, a) {
      return a.userId === userId && set[a.date] ? sum + (a.to - a.from) : sum;
    }, 0);
  }
  function weekDates(date) {
    // 月曜はじまりの週
    var start = addDays(date, -((weekday(date) + 6) % 7));
    var out = [];
    for (var i = 0; i < 7; i++) out.push(addDays(start, i));
    return out;
  }

  var RANK = { preferred: 0, available: 1, outside: 2, unanswered: 3, unavailable: 9 };

  /*
   * 空き枠に入れられる候補を並べる
   * ctx: { users, availability, assignments }
   * users はその店舗に出勤できる人（所属＋応援可）に絞って渡す。user.home で所属店舗かどうかを示す
   * 返り値: { ok: [...], excluded: [...] }
   */
  function candidates(ctx, locationId, date, from, to) {
    var week = weekDates(date);
    var ok = [];
    var excluded = [];
    ctx.users.forEach(function (u) {
      var probe = { id: '__probe', userId: u.id, date: date, from: from, to: to };
      var conflict = conflictsFor(ctx.assignments, probe);
      var status = availabilityFor(ctx.availability, u.id, date, from, to);
      var row = {
        user: u,
        status: status,
        home: u.homeLocationId === locationId,
        weekMinutes: minutesFor(ctx.assignments, u.id, week),
        conflict: conflict
      };
      if (conflict.length) { row.reason = 'conflict'; excluded.push(row); }
      else if (status === 'unavailable') { row.reason = 'unavailable'; excluded.push(row); }
      else ok.push(row);
    });
    ok.sort(function (a, b) {
      return (RANK[a.status] - RANK[b.status]) || ((a.home ? 0 : 1) - (b.home ? 0 : 1)) || (a.weekMinutes - b.weekMinutes) || (a.user.order - b.user.order);
    });
    return { ok: ok, excluded: excluded };
  }

  // 希望の時間帯のうち、区間 gap と重なる部分（前日の日跨ぎ分を含む）
  function availableSpans(availability, userId, date) {
    var out = [];
    var own = availability[userId + '|' + date];
    if (own && own.status !== 'unavailable') {
      (own.ranges && own.ranges.length ? own.ranges : [{ from: 0, to: DAY }]).forEach(function (r) {
        out.push({ from: r.from, to: Math.min(r.to, DAY), status: own.status });
      });
    }
    var prev = availability[userId + '|' + addDays(date, -1)];
    if (prev && prev.status !== 'unavailable' && prev.ranges) {
      prev.ranges.forEach(function (r) {
        if (r.to > DAY) out.push({ from: Math.max(0, r.from - DAY), to: r.to - DAY, status: prev.status });
      });
    }
    return out;
  }

  /*
   * 仮配置案（貪欲法）。確定ではなく、管理者が確認して直すための下書き
   * - 勤務可能・優先希望の人だけを使う（未回答・時間外の人は入れない）
   * - 同一人物の重複配置はしない
   * - 1回の勤務は minLen 分以上
   * - 週の配置が weekCap 分を超える人は使わない（ソフト上限）
   * - 1日（その日に始まる勤務の合計、全店舗）は dayCap 分まで
   * 仮: 法定の上限・休憩・勤務間隔はフェーズ3で法令テンプレートから判定する
   * 返り値: 追加する勤務の配列（id は呼び出し側で振る）
   */
  function autoFill(ctx, locationId, date, requirements, opts) {
    opts = opts || {};
    var minLen = opts.minLen || 120;
    var weekCap = opts.weekCap || 40 * 60;
    var dayCap = opts.dayCap || 8 * 60;
    var all = (ctx.assignments || []).slice();
    var added = [];
    var week = weekDates(date);
    for (var guard = 0; guard < 200; guard++) {
      var dayAssign = all.filter(function (a) { return a.locationId === locationId; });
      var gaps = shortages(requirements, dayAssign, date);
      if (!gaps.length) break;
      var best = null;
      for (var g = 0; g < gaps.length && !best; g++) {
        var gap = gaps[g];
        ctx.users.forEach(function (u) {
          if (minutesFor(all, u.id, week) >= weekCap) return;
          var dayLeft = dayCap - minutesFor(all, u.id, [date]);
          if (dayLeft <= 0) return;
          availableSpans(ctx.availability, u.id, date).forEach(function (s) {
            var from = Math.max(s.from, gap.from);
            var to = Math.min(s.to, gap.to, from + dayLeft);
            if (to - from < Math.min(minLen, gap.to - gap.from)) return;
            if (availabilityFor(ctx.availability, u.id, date, from, to) === 'unavailable') return;
            var probe = { id: '__probe', userId: u.id, date: date, from: from, to: to };
            if (conflictsFor(all, probe).length) return;
            var score = (to - from) * 10 + (s.status === 'preferred' ? 300 : 0) + (u.homeLocationId === locationId ? 200 : 0) - minutesFor(all, u.id, week) / 6;
            if (!best || score > best.score) best = { score: score, userId: u.id, from: from, to: to };
          });
        });
      }
      if (!best) break;
      var a = { userId: best.userId, locationId: locationId, date: date, from: best.from, to: best.to, status: 'draft' };
      added.push(a);
      all.push(a);
    }
    return added;
  }

  return {
    DAY: DAY,
    JUDGE_STEP: JUDGE_STEP,
    addDays: addDays,
    weekday: weekday,
    monthDates: monthDates,
    weekDates: weekDates,
    splitTime: splitTime,
    overlaps: overlaps,
    onDayAxis: onDayAxis,
    coverage: coverage,
    shortages: shortages,
    overages: overages,
    conflictsFor: conflictsFor,
    availabilityFor: availabilityFor,
    minutesFor: minutesFor,
    candidates: candidates,
    autoFill: autoFill
  };
});
