/*
 * SONARIA Scheduler — 判定エンジン（画面に依存しない純粋なロジック）
 *
 * 時刻は「その日の 0:00 からの分」で持つ。日跨ぎは 1440 を超える値で表す
 *   例: 深夜帯 22:00〜翌09:00 → from=1320, to=1980（開始日を基準に持つ）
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

  // ---------- 日付 ----------
  function addDays(date, n) {
    var d = new Date(date + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function dayNumber(date) { return Math.round(Date.parse(date + 'T00:00:00Z') / 86400000); }
  function weekday(date) { return new Date(date + 'T00:00:00Z').getUTCDay(); }
  function monthDates(ym) {
    var out = [];
    var d = ym + '-01';
    while (d.slice(0, 7) === ym) { out.push(d); d = addDays(d, 1); }
    return out;
  }
  function weekDates(date) {
    // 月曜はじまりの週
    var start = addDays(date, -((weekday(date) + 6) % 7));
    var out = [];
    for (var i = 0; i < 7; i++) out.push(addDays(start, i));
    return out;
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  // 24:00 以降は「翌」を付けるかどうかを呼び出し側が決められるよう、分解して返す
  function splitTime(min) {
    var next = min >= DAY;
    var m = next ? min - DAY : min;
    return { next: next, text: pad(Math.floor(m / 60)) + ':' + pad(m % 60) };
  }

  // ---------- 時間帯の計算 ----------
  function overlaps(a, b) { return a.from < b.to && b.from < a.to; }
  function absRange(item) {
    var base = dayNumber(item.date) * DAY;
    return { from: base + item.from, to: base + item.to };
  }
  function copyRange(r) { var c = { from: r.from, to: r.to }; if (r.pref) c.pref = true; return c; }

  // 並べ替えて、重なる・接する区間をまとめる（希望度 pref が同じものだけ）
  function normalize(ranges) {
    var list = (ranges || []).filter(function (r) { return r.to > r.from; }).map(copyRange)
      .sort(function (a, b) { return a.from - b.from || a.to - b.to; });
    var out = [];
    list.forEach(function (r) {
      var last = out[out.length - 1];
      if (last && !!last.pref === !!r.pref && r.from <= last.to) last.to = Math.max(last.to, r.to);
      else out.push(r);
    });
    return out;
  }
  // ranges から cut の部分を取り除く
  function subtract(ranges, cut) {
    var out = [];
    (ranges || []).forEach(function (r) {
      var pieces = [copyRange(r)];
      (cut || []).forEach(function (c) {
        var next = [];
        pieces.forEach(function (p) {
          if (!overlaps(p, c)) { next.push(p); return; }
          if (p.from < c.from) { var a = copyRange(p); a.to = c.from; next.push(a); }
          if (p.to > c.to) { var b = copyRange(p); b.from = c.to; next.push(b); }
        });
        pieces = next;
      });
      out = out.concat(pieces);
    });
    return normalize(out);
  }
  // target のすべてが ranges に覆われているか（希望度は問わない）
  function covers(ranges, target) {
    var flat = normalize((ranges || []).map(function (r) { return { from: r.from, to: r.to }; }));
    return (target || []).every(function (t) {
      return flat.some(function (r) { return r.from <= t.from && r.to >= t.to; });
    });
  }
  /*
   * スタンプを押す
   * - 押したスタンプの時間がすでに同じ希望度で全部入っていれば → その時間を消す（もう一度押すと取消）
   * - それ以外 → その時間を、押した希望度で上書きして足す
   */
  function applyStamp(ranges, stamp, pref) {
    var current = normalize(ranges);
    var same = current.filter(function (r) { return !!r.pref === !!pref; });
    if (covers(same, stamp)) return subtract(current, stamp);
    var added = stamp.map(function (s) { var r = { from: s.from, to: s.to }; if (pref) r.pref = true; return r; });
    return normalize(subtract(current, stamp).concat(added));
  }

  // 勤務（または希望）を、日付 date の時間軸（0〜1440）に写す。前日の日跨ぎ分も拾う
  function onDayAxis(item, date) {
    if (item.date === date) return { from: item.from, to: Math.min(item.to, DAY) };
    if (item.to > DAY && item.date === addDays(date, -1)) return { from: Math.max(0, item.from - DAY), to: item.to - DAY };
    return null;
  }

  // ---------- 必要人数 ----------
  /*
   * 雛形から、日付 date の必要人数（0〜1440 の区間）を組み立てる
   * tpl.days[曜日0-6] = { bands: { 帯ID: 人数 }, extra: [{from,to,count}] }
   * 深夜帯のように 1440 を超える帯は、開始日の 22:00〜24:00 と、翌日の 0:00〜09:00 に分けて数える
   * （翌日の 0:00〜09:00 の人数は、前日の曜日の設定を使う）
   */
  function buildRequirements(tpl, bands, date) {
    if (!tpl || !tpl.days) return [];
    var out = [];
    function add(day, shift) {
      var cfg = tpl.days[weekday(day)];
      if (!cfg) return;
      var list = [];
      (bands || []).forEach(function (b) {
        var c = cfg.bands && cfg.bands[b.id];
        if (c > 0) list.push({ from: b.from, to: b.to, count: c });
      });
      (cfg.extra || []).forEach(function (x) { if (x.count > 0) list.push(x); });
      list.forEach(function (r) {
        var from = r.from - shift;
        var to = Math.min(r.to - shift, DAY);
        from = Math.max(0, from);
        if (to > from) out.push({ from: from, to: to, count: r.count });
      });
    }
    add(date, 0);
    add(addDays(date, -1), DAY);
    return out;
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
      // 仮: 休憩中の人数減はまだ数えない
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
  /*
   * 充足: その日の必要な人×時間のうち、配置で埋まっている分（15分単位。必要数を超える配置は数えない）
   * 返り値: { need, have }（単位は15分の枠×人）
   */
  function fill(requirements, assignments, date) {
    var need = 0;
    var have = 0;
    coverage(requirements, assignments, date).forEach(function (s) { need += s.need; have += Math.min(s.have, s.need); });
    return { need: need, have: have };
  }
  function shortages(requirements, assignments, date) { return mergeDiff(coverage(requirements, assignments, date), +1); }
  function overages(requirements, assignments, date) { return mergeDiff(coverage(requirements, assignments, date), -1); }

  /*
   * 帯（朝帯など）の中で、いちばん足りない人数
   * cov: 開始日の coverage、covNext: 翌日の coverage（日跨ぎの帯のときだけ使う）
   */
  function bandShortage(cov, covNext, band) {
    var worst = 0;
    var need = 0;
    function scan(slots, shift) {
      if (!slots) return;
      slots.forEach(function (s) {
        var a = s.from + shift;
        if (a >= band.from && a + JUDGE_STEP <= band.to) {
          worst = Math.max(worst, s.need - s.have);
          need = Math.max(need, s.need);
        }
      });
    }
    scan(cov, 0);
    if (band.to > DAY) scan(covNext, DAY);
    return { short: worst, need: need };
  }

  // ---------- 重複・希望 ----------
  // 同じ人の、時間が重なる勤務（店舗を問わない）。ハード制約
  function conflictsFor(assignments, cand) {
    var r = absRange(cand);
    return (assignments || []).filter(function (a) {
      return a.userId === cand.userId && a.id !== cand.id && overlaps(absRange(a), r);
    });
  }

  /*
   * 希望の状態を判定する
   * availability: { "userId|date": { status, ranges:[{from,to,pref?}], reason } }
   * status: available（勤務可能）/ unavailable（勤務不可）。ranges の pref:true は希望度・高
   * 古いデータの status: preferred（日全体が希望度・高）も読める
   * 記録が無い日は unanswered（未回答）。未回答を勤務可能として扱わない（仕様 4）
   * 返り値: preferred / available / outside（希望時間の外）/ unanswered / unavailable
   */
  // ---------- 勤務不可曜日 ----------
  /*
   * その日が本人の設定で勤務不可か
   * 優先順位: 1. 個別日付の例外（dayExceptions[date] = 'ok' / 'ng'） 2. 毎週の勤務不可曜日（ngDays） 3. 通常の希望
   */
  function isNgDay(profile, date) {
    if (!profile) return false;
    var ex = profile.dayExceptions && profile.dayExceptions[date];
    if (ex === 'ok') return false;
    if (ex === 'ng') return true;
    return (profile.ngDays || []).indexOf(weekday(date)) >= 0;
  }
  var NG_REC = { status: 'unavailable', ranges: [], ng: true };
  // 希望の記録。ngFn(userId, date) が真なら、希望の中身に関わらず勤務不可として扱う（希望のデータは消さない）
  function recOf(availability, userId, date, ngFn) {
    if (ngFn && ngFn(userId, date)) return NG_REC;
    return availability[userId + '|' + date];
  }

  function availabilityFor(availability, userId, date, from, to, ngFn) {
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
        } else spans.push({ from: s.from, to: s.to, pref: rec.status === 'preferred' || !!r.pref });
      });
    }
    var own = recOf(availability, userId, date, ngFn);
    if (own) answered = true;
    collect(own, 0);
    // 前日の日跨ぎの希望（例: 前日 22:00〜翌09:00）
    var prev = recOf(availability, userId, addDays(date, -1), ngFn);
    if (prev && prev.status !== 'unavailable') collect(prev, DAY);
    // 翌日にはみ出す勤務は、翌日の勤務不可とも照合し、翌日の希望ともつなげる
    if (to > DAY) collect(recOf(availability, userId, addDays(date, 1), ngFn), -DAY);
    if (unavailable) return 'unavailable';
    spans.sort(function (a, b) { return a.from - b.from; });
    var cursor = from;
    var preferred = true;
    for (var i = 0; i < spans.length && cursor < to; i++) {
      var s = spans[i];
      if (s.from > cursor) break;
      if (s.to > cursor) {
        if (!s.pref) preferred = false;
        cursor = s.to;
      }
    }
    if (cursor >= to) return preferred ? 'preferred' : 'available';
    if (!answered && !spans.length) return 'unanswered';
    return 'outside';
  }

  // ---------- 休憩 ----------
  /*
   * 休憩の目安（日本の原則: 労働6時間超で45分以上、8時間超で60分以上）
   * 労働時間 = 勤務枠の長さ − 休憩 なので、
   *   枠 6:00 以下 → 0分、枠 6:00 超〜8:45 以下 → 45分、枠 8:45 超 → 60分
   *   （例: 枠 8:45 で休憩45分 → 労働 8:00 ちょうど＝8時間「超」ではないので45分で足りる）
   * 仮: 法令の例外・就業規則・最新の法改正は本番前に確認する（仕様 5「休憩表示」）
   */
  var BREAK_RULES = [{ over: 480, min: 60 }, { over: 360, min: 45 }];
  function legalBreakFor(labor) {
    for (var i = 0; i < BREAK_RULES.length; i++) if (labor > BREAK_RULES[i].over) return BREAK_RULES[i].min;
    return 0;
  }
  function requiredBreak(duration) {
    var candidates = [0].concat(BREAK_RULES.map(function (r) { return r.min; }).sort(function (a, b) { return a - b; }));
    for (var i = 0; i < candidates.length; i++) {
      if (legalBreakFor(duration - candidates[i]) <= candidates[i]) return candidates[i];
    }
    return candidates[candidates.length - 1];
  }
  function plannedBreakMinutes(a) {
    return (a.breaks || []).reduce(function (s, b) { return s + Math.max(0, b.to - b.from); }, 0);
  }
  /*
   * 勤務1件の休憩の確認
   * 返り値: { duration, required, planned, labor, ok, reason }
   *   reason: none（不要）/ ok / missing（予定休憩なし）/ short（予定休憩が足りない）/ outside（休憩が勤務時間の外）
   */
  function breakCheck(a) {
    var duration = a.to - a.from;
    var required = requiredBreak(duration);
    var planned = plannedBreakMinutes(a);
    var inside = (a.breaks || []).every(function (b) { return b.from > a.from && b.to < a.to; });
    var labor = duration - planned;
    var need = legalBreakFor(labor);
    var reason = 'ok';
    if (!inside) reason = 'outside';
    else if (required === 0 && planned === 0) reason = 'none';
    else if (planned === 0) reason = 'missing';
    else if (planned < need) reason = 'short';
    return { duration: duration, required: required, planned: planned, labor: labor, ok: reason === 'ok' || reason === 'none', reason: reason };
  }
  // 必要な休憩を、勤務のまん中あたりに置く（15分単位）
  function defaultBreaks(from, to) {
    var need = requiredBreak(to - from);
    if (!need) return [];
    var mid = Math.round(((from + to) / 2 - need / 2) / JUDGE_STEP) * JUDGE_STEP;
    return [{ from: mid, to: mid + need }];
  }

  // ---------- 候補・仮配置 ----------
  // 期間内の配置時間（分、勤務枠の長さ）
  function minutesFor(assignments, userId, dates) {
    var set = {};
    dates.forEach(function (d) { set[d] = true; });
    return (assignments || []).reduce(function (sum, a) {
      return a.userId === userId && set[a.date] ? sum + (a.to - a.from) : sum;
    }, 0);
  }

  var RANK = { preferred: 0, available: 1, outside: 2, unanswered: 3, unavailable: 9 };

  /*
   * 空き枠に入れられる候補を並べる
   * ctx: { users, availability, assignments }
   * users はその店舗に出勤できる人（所属＋応援可）に絞って渡す
   * 返り値: { ok: [...], excluded: [...] }
   */
  function candidates(ctx, locationId, date, from, to) {
    var week = weekDates(date);
    var ok = [];
    var excluded = [];
    ctx.users.forEach(function (u) {
      var probe = { id: '__probe', userId: u.id, date: date, from: from, to: to };
      var conflict = conflictsFor(ctx.assignments, probe);
      var status = availabilityFor(ctx.availability, u.id, date, from, to, ctx.ngFn);
      var row = { user: u, status: status, home: u.homeLocationId === locationId, weekMinutes: minutesFor(ctx.assignments, u.id, week), conflict: conflict };
      if (conflict.length) { row.reason = 'conflict'; excluded.push(row); }
      else if (status === 'unavailable') { row.reason = 'unavailable'; excluded.push(row); }
      else ok.push(row);
    });
    ok.sort(function (a, b) {
      return (RANK[a.status] - RANK[b.status]) || ((a.home ? 0 : 1) - (b.home ? 0 : 1)) || (a.weekMinutes - b.weekMinutes) || (a.user.order - b.user.order);
    });
    return { ok: ok, excluded: excluded };
  }

  // 希望の時間帯（開始日の軸。日跨ぎは 1440 を超えたまま）＋前日からはみ出した分
  function availableSpans(availability, userId, date, ngFn) {
    var out = [];
    var own = recOf(availability, userId, date, ngFn);
    if (own && own.status !== 'unavailable') {
      (own.ranges && own.ranges.length ? own.ranges : [{ from: 0, to: DAY }]).forEach(function (r) {
        out.push({ from: r.from, to: r.to, pref: own.status === 'preferred' || !!r.pref });
      });
    }
    var prev = recOf(availability, userId, addDays(date, -1), ngFn);
    if (prev && prev.status !== 'unavailable' && prev.ranges) {
      prev.ranges.forEach(function (r) {
        if (r.to > DAY) out.push({ from: Math.max(0, r.from - DAY), to: r.to - DAY, pref: prev.status === 'preferred' || !!r.pref });
      });
    }
    return out;
  }

  /*
   * 仮配置案（貪欲法）。確定ではなく、管理者が確認して直すための下書き
   * - 勤務可能・希望度高の人だけを使う（未回答・時間外の人は入れない）
   * - 同一人物の重複配置はしない
   * - 1回の勤務は minLen 分以上
   * - 週の勤務枠が weekCap 分を超える人は使わない（ソフト上限）。opts.capFor(user) で本人ごとの上限（希望時間）も渡せる
   * - 1日（その日に始まる勤務の合計、全店舗）は dayCap 分まで（初期 9時間＝労働8時間＋休憩1時間）
   * - 本人のほかの勤務と minRest 分（初期 9時間）以上あける。つながる場合は1つの勤務として延ばす（細切れにしない）
   * - 0:00 まで足りない時間帯は、希望が翌朝まで続く人なら翌日にまたいで入れる（深夜帯）
   * - 必要な休憩を勤務のまん中に置く
   * 仮: 勤務間隔・連勤・法定上限はフェーズ3で法令テンプレートから判定する
   * 返り値: 追加する勤務の配列（id は呼び出し側で振る）
   */
  function autoFill(ctx, locationId, date, requirements, opts) {
    opts = opts || {};
    var minLen = opts.minLen || 120;
    var weekCap = opts.weekCap || 40 * 60;
    var dayCap = opts.dayCap || 9 * 60;
    // 勤務と勤務の間に空ける時間（連続勤務・細切れ勤務を防ぐ）
    var minRest = opts.minRest || 9 * 60;
    var base = (ctx.assignments || []).slice();
    var added = [];
    var week = weekDates(date);
    function all() { return base.concat(added); }
    for (var guard = 0; guard < 300; guard++) {
      var current = all();
      var gaps = shortages(requirements, current.filter(function (a) { return a.locationId === locationId; }), date);
      if (!gaps.length) break;
      var best = null;
      for (var g = 0; g < gaps.length && !best; g++) {
        var gap = gaps[g];
        ctx.users.forEach(function (u) {
          // 週の上限: 本人の希望時間（あれば）か、全体の上限の小さい方
          var cap = opts.capFor ? Math.min(weekCap, opts.capFor(u) || weekCap) : weekCap;
          if (minutesFor(current, u.id, week) >= cap) return;
          var mine = current.filter(function (a) { return a.userId === u.id; });
          availableSpans(ctx.availability, u.id, date, ctx.ngFn).forEach(function (s) {
            var from = Math.max(s.from, gap.from);
            var end = gap.to === DAY && s.to > DAY ? s.to : Math.min(s.to, gap.to);
            if (end - from < Math.min(minLen, gap.to - gap.from)) return;
            var probe = absRange({ date: date, from: from, to: end });
            // 近くにある本人の勤務（休憩時間 minRest 未満の間隔）
            var near = mine.filter(function (a) {
              var r = absRange(a);
              return r.from < probe.to + minRest && probe.from < r.to + minRest;
            });
            var plan = null;
            if (!near.length) {
              var dayLeft = dayCap - minutesFor(current, u.id, [date]);
              var to = Math.min(end, from + dayLeft);
              if (to - from >= Math.min(minLen, gap.to - gap.from)) plan = { from: from, to: to };
            } else if (near.length === 1 && added.indexOf(near[0]) >= 0 && near[0].locationId === locationId) {
              // この案で入れたばかりの勤務とつながるなら、その勤務を延ばす（1日 dayCap まで）
              var a = near[0];
              var r = absRange(a);
              var room = dayCap - (a.to - a.from);
              if (room > 0 && r.to === probe.from) plan = { extend: a, from: a.from, to: a.to + Math.min(end - from, room) };
              else if (room > 0 && probe.to === r.from) plan = { extend: a, from: a.from - Math.min(end - from, room), to: a.to };
            }
            if (!plan) return;
            var test = { id: plan.extend ? plan.extend.id || '__self' : '__probe', userId: u.id, date: plan.extend ? plan.extend.date : date, from: plan.from, to: plan.to };
            if (availabilityFor(ctx.availability, u.id, test.date, test.from, test.to, ctx.ngFn) === 'unavailable') return;
            if (conflictsFor(current.filter(function (x) { return x !== plan.extend; }), test).length) return;
            var gain = plan.extend ? (plan.to - plan.from) - (plan.extend.to - plan.extend.from) : plan.to - plan.from;
            var score = Math.min(gain, gap.to - gap.from) * 10 + (s.pref ? 300 : 0) + (u.homeLocationId === locationId ? 200 : 0) + (plan.extend ? 150 : 0) - minutesFor(current, u.id, week) / 6 + (opts.bonus ? opts.bonus(u) : 0);
            if (!best || score > best.score) best = { score: score, userId: u.id, plan: plan };
          });
        });
      }
      if (!best) break;
      var p = best.plan;
      if (p.extend) { p.extend.from = p.from; p.extend.to = p.to; }
      else added.push({ userId: best.userId, locationId: locationId, date: date, from: p.from, to: p.to, status: 'draft' });
    }
    added.forEach(function (a) { a.breaks = defaultBreaks(a.from, a.to); });
    return added;
  }

  // ---------- 固定シフト ----------
  /*
   * 固定シフト（「毎週 月・水・金 9:00〜14:00」など）を、日付の並びに展開する
   * patterns: [{ userId, locationId, days:[曜日0-6], from, to }]
   * - 本人がその日を「勤務不可」にしていれば入れない（理由: unavailable）。ngFn で勤務不可曜日も見る
   * - 同じ人の勤務と重なれば入れない（理由: conflict）
   * - 希望が空欄の日は、固定なので入れる
   * 返り値: { add: [勤務], skipped: [{ userId, date, reason }] }
   */
  function expandFixed(patterns, dates, availability, assignments, ngFn) {
    var add = [];
    var skipped = [];
    var work = (assignments || []).slice();
    dates.forEach(function (d) {
      (patterns || []).forEach(function (p) {
        if (p.days.indexOf(weekday(d)) < 0 || p.to <= p.from) return;
        var a = { userId: p.userId, locationId: p.locationId, date: d, from: p.from, to: p.to, status: 'draft', fixed: true };
        // すでに同じ固定が入っていれば何もしない
        if (work.some(function (x) { return x.userId === a.userId && x.date === d && x.from === a.from && x.to === a.to && x.locationId === a.locationId; })) return;
        if (availabilityFor(availability, p.userId, d, p.from, p.to, ngFn) === 'unavailable') { skipped.push({ userId: p.userId, date: d, reason: 'unavailable' }); return; }
        if (conflictsFor(work, a).length) { skipped.push({ userId: p.userId, date: d, reason: 'conflict' }); return; }
        a.breaks = defaultBreaks(a.from, a.to);
        work.push(a);
        add.push(a);
      });
    });
    return { add: add, skipped: skipped };
  }

  // ---------- 特定日の例外（ワンオペなど） ----------
  /*
   * 特定日の時間帯だけ、必要人数を上書きする（雛形の人数より優先）
   * overrides: [{ date, from, to, count }]。count=1 がワンオペ、0 は休止
   * 1440 を超える例外（例: 23:00〜翌05:00）は翌日の 0:00〜05:00 にも効く
   */
  function applyOverrides(requirements, overrides, date) {
    var ov = [];
    (overrides || []).forEach(function (o) {
      var ax = onDayAxis(o, date);
      if (ax && ax.to > ax.from) ov.push({ from: ax.from, to: ax.to, count: o.count });
    });
    if (!ov.length) return requirements;
    var out = [];
    (requirements || []).forEach(function (r) {
      subtract([{ from: r.from, to: r.to }], ov).forEach(function (p) { out.push({ from: p.from, to: p.to, count: r.count }); });
    });
    return out.concat(ov.filter(function (o) { return o.count > 0; }));
  }

  // ---------- 募集期間（週・2週・月） ----------
  // 2週単位の区切りの基準日（月曜）。どの店舗でも同じ区切りになるように固定する
  var TWO_WEEK_ANCHOR = '2026-01-05';
  /*
   * 日付 date を含む期間
   * unit: 'week'（月曜はじまり7日）/ '2week'（基準日から14日ごと）/ 'month'
   * 返り値: { id, unit, start, end }
   */
  function periodOf(unit, date) {
    var start;
    var end;
    if (unit === 'month') {
      start = date.slice(0, 7) + '-01';
      var ds = monthDates(date.slice(0, 7));
      end = ds[ds.length - 1];
    } else if (unit === '2week') {
      var idx = Math.floor((dayNumber(date) - dayNumber(TWO_WEEK_ANCHOR)) / 14);
      start = addDays(TWO_WEEK_ANCHOR, idx * 14);
      end = addDays(start, 13);
    } else {
      start = weekDates(date)[0];
      end = addDays(start, 6);
    }
    return { id: unit + ':' + start, unit: unit, start: start, end: end };
  }
  function shiftPeriod(p, n) {
    var d = n > 0 ? addDays(p.end, 1) : addDays(p.start, -1);
    var q = periodOf(p.unit, d);
    return Math.abs(n) > 1 ? shiftPeriod(q, n > 0 ? n - 1 : n + 1) : q;
  }
  function periodDates(p) {
    var out = [];
    for (var d = p.start; d <= p.end; d = addDays(d, 1)) out.push(d);
    return out;
  }
  // 締切 = 開始日の leadDays 日前
  function periodDeadline(p, leadDays) { return addDays(p.start, -leadDays); }
  // いま受付中の期間（締切がまだ来ていない、いちばん近い期間）
  function openPeriod(unit, leadDays, today) {
    var p = periodOf(unit, today);
    for (var i = 0; i < 12 && periodDeadline(p, leadDays) < today; i++) p = shiftPeriod(p, 1);
    return p;
  }

  // ---------- 日時（日本時間）・期限 ----------
  /*
   * 期限などの日時は ISO 文字列（日本時間 +09:00）で持つ。日本には夏時間が無いので +09:00 固定
   * 「12月15日 24:00」= その日の終わり → 内部では「12月16日 00:00」として保存する（jstAt で 1440 分を渡す）
   * 利用者向けには deadlineParts で「12月15日 24:00」に戻して表示する
   */
  function jstAt(date, minutes) {
    var d = addDays(date, Math.floor(minutes / DAY));
    var m = ((minutes % DAY) + DAY) % DAY;
    return d + 'T' + pad(Math.floor(m / 60)) + ':' + pad(m % 60) + ':00+09:00';
  }
  function jstMs(iso) { return Date.parse(iso); }
  // ミリ秒（または ISO）→ 日本時間の { date, minutes }
  function jstParts(x) {
    var ms = typeof x === 'number' ? x : Date.parse(x);
    var d = new Date(ms + 9 * 3600000);
    return { date: d.toISOString().slice(0, 10), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
  }
  // 期限の表示用: 0:00 ちょうどは「前日の 24:00」にする
  function deadlineParts(iso) {
    var p = jstParts(iso);
    if (p.minutes === 0) return { date: addDays(p.date, -1), minutes: DAY, text: '24:00' };
    return { date: p.date, minutes: p.minutes, text: pad(Math.floor(p.minutes / 60)) + ':' + pad(p.minutes % 60) };
  }
  // 期限を過ぎたか（期限の時刻ちょうどで締切。「24:00まで」は 23:59 まで提出できる）
  function isPast(iso, nowMs) { return nowMs >= Date.parse(iso); }
  /*
   * シフト回収のスケジュール（GM が設定。全店舗共通）
   * sched: { weeksBefore, collect, deadline, recollect, recollectDeadline }
   *   各点は { day, min }。day は「回収する週」の月曜を 0 とした日（0=月〜6=日、7=翌週の月…13）
   *   min はその日の 0:00 からの分（1500 = 翌1:00）
   * 回収する週 = 期間の開始日を含む週（月曜はじまり）の weeksBefore 週前
   * 返り値: { collectAt, deadline, recollectAt, recollectDeadline }（ISO・日本時間）
   */
  function collectionTimes(p, sched) {
    var start = p.start;
    var base = addDays(start, -((weekday(start) + 6) % 7)); // 期間の開始日を含む週の月曜
    var week0 = addDays(base, -7 * (sched.weeksBefore == null ? 2 : sched.weeksBefore));
    function at(pt) { return jstAt(addDays(week0, pt.day), pt.min); }
    return { collectAt: at(sched.collect), deadline: at(sched.deadline), recollectAt: at(sched.recollect), recollectDeadline: at(sched.recollectDeadline) };
  }
  // 期間の締切: 開始日の leadDays 日前の deadlineMin 分（初期は 1440 = 24:00）
  function periodDeadlineAt(p, leadDays, deadlineMin) {
    return jstAt(addDays(p.start, -leadDays), deadlineMin == null ? DAY : deadlineMin);
  }
  // いま受付中の期間（締切の時刻を過ぎていない、いちばん近い期間）。deadlineFor(p) で期間ごとの締切（延長など）を返す
  function openPeriodAt(unit, nowMs, deadlineFor) {
    var p = periodOf(unit, jstParts(nowMs).date);
    for (var i = 0; i < 12 && isPast(deadlineFor(p), nowMs); i++) p = shiftPeriod(p, 1);
    return p;
  }

  // ---------- 通知のクールタイム ----------
  /*
   * 同じ通知（種類・店舗・案件・対象者が同じ）を、クールタイムの間は送らない
   * log: [{ type, loc, caseKey, uid, at(ms), version }]
   * 対象者ごとに分ける: send = 送ってよい人、blocked = クールタイム中の人（次に送れる時刻つき）
   * cooldownMs が Infinity のときは「同じ version には1回だけ」（確定通知）
   */
  function splitByCooldown(log, base, uids, cooldownMs, nowMs) {
    var send = [];
    var blocked = [];
    uids.forEach(function (uid) {
      var last = null;
      (log || []).forEach(function (e) {
        if (e.type !== base.type || e.loc !== base.loc || e.caseKey !== base.caseKey || e.uid !== uid) return;
        if (base.version != null && e.version !== base.version) return;
        if (!last || e.at > last.at) last = e;
      });
      if (last && (cooldownMs === Infinity || nowMs < last.at + cooldownMs)) blocked.push({ uid: uid, nextAt: cooldownMs === Infinity ? null : last.at + cooldownMs });
      else send.push(uid);
    });
    return { send: send, blocked: blocked };
  }
  // 確定内容の版（中身が変わったら別の版になる）
  function publishVersion(assignments) {
    var key = (assignments || []).map(function (a) {
      return [a.id, a.userId, a.date, a.from, a.to, (a.breaks || []).map(function (b) { return b.from + '-' + b.to; }).join('/')].join('|');
    }).sort().join(';');
    var h = 5381;
    for (var i = 0; i < key.length; i++) h = ((h * 33) ^ key.charCodeAt(i)) >>> 0;
    return 'v' + h.toString(36) + '.' + (assignments || []).length;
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
    normalize: normalize,
    subtract: subtract,
    covers: covers,
    applyStamp: applyStamp,
    onDayAxis: onDayAxis,
    buildRequirements: buildRequirements,
    coverage: coverage,
    fill: fill,
    shortages: shortages,
    overages: overages,
    bandShortage: bandShortage,
    conflictsFor: conflictsFor,
    availabilityFor: availabilityFor,
    requiredBreak: requiredBreak,
    breakCheck: breakCheck,
    defaultBreaks: defaultBreaks,
    minutesFor: minutesFor,
    candidates: candidates,
    autoFill: autoFill,
    applyOverrides: applyOverrides,
    isNgDay: isNgDay,
    jstAt: jstAt,
    jstMs: jstMs,
    jstParts: jstParts,
    deadlineParts: deadlineParts,
    isPast: isPast,
    periodDeadlineAt: periodDeadlineAt,
    collectionTimes: collectionTimes,
    openPeriodAt: openPeriodAt,
    splitByCooldown: splitByCooldown,
    publishVersion: publishVersion,
    expandFixed: expandFixed,
    periodOf: periodOf,
    shiftPeriod: shiftPeriod,
    periodDates: periodDates,
    periodDeadline: periodDeadline,
    openPeriod: openPeriod
  };
});
