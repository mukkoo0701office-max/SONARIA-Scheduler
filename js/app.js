/*
 * STRAURA シフト管理（体験版）— 画面
 * 状態を持つのは S（保存されるデータ）と ui（画面の状態）だけ。操作のたびに全体を描き直す
 * 操作は data-act 属性で受け取る（イベントの委譲）
 * 仕様: docs/SHIFT_STAMP_AND_VIEWS_SPEC.md
 */
(function () {
  'use strict';
  var E = window.SchedEngine;
  var St = window.SchedStore;
  var I = window.I18N;
  var t = I.t;
  var root = document.getElementById('app');
  var DAY = E.DAY;
  var WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // 月曜はじまり

  var SESSION_KEY = 'sonaria-scheduler:session';
  function prefGet() { try { return JSON.parse(localStorage.getItem(SESSION_KEY) || '{}'); } catch (e) { return {}; } }
  function prefSet(p) { try { localStorage.setItem(SESSION_KEY, JSON.stringify(p)); } catch (e) { /* 保存できなくても続ける */ } }

  var S = St.load();
  // 回収の時刻が来ていれば送る（試作版は画面を開いたとき・1分ごと。本番はサーバーの定期実行）
  (function () { var r = St.tick(S); if (r.ok) S = r.state; })();
  var pref = prefGet();
  I.lang = pref.lang || ((navigator.language || 'ja').slice(0, 2) === 'en' ? 'en' : 'ja');
  var ui = { userId: pref.userId || null, banner: '', toast: '', emp: null, adm: null };
  function resetEmp() {
    ui.emp = {
      tab: 'wish', period: null, stamp: 'morning', pref: false, day: null,
      custom: [{ from: 600, to: 1080 }], undo: [], editStamp: null, stampDraft: null,
      mineMonth: null, mineDay: null, storeLoc: null, storeMode: 'week', storeDate: null
    };
  }
  function resetAdm() {
    ui.adm = {
      tab: 'tasks', view: 'week', loc: null, date: null, gap: null, replacing: null, editing: null, editDraft: null,
      cell: null, cellRange: null, onlyActive: true, onlyShort: false, overviewWeek: null,
      tplTarget: null, tplDay: 1, tplDraft: null, tplApply: {}, stampsDraft: null,
      makePeriod: null, makeLoc: null, unitDraft: null, mkClear: false, ovDraft: null, open: null, secondResult: null,
      staffDraft: {}, staffLoc: null, subLoc: null, subPeriod: null, remindPick: null, remindText: null, remindKey: null,
      showWish: prefGet().showWish !== false, helpDraft: null, shiftOpen: false, nearDays: null, nearResult: null, dayResult: null
    };
  }
  resetEmp();
  resetAdm();

  // ---------- 小さな道具 ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function tm(min) { var p = E.splitTime(min); return (p.next ? t('next') : '') + p.text; }
  function rangeText(from, to) { return tm(from) + '〜' + tm(to); }
  function mins(m) { var hh = Math.floor(m / 60); var mm = m % 60; return t('duration', hh, mm); }
  function fmtDate(d, opts) {
    return new Intl.DateTimeFormat(I.locale(), Object.assign({ timeZone: 'UTC', month: 'short', day: 'numeric', weekday: 'short' }, opts || {})).format(new Date(d + 'T00:00:00Z'));
  }
  function ymLabel(ym) {
    return new Intl.DateTimeFormat(I.locale(), { timeZone: 'UTC', year: 'numeric', month: 'long' }).format(new Date(ym + '-01T00:00:00Z'));
  }
  function wdName(w) { return t('weekdaysShort')[(w + 6) % 7]; }
  // 店舗名: 画面では会社名（デモ食堂 / Demo Diner）を省いた短い名前、店舗マスターでは正式名称（locFull）
  function locFull(id) {
    if (id === 'hq') return S.templates.hq.name[I.lang] || S.templates.hq.name.ja;
    var l = St.locationById(S, id);
    return l ? (l.name[I.lang] || l.name.ja) : id;
  }
  function locName(id) {
    var n = locFull(id);
    [St.COMPANY.ja, St.COMPANY.en].forEach(function (c) { if (n.indexOf(c + ' ') === 0) n = n.slice(c.length + 1); });
    return n;
  }
  /*
   * 日時の表示（日本時間）。期限・予定・通知・履歴はすべて時刻まで出す
   *   fmtDT: 2026年12月10日(木) 12:45 / fmtDL: 期限用。0:00 ちょうどは前日の「24:00」で出す
   */
  function hhmm(min) { return E.splitTime(min).text; }
  function fmtDT(iso, withYear) {
    var p = E.jstParts(iso);
    return fmtDate(p.date, withYear ? { year: 'numeric' } : null) + ' ' + hhmm(p.minutes);
  }
  // 締切の表示: 24:00 は「当日 24:00」、深夜 0:00〜6:00 は前日の「翌1:00」のように出す（店舗の1日の感覚に合わせる）
  function fmtDL(iso, withYear) {
    var p = E.deadlineParts(iso);
    if (p.minutes > 0 && p.minutes < 360) return fmtDate(E.addDays(p.date, -1), withYear ? { year: 'numeric' } : null) + ' ' + t('nextDayPrefix') + Math.floor(p.minutes / 60) + ':' + (p.minutes % 60 < 10 ? '0' : '') + (p.minutes % 60);
    return fmtDate(p.date, withYear ? { year: 'numeric' } : null) + ' ' + p.text;
  }
  function stampName(s) { return s.name[I.lang] || s.name.ja; }
  // 本人の勤務不可曜日・例外日（優先: 例外日 → 毎週の曜日 → 通常の希望）
  function NG() { return St.ngFnFor(S); }
  function isNg(uid, d) { return E.isNgDay(S.profiles[uid], d); }
  function canDo(perm) { return St.can(S, currentUser(), perm); }
  // 権限が無いボタンは押せなくする（理由は title で）
  function permDis(perm) { return canDo(perm) ? '' : ' disabled title="' + esc(t('noPerm')) + '"'; }
  function stampShort(s) { return s.short[I.lang] || s.short.ja; }
  function userById(id) { return S.users.filter(function (u) { return u.id === id; })[0]; }
  // 無効にした人（いまは AM）で前に入っていたら、入口の画面からやり直す
  function currentUser() { var u = ui.userId ? userById(ui.userId) : null; return u && u.active !== false ? u : null; }
  function timeOptions(selected, min, max) {
    var step = S.settings.step || 30;
    var out = '';
    for (var m = min; m <= max; m += step) out += '<option value="' + m + '"' + (m === selected ? ' selected' : '') + '>' + esc(tm(m)) + '</option>';
    if ((selected - min) % step !== 0 && selected >= min && selected <= max) out += '<option value="' + selected + '" selected>' + esc(tm(selected)) + '</option>';
    return out;
  }
  var FROM_MAX = DAY - 15;
  var TO_MAX = DAY + 720; // 翌12:00 まで
  function statusLabel(st) {
    return t({ available: 'stAvailable', preferred: 'stPreferred', unavailable: 'stUnavailable', outside: 'warnOutside', unanswered: 'stUnanswered' }[st] || 'stUnanswered');
  }
  function sel(name, attrs, options) { return '<select class="sel sel-sm" ' + attrs + '>' + options + '</select>'; }
  function chip(on, act, v, label, extra) {
    return '<button type="button" class="chip' + (on ? ' on' : '') + (extra || '') + '" aria-pressed="' + on + '" data-act="' + act + '" data-v="' + esc(v) + '">' + label + '</button>';
  }

  // 保存。別の画面が先に保存していたら、最新を読み直してお知らせを出す
  function commit(mutate, audit) {
    if (audit) {
      var me = currentUser();
      audit.actor = me ? me.name : '';
      // 履歴を店舗ごとに絞れるよう、どの店舗の操作かを残す（全店に関わるものは '*'）
      if (!audit.loc && me) audit.loc = me.role === 'employee' ? me.homeLocationId : me.locationIds.length === 1 ? me.locationIds[0] : ui.adm.loc;
    }
    var r = St.commit(S, mutate, audit);
    S = r.state;
    if (!r.ok) { ui.banner = t('staleBanner'); return false; }
    return true;
  }

  // ---------- 全体 ----------
  function render() {
    document.documentElement.lang = I.lang;
    document.title = t('appName');
    var me = currentUser();
    var body = !me ? loginView() : me.role === 'employee' ? employeeView(me) : adminView(me);
    root.innerHTML =
      header(me) +
      (ui.banner ? '<div class="banner" role="status">' + esc(ui.banner) + '</div>' : '') +
      '<main class="main">' + body + '</main>' +
      '<div class="toast" role="status" aria-live="polite">' + (ui.toast ? '<span>' + esc(ui.toast) + '</span>' : '') + '</div>' +
      testFooter();
    initWheels();
    // 描き直しても、キーボードで「シフト」を押した人の選択位置を先頭に戻さない
    if (ui.focusAct) { var fb = root.querySelector('[data-act="' + ui.focusAct + '"]'); ui.focusAct = null; if (fb) fb.focus({ preventScroll: true }); }
  }
  /*
   * テスト用コマンド: どの画面の一番下にも出す（テスト環境だけ）
   * 「テスト全体をリセット」= 保存データを最初の状態に戻す（テスター・希望・シフト・通知・設定のすべて）
   * 押し間違いを防ぐため、もう一度押して確定する
   */
  // 次の回収の予定（回収・締切・再回収・再回収の締切のうち、いまより後でいちばん近いもの）
  function nextEvent() {
    var best = null;
    var nowMs = St.now();
    St.activeLocations(S).forEach(function (l) {
      var p = E.shiftPeriod(St.openPeriod(S, l.id), -1);
      for (var i = 0; i < 4; i++) {
        var c = St.collectionOf(S, p);
        [c.collectAt, St.deadlineOf(S, l.id, p), c.recollectAt, c.recollectDeadline].forEach(function (iso) { var ms = Date.parse(iso); if (ms > nowMs && (!best || ms < best)) best = ms; });
        p = E.shiftPeriod(p, 1);
      }
    });
    return best;
  }
  function testFooter() {
    if (!St.isTestEnv()) return '';
    var ask = ui.resetAsk;
    var off = St.clockOffset();
    var nx = nextEvent();
    var clock = '<div class="clock"><p class="small"><strong>' + esc(t('clockNow', fmtDT(St.nowIso(), true))) + '</strong>' + (off ? ' <span class="tag tag-draft">' + esc(t('clockShifted', Math.round(off / 360000) / 10)) + '</span>' : '') + '</p>' +
      '<div class="btn-row tight"><button type="button" class="btn btn-sm" data-act="clock" data-v="1">' + esc(t('clockPlusH')) + '</button><button type="button" class="btn btn-sm" data-act="clock" data-v="24">' + esc(t('clockPlusD')) + '</button>' +
      (nx ? '<button type="button" class="btn btn-sm" data-act="clock" data-v="next">' + esc(t('clockNext', fmtDT(new Date(nx).toISOString()))) + '</button>' : '') +
      (off ? '<button type="button" class="btn btn-sm btn-ghost" data-act="clock" data-v="reset">' + esc(t('clockReset')) + '</button>' : '') + '</div></div>';
    return '<footer class="foot test-foot"><p class="test-foot-title">' + esc(t('testCommands')) + '</p>' + clock +
      (ask ? '<p class="small"><strong>' + esc(t('resetAllConfirm')) + '</strong></p><div class="btn-row">' +
        '<button type="button" class="btn btn-danger" data-act="resetall">' + esc(t('resetAllDo')) + '</button>' +
        '<button type="button" class="btn btn-ghost" data-act="resetask" data-v="">' + esc(t('cancel')) + '</button></div>' :
        '<button type="button" class="btn btn-block" data-act="resetask" data-v="1">' + esc(t('resetAll')) + '</button><p class="muted small">' + esc(t('resetAllHelp')) + '</p>') +
      '</footer>';
  }
  function header(me) {
    var langs = I.languages.map(function (l) {
      return '<option value="' + l.code + '"' + (l.code === I.lang ? ' selected' : '') + '>' + esc(l.label) + '</option>';
    }).join('');
    return '<header class="top"><div class="top-in">' +
      '<p class="brand">STRAURA <span>' + esc(t('brandSub')) + '</span></p>' +
      '<span class="badge-demo">' + esc(t('demoBadge')) + '</span>' +
      '<div class="top-right">' +
      '<label class="sr-only" for="lang">' + esc(t('language')) + '</label>' +
      '<select id="lang" class="sel sel-sm" data-act="lang">' + langs + '</select>' +
      (me ? '<span class="who">' + esc(me.name) + '</span><button type="button" class="btn btn-sm btn-ghost" data-act="logout">' + esc(t('logout')) + '</button>' : '') +
      '</div></div></header>';
  }

  // ---------- アイコン（線のアイコン。色は文字色に合わせる） ----------
  var ICONS = {
    tasks: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M3.5 6l1.5 1.5L7.5 5M3.5 12l1.5 1.5L7.5 11M3.5 18l1.5 1.5L7.5 17"/>',
    shift: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    send: '<path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/>',
    help: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M5.6 5.6l3.6 3.6M14.8 14.8l3.6 3.6M18.4 5.6l-3.6 3.6M9.2 14.8l-3.6 3.6"/>',
    more: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
    wish: '<path d="M9 3h6v6l2 3H7l2-3z"/><path d="M5 15h14v3H5zM4 21h16"/>',
    mine: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M9 15l2 2 4-4"/>',
    store: '<path d="M4 10v10h16V10"/><path d="M3 10l2-6h14l2 6z"/><path d="M10 20v-5h4v5"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/>',
    overview: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 4v16"/>',
    tpl: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
    staff: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.5"/><path d="M15.5 14.5c3 0 5.5 2.4 5.5 5.5"/>',
    roles: '<rect x="4" y="3" width="16" height="18" rx="2"/><circle cx="12" cy="10" r="3"/><path d="M8 17c.8-1.8 2.3-3 4-3s3.2 1.2 4 3"/>',
    stamps: '<path d="M12 3a9 9 0 100 18c1 0 1.5-.7 1.5-1.5 0-.5-.3-.9-.3-1.4 0-.8.6-1.4 1.4-1.4H17a4 4 0 004-4c0-4.4-4-8.7-9-8.7z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="14.5" cy="7" r="1"/>',
    notify: '<path d="M6 16v-5a6 6 0 1112 0v5l2 2H4z"/><path d="M10 20a2 2 0 004 0"/>',
    testdata: '<path d="M9 3h6M10 3v6L5 19a1.5 1.5 0 001.3 2h11.4A1.5 1.5 0 0019 19l-5-10V3"/><path d="M7.5 15h9"/>',
    hist: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    chevron: '<path d="M6 9l6 6 6-6"/>',
    check: '<path d="M4.5 12.5l5 5 10-11"/>'
  };
  function icon(name, cls) {
    return '<svg class="ico' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + (ICONS[name] || '') + '</svg>';
  }
  // アイコンが上・文字が下のメニュー（スマホで押しやすい）
  function iconNav(items, act, current, label) {
    return '<nav class="icon-nav" style="--n:' + items.length + '" aria-label="' + esc(label) + '">' + items.map(function (x) {
      var on = x.on != null ? x.on : current === x.id;
      return '<button type="button" class="inav' + (on ? ' on' : '') + '" aria-pressed="' + on + '"' + (x.expanded != null ? ' aria-expanded="' + x.expanded + '"' : '') + ' data-act="' + (x.act || act) + '" data-v="' + x.id + '">' +
        icon(x.icon) + '<span class="inav-label">' + esc(x.label) + '</span>' + (x.badge ? '<span class="badge-n inav-badge">' + x.badge + '</span>' : '') + '</button>';
    }).join('') + '</nav>';
  }

  // ---------- ログイン（テスト用） ----------
  function loginView() {
    var admins = S.users.filter(function (u) { return u.role !== 'employee' && u.active !== false; });
    var testers = S.users.filter(function (u) { return u.role === 'employee'; });
    function opt(u) {
      var role = u.role === 'employee' ? t('crew') + '・' + locName(u.homeLocationId) : St.roleName(S, u.title || 'AM');
      if (u.manualNo) {
        var pat = St.PATTERNS.filter(function (x) { return x.key === u.pattern; })[0];
        return '<option value="' + u.id + '">' + esc(t('testerN', u.manualNo) + '：' + u.name + '（' + locName(u.homeLocationId) + '・' + (pat ? pat.label : '') + '）') + '</option>';
      }
      return '<option value="' + u.id + '">' + esc(u.name + '（' + role + '）') + '</option>';
    }
    if (!S.users.length) {
      // テストデータを消した直後など。テスト環境だけ、ここから作り直せる
      return '<section class="card narrow"><h1 class="h1">' + esc(t('loginTitle')) + '</h1><p class="muted">' + esc(t('noAccounts')) + '</p>' +
        (St.isTestEnv() ? '<button type="button" class="btn btn-primary btn-block" data-act="tdregen">' + icon('testdata') + ' ' + esc(t('tdRegen')) + '</button>' : '') + '</section>';
    }
    // クルーは店舗ごとにまとめる
    // 手で操作するテスター（5名）と、テスター以外の利用者だけを出す。ほかのテスターは自動で応答する
    var manual = testers.filter(function (u) { return u.manualNo; }).sort(function (a, b) { return a.manualNo - b.manualNo; });
    var byStore = {};
    testers.filter(function (u) { return !u.isTester || (!u.manualNo && !St.isBot(u)); }).forEach(function (u) { (byStore[u.homeLocationId] = byStore[u.homeLocationId] || []).push(u); });
    var bots = testers.filter(function (u) { return St.isBot(u); }).length;
    // 体験の入口: 店長（GM のテスター）とスタッフ（テスター1）に1タップで入る。ほかの人の選択は畳んでおく
    var gm = trialUser('gm');
    var staff = trialUser('staff');
    return '<section class="card narrow trial">' +
      '<h1 class="h1">' + esc(t('trialTitle')) + '</h1>' +
      '<div class="trial-btns">' +
      (gm ? '<button type="button" class="btn btn-primary trial-btn" data-act="trial" data-v="gm">' + icon('tasks') + '<span>' + esc(t('trialGM')) + '</span></button>' : '') +
      (staff ? '<button type="button" class="btn btn-primary trial-btn" data-act="trial" data-v="staff">' + icon('wish') + '<span>' + esc(t('trialStaff')) + '</span></button>' : '') +
      '</div>' +
      '<ul class="trial-notes"><li>' + esc(t('trialNoteGM')) + '</li><li>' + esc(t('trialNoteStaff')) + '</li><li>' + esc(t('trialNoteData')) + '</li></ul>' +
      '</section>' +
      '<section class="card narrow trial-more"><details><summary>' + esc(t('trialOther')) + '</summary>' +
      '<p class="muted small">' + esc(t('loginHelp')) + '</p>' +
      '<label class="lbl" for="acct">' + esc(t('account')) + '</label>' +
      '<select id="acct" class="sel">' +
      '<optgroup label="' + esc(t('groupAdmins')) + '">' + admins.map(opt).join('') + '</optgroup>' +
      (manual.length ? '<optgroup label="' + esc(t('groupManual')) + '">' + manual.map(opt).join('') + '</optgroup>' : '') +
      Object.keys(byStore).map(function (lid) { return '<optgroup label="' + esc(t('crew') + '・' + locName(lid)) + '">' + byStore[lid].map(opt).join('') + '</optgroup>'; }).join('') +
      '</select>' +
      '<button type="button" class="btn btn-primary btn-block" data-act="login">' + esc(t('enter')) + '</button>' +
      (bots ? '<p class="muted small">' + esc(t('botNote', bots)) + '</p>' : '') +
      '</details></section>';
  }
  // 体験の入口のアカウント: 店長 = GM のテスター、スタッフ = 手で操作するテスター1
  function trialUser(kind) {
    return S.users.filter(function (u) { return kind === 'gm' ? u.role === 'corp' && u.isTester : u.role === 'employee' && u.manualNo === 1; })[0] || null;
  }

  // =====================================================================
  // 従業員（テスター）
  // =====================================================================
  function periodMonth() { return St.shiftMonth(S.currentMonth, 1); }
  function availRec(uid, d) { return S.availability[uid + '|' + d]; }
  function myAssignments(uid, ym, includeDraft) {
    return S.assignments.filter(function (a) {
      return a.userId === uid && a.date.slice(0, 7) === ym && (includeDraft || a.status === 'published');
    }).sort(function (a, b) { return a.date.localeCompare(b.date) || a.from - b.from; });
  }
  // 募集期間の表示名（月なら「2027年1月」、週・2週なら「12/14(月)〜12/20(日)」）
  // 期間を「1月1日〜1月31日」の形で出す（どの期間の数字かを示すため。週・2週・月のどれでも同じ形）
  function periodRange(p) {
    var f = function (d) { return new Intl.DateTimeFormat(I.locale(), { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(d + 'T00:00:00Z')); };
    return f(p.start) + t('rangeSep') + f(p.end);
  }
  // 充足率の表示（小数1桁）。切り捨てにして、空き枠が残っているのに「100%」と出ないようにする
  /*
   * 「まだ埋まっていない」の見せ方（画面のどこでも同じ言葉・同じ2つの数字だけを使う。2026-12-26 運営者の指示「超シンプルに」）
   *   出すのは「何%埋まっていないか」と「何時間ぶん埋まっていないか」だけ。充足率・自店だけ・ヘルプ込みのような似た数字を並べない
   *   数はすべて Store.shortOf（15分×人）から作る。時間は丸めないので、店舗の行を足すと全体の数字にぴったり合う
   */
  function fmtQ(q) { return (q / 4).toLocaleString(I.locale(), { maximumFractionDigits: 2 }); } // 15分の数 → 時間（12.5 など）
  // 埋まっていない割合。少しでも空いていれば 0% と出さず、少しでも埋まっていれば 100% と出さない
  function pctNum(x) {
    if (!x.need || !x.short) return '0';
    var r = x.short / x.need * 100;
    if (r < 1) return '<1';
    return String(x.short < x.need ? Math.min(99, Math.round(r)) : 100);
  }
  function pctText(x) { var n = pctNum(x); return n === '<1' ? t('fillLt1') : n + '%'; }
  function sumShort(list) { return list.reduce(function (o, x) { o.need += x.need; o.short += x.short; return o; }, { need: 0, short: 0 }); }
  // 型の名前: ブレットバー（1本の棒を「埋まった」と「空き」に分ける）。空きが少しでもあれば見える幅を残す
  function fillBar(x) {
    var gap = x.need ? x.short / x.need * 100 : 0;
    return '<span class="fbar" aria-hidden="true"><span class="fbar-ok"></span>' + (gap ? '<span class="fbar-gap" style="width:' + gap.toFixed(2) + '%"></span>' : '') + '</span>';
  }
  // 型の名前: ビッグナンバー。size: 'lg'（作成の画面）/ 'sm'（シフト表）
  function fillBlock(x, size) {
    var full = !x.short;
    var n = pctNum(x);
    return '<div class="fill fill-' + size + (full ? ' is-full' : '') + (fmtQ(x.short).length > 5 ? ' is-long' : '') + '">' +
      (full ? '<p class="fill-full">' + icon('check') + esc(t('fillFull')) + '</p>' :
        '<p class="fill-label">' + esc(t('fillLabel')) + '</p>' +
        '<p class="fill-nums"><span class="fill-num">' + '<b>' + esc(n === '<1' ? t('fillLt1Big')[0] : n) + '</b><small>' + esc(n === '<1' ? t('fillLt1Big')[1] : '%') + '</small>' + '</span>' +
        '<span class="fill-num"><b>' + fmtQ(x.short) + '</b><small>' + esc(t('fillHoursUnit')) + '</small></span></p>') +
      fillBar(x) +
      '<p class="fill-note"><span class="fill-key" aria-hidden="true"></span>' + esc(t('fillNote', fmtQ(x.need - x.short), fmtQ(x.need))) + '</p></div>';
  }
  // シフト表（月・週・日）用。まだ組んでいない日は「空き」に数えず、組んだ日だけの数字を出す
  function fillMade(sum) {
    var made = sum.days.filter(function (x) { return x.made; });
    if (!made.length) return '<div class="fill fill-sm"><p class="fill-none">' + esc(t('fillNone')) + '</p></div>';
    return fillBlock(sumShort(made), 'sm') + (made.length < sum.days.length ? '<p class="muted small">' + esc(t('fillMadeOnly')) + '</p>' : '');
  }
  // 一覧の右側の数字（1行に「7%・21時間」）
  function fillSide(x) { return x.short ? '<span class="fs-gap tnum">' + esc(t('fillSide', pctText(x), fmtQ(x.short))) + '</span>' : '<span class="fs-ok">' + icon('check') + esc(t('ok')) + '</span>'; }
  function periodLabel(p) { return p.unit === 'month' ? ymLabel(p.start.slice(0, 7)) : fmtDate(p.start) + '〜' + fmtDate(p.end); }
  function unitLabel(u) { return t({ week: 'unitWeek', '2week': 'unit2Week', month: 'unitMonth' }[u]); }
  // 締切を過ぎていなければ入力できる
  // 締切の時刻まで（または管理者が期限後の提出を許可したとき）入力できる
  function periodEditable(me, p) { return St.canSubmit(S, me, p); }
  // 表示中の期間を、店舗の募集単位に合わせる（管理者が単位を変えたときも追従する）
  function empPeriod(me) {
    var unit = St.locationById(S, me.homeLocationId).wishUnit;
    if (!ui.emp.period || ui.emp.period.unit !== unit) ui.emp.period = St.openPeriod(S, me.homeLocationId);
    return ui.emp.period;
  }

  // スタンプの色（CSS 変数で渡す）
  function colorVars(name) {
    var c = St.COLORS[name] || St.COLORS.gray;
    return '--c-bg:' + c.bg + ';--c-fg:' + c.fg + ';--c-line:' + c.line;
  }
  function stampColor(me, key) {
    var admin = St.enabledStamps(S).filter(function (s) { return s.id === key; })[0];
    if (admin) return admin.color;
    if (key === 'all') return S.settings.allColor;
    if (key.charAt(0) === 'p') return S.settings.personalColor;
    if (key === 'unavailable') return 'red';
    return 'gray';
  }

  // ヘルプ募集のお知らせには「応募する」を付ける（募集期限まで）
  function helpReply(me, m) {
    if (m.type !== 'help' || !m.meta || !m.meta.helpId) return '';
    var r = (S.helpRequests || []).filter(function (x) { return x.id === m.meta.helpId; })[0];
    if (!r) return '';
    if ((r.helpers || []).some(function (h) { return h.uid === me.id; })) return '<p class="ok-line small">' + esc(t('helpYouAssigned')) + '</p>';
    if (!helpRecruiting(r)) return '<p class="muted small">' + esc(helpEndText(r)) + '</p>';
    var mine = (r.volunteers || []).some(function (v) { return v.uid === me.id && v.status === 'pending'; });
    return '<p class="small">⏰ ' + esc(t('helpDeadlineAt', fmtDL(helpDeadline(r)))) + '</p><div class="btn-row tight">' + (mine ?
      '<span class="tag tag-fixed">' + esc(t('helpVolunteered')) + '</span><button type="button" class="btn btn-sm btn-ghost" data-act="hvolcancel" data-id="' + r.id + '">' + esc(t('helpVolunteerCancel')) + '</button>' :
      '<button type="button" class="btn btn-sm btn-primary" data-act="hvol" data-id="' + r.id + '">🙋 ' + esc(t('helpVolunteer')) + '</button>') + '</div>';
  }
  function employeeView(me) {
    var tabs = [['wish', 'tabWish'], ['mine', 'tabMine'], ['store', 'tabStore'], ['settings', 'tabSettings']];
    var unread = (S.messages || []).filter(function (m) { return m.to.indexOf(me.id) >= 0 && !(m.readBy || {})[me.id]; });
    var ic = { wish: 'wish', mine: 'mine', store: 'store', settings: 'settings' };
    var html = '<div class="nav-wrap">' + iconNav(tabs.map(function (x) {
      return { id: x[0], icon: ic[x[0]], label: t(x[1]), badge: x[0] === 'settings' && unread.length ? unread.length : 0 };
    }), 'etab', ui.emp.tab, t('menu')) + '</div>';
    // 管理者からのお知らせ（未読）はどの画面でも上に出す。ただし新しい順に最大3件を1行ずつ（押すと開く）にし、
    // 残りは個人設定のお知らせへ回す（二次募集などで数十件届いても、希望のカレンダーが1画面目に見えるように）
    if (unread.length) html += noticeBox(me, unread);
    if (ui.emp.tab === 'wish') html += wishView(me);
    else if (ui.emp.tab === 'mine') html += mineView(me);
    else if (ui.emp.tab === 'store') html += staffStoreView(me);
    else html += settingsView(me);
    return html;
  }

  // ---------- スタンプ ----------
  // 押すスタンプの中身（時間帯・希望度）
  function stampDef(me, key) {
    var admin = St.enabledStamps(S).filter(function (s) { return s.id === key; })[0];
    if (admin) return { kind: 'time', label: stampName(admin), ranges: [{ from: admin.from, to: admin.to }] };
    if (key === 'all') {
      var w = St.allRange(S);
      return { kind: 'time', label: t('stampAll'), ranges: [{ from: w.from, to: w.to }] };
    }
    if (key.charAt(0) === 'p') {
      var p = (S.personalStamps[me.id] || [])[Number(key.slice(1))];
      if (!p) return null;
      return { kind: 'time', label: p.name, ranges: [{ from: p.from, to: p.to }], pref: p.pref };
    }
    if (key === 'custom') return { kind: 'time', label: t('stampCustom'), ranges: ui.emp.custom.filter(function (r) { return r.to > r.from; }) };
    if (key === 'unavailable') return { kind: 'unavailable', label: t('stUnavailable') };
    return { kind: 'clear', label: t('stClear') };
  }

  // カレンダーの日付に出す色付きの印（朝・昼・夜・深・全。帯に当てはまらない時間は「＋」か開始時刻）
  function dayMarks(user, rec) {
    if (!rec) return [];
    if (rec.status === 'unavailable') return [{ text: '×', color: 'red' }];
    var ranges = rec.ranges && rec.ranges.length ? rec.ranges : [{ from: 0, to: DAY }];
    var w = St.allRange(S);
    if (E.covers(ranges, [w])) return [{ text: t('stampAllShort'), color: S.settings.allColor }];
    var matched = [];
    var out = [];
    St.enabledStamps(S).forEach(function (s) {
      if (E.covers(ranges, [{ from: s.from, to: s.to }])) { out.push({ text: stampShort(s), color: s.color }); matched.push({ from: s.from, to: s.to }); }
    });
    var rest = E.subtract(ranges, matched);
    if (rest.length) out.push({ text: out.length ? '+' : E.splitTime(rest[0].from).text.replace(/^0/, ''), color: 'gray' });
    return out;
  }
  function marksHtml(marks) {
    return marks.map(function (m) { return '<span class="mkc" style="' + colorVars(m.color) + '">' + esc(m.text) + '</span>'; }).join('');
  }
  function marksText(marks) { return marks.map(function (m) { return m.text; }).join(''); }
  function recPref(rec) { return !!rec && rec.status !== 'unavailable' && (rec.status === 'preferred' || (rec.ranges || []).some(function (r) { return r.pref; })); }

  function wishView(me) {
    var p = empPeriod(me);
    var loc = me.homeLocationId;
    var editable = periodEditable(me, p);
    var sub = St.submissionFor(S, me.id, p);
    var deadline = St.deadlineOf(S, loc, p);
    var closed = St.isClosed(S, loc, p);
    var late = closed && St.lateAllowed(S, loc, p, me.id);
    // 再回収を受けた人は、再回収の締切を出す
    var la0 = (S.lateAllow || {})[loc + '|' + p.id];
    var recol = la0 && la0.recollect && la0.recollect.uids.indexOf(me.id) >= 0 && !E.isPast(la0.recollect.until, St.now()) ? la0.recollect : null;
    // 提出期限は常に上に出す（時刻まで。24:00 は「その日の 24:00 まで」）
    var html = '<div class="deadline-bar' + (closed ? ' is-closed' : '') + '" role="status"><span class="dl-icon" aria-hidden="true">⏰</span><span class="dl-main"><strong>' +
      esc(closed ? t('deadlineEnded') : t('deadlineUntil', fmtDL(deadline))) + '</strong>' +
      (closed ? '<span class="small">' + esc(late ? (recol ? t('recollectUntil', fmtDL(recol.until)) : t('lateAllowedNote')) : t('deadlineWas', fmtDL(deadline))) + '</span>' : '') +
      '<span class="small">' + esc(t('publishPlanAt', fmtDT(St.publishPlanOf(S, loc, p)))) + '</span></span></div>';
    // 締切を過ぎて未提出の期間（まだ始まっていない分）があれば知らせる
    var open = St.openPeriod(S, loc);
    for (var q = E.shiftPeriod(open, -1), g = 0; g < 6 && q.start > S.today; q = E.shiftPeriod(q, -1), g++) {
      if (q.id === p.id || St.submissionStatus(S, me, q) !== 'late') continue;
      html += '<div class="notice"><p class="notice-text">' + esc(t('lateNotice', periodLabel(q), fmtDL(St.deadlineOf(S, loc, q)))) + (St.lateAllowed(S, loc, q, me.id) ? ' ' + esc(t('lateAllowedNote')) : '') + '</p>' +
        '<button type="button" class="btn btn-sm" data-act="periodgo" data-v="' + q.start + '">' + esc(t('openThisPeriod')) + '</button></div>';
    }
    html += '<section class="card"><div class="row-between"><h1 class="h1">' + esc(t('myPeriod', periodLabel(p))) + '</h1>';
    var state = sub && sub.submittedAt ? (sub.dirty ? 'dirty' : 'done') : closed ? 'late' : 'none';
    html += '<span class="pill ' + (state === 'done' ? 'pill-ok' : 'pill-warn') + '">' + esc(state === 'done' ? t('submitted') : state === 'dirty' ? t('draftChanged') : state === 'late' ? t('stLate') : t('notSubmitted')) + '</span></div>';
    html += '<p class="muted small">' + esc(t('unitIs', unitLabel(p.unit))) + (sub && sub.submittedAt ? '・' + esc(t('submittedAt', fmtDT(sub.submittedAt))) : '') + '</p>';
    if (!editable) html += '<p class="note">' + esc(closed && p.start > S.today ? t('afterDeadline') : t('readOnlyMonth')) + '</p>';
    if (editable) html += palette(me);
    html += wishCalendar(me, p, editable);
    if (editable) html += bulkTools(me);
    html += '</section>';

    if (ui.emp.day && ui.emp.day >= p.start && ui.emp.day <= p.end) html += dayEditor(me, ui.emp.day, editable);
    if (editable) html += submitCard(me, p, sub);
    else if (p.start > S.today) {
      html += '<section class="card"><label class="lbl" for="reqtext">' + esc(t('afterDeadline')) + '</label>' +
        '<textarea id="reqtext" class="inp" rows="3" placeholder="' + esc(t('requestPlaceholder')) + '"></textarea>' +
        '<button type="button" class="btn btn-primary btn-block" data-act="request">' + esc(t('sendRequest')) + '</button></section>';
    }
    return html;
  }

  // スタンプの表示・非表示（本人の個人設定。登録内容は消さない）
  function stampVisible(me, key) { return ((S.profiles[me.id] || {}).hiddenStamps || []).indexOf(key) < 0; }

  /*
   * スタンプの並び（3列。個人設定で OFF にしたものは出さない）
   *   1段目〜: お店のスタンプ（朝帯・昼帯・午後帯・夜帯・深夜帯（朝帯）・全時間帯）
   *   次の段 : マイスタンプ（最大3つ）
   *   最後の段: 手入力・勤務不可・消す
   * 「リセット」と「元に戻す」はカレンダーの下に置く（押し間違いを防ぐ）
   */
  function palette(me) {
    var cur = ui.emp.stamp;
    function stampBtn(key, name, time, extra) {
      var on = cur === key;
      return '<button type="button" class="stamp' + (extra ? ' ' + extra : '') + (on ? ' on' : '') + '" style="' + colorVars(stampColor(me, key)) + '" aria-pressed="' + on + '" data-act="stamp" data-v="' + key + '">' +
        '<span class="stamp-name">' + esc(name) + '</span>' + (time ? '<span class="stamp-time">' + esc(time) + '</span>' : '') + '</button>';
    }
    var std = St.enabledStamps(S).filter(function (s) { return stampVisible(me, s.id); }).map(function (s) { return stampBtn(s.id, stampName(s), rangeText(s.from, s.to)); });
    var w = St.allRange(S);
    if (stampVisible(me, 'all')) std.push(stampBtn('all', t('stampAll'), t('stampAllNote')));
    var mine = [];
    var list = S.personalStamps[me.id] || [];
    for (var i = 0; i < St.PERSONAL_SLOTS; i++) {
      var p = list[i];
      if (p && stampVisible(me, 'p' + i)) mine.push(stampBtn('p' + i, p.name, rangeText(p.from, p.to), 'stamp-mine'));
    }
    var tools = [];
    if (stampVisible(me, 'custom')) tools.push(stampBtn('custom', t('stampCustom'), t('stampCustomHelp'), 'stamp-tool'));
    tools.push(stampBtn('unavailable', '× ' + t('stUnavailable'), '', 'stamp-tool'));
    tools.push(stampBtn('clear', t('stClear'), t('stClearHelp'), 'stamp-tool stamp-clear'));
    // 選んでいたスタンプを非表示にしたときは、表示中の最初のスタンプにする
    var visibleKeys = St.enabledStamps(S).map(function (s) { return s.id; }).concat(['all', 'p0', 'p1', 'p2', 'custom']).filter(function (k) { return stampVisible(me, k); });
    void w;
    var html = '<div class="palette" role="group" aria-label="' + esc(t('stampPalette')) + '">' +
      '<div class="row-between"><p class="lbl">' + esc(t('stampsAdmin')) + '</p><button type="button" class="btn btn-sm btn-ghost" data-act="gosettings" data-v="stampset">⚙ ' + esc(t('stampSettingsLink')) + '</button></div>';
    if (!std.length && !mine.length && !stampVisible(me, 'custom')) html += '<p class="note">' + esc(t('allHidden')) + ' <button type="button" class="link" data-act="gosettings" data-v="stampset">' + esc(t('stampSettingsLink')) + '</button></p>';
    if (std.length) html += '<div class="stamps">' + std.join('') + '</div>';
    if (mine.length) html += '<p class="lbl">' + esc(t('stampsMine')) + '</p><div class="stamps">' + mine.join('') + '</div>';
    html += '<div class="stamps stamps-tools">' + tools.join('') + '</div>';
    if (cur === 'custom') {
      html += '<div class="sub-panel"><p class="small muted">' + esc(t('customHelp')) + '</p>';
      ui.emp.custom.forEach(function (r, k) {
        html += '<div class="range-row">' + sel('', 'aria-label="' + esc(t('from')) + '" data-act="cust" data-i="' + k + '" data-k="from"', timeOptions(r.from, 0, FROM_MAX)) + '〜' +
          sel('', 'aria-label="' + esc(t('to')) + '" data-act="cust" data-i="' + k + '" data-k="to"', timeOptions(r.to, 30, TO_MAX)) +
          (ui.emp.custom.length > 1 ? '<button type="button" class="btn btn-sm btn-ghost" data-act="custdel" data-i="' + k + '">' + esc(t('removeRange')) + '</button>' : '') + '</div>';
      });
      if (ui.emp.custom.some(function (r) { return r.to <= r.from; })) html += '<p class="err">' + esc(t('errRange')) + '</p>';
      html += '<div class="btn-row"><button type="button" class="btn btn-sm" data-act="custadd">' + esc(t('addRange')) + '</button>' +
        '<button type="button" class="btn btn-sm" data-act="custsave">' + esc(t('customSave')) + '</button></div></div>';
    }
    if (visibleKeys.indexOf(cur) < 0 && ['unavailable', 'clear'].indexOf(cur) < 0) ui.emp.stamp = visibleKeys[0] || 'unavailable';
    html += '<p class="muted small">' + esc(t('calendarHelp')) + '</p></div>';
    return html;
  }

  // 月曜はじまりのカレンダー（日付の並びを渡す）
  function dateGrid(dates, cellFn) {
    var lead = (E.weekday(dates[0]) + 6) % 7;
    var html = '<div class="cal-grid cal-wd" aria-hidden="true">' + t('weekdaysShort').map(function (w) { return '<span>' + esc(w) + '</span>'; }).join('') + '</div><div class="cal-grid">';
    for (var i = 0; i < lead; i++) html += '<span></span>';
    dates.forEach(function (d) { html += cellFn(d); });
    return html + '</div>';
  }
  function monthGrid(ym, cellFn, nav) {
    var html = '<div class="cal">';
    if (nav) {
      html += '<div class="cal-head">' +
        '<button type="button" class="round" data-act="' + nav.act + '" data-v="-1" aria-label="' + esc(t('prevMonth')) + '"' + (nav.canPrev ? '' : ' disabled') + '>‹</button>' +
        '<p class="cal-title">' + esc(ymLabel(ym)) + '</p>' +
        '<button type="button" class="round" data-act="' + nav.act + '" data-v="1" aria-label="' + esc(t('nextMonth')) + '"' + (nav.canNext ? '' : ' disabled') + '>›</button></div>';
    }
    return html + dateGrid(E.monthDates(ym), cellFn) + '</div>';
  }


  function wishCalendar(me, p, editable) {
    var fixed = {};
    S.assignments.forEach(function (a) { if (a.userId === me.id && a.status === 'published') fixed[a.date] = true; });
    var dataStart = S.currentMonth + '-01';
    var dataEnd = E.monthDates(periodMonth()).slice(-1)[0];
    var canPrev = E.shiftPeriod(p, -1).end >= dataStart;
    var canNext = E.shiftPeriod(p, 1).start <= dataEnd;
    var html = '<div class="cal"><div class="cal-head">' +
      '<button type="button" class="round" data-act="period" data-v="-1" aria-label="' + esc(t('prevPeriod')) + '"' + (canPrev ? '' : ' disabled') + '>‹</button>' +
      '<p class="cal-title">' + esc(periodLabel(p)) + '</p>' +
      '<button type="button" class="round" data-act="period" data-v="1" aria-label="' + esc(t('nextPeriod')) + '"' + (canNext ? '' : ' disabled') + '>›</button></div>';
    html += dateGrid(E.periodDates(p), function (d) {
      var rec = availRec(me.id, d);
      var ng = isNg(me.id, d);
      var st = ng ? 'ngday' : !rec ? 'none' : rec.status === 'unavailable' ? 'unavailable' : 'available';
      var marks = ng ? [] : dayMarks(me, rec);
      var label = fmtDate(d) + '：' + (ng ? t('ngDayLabel') : rec ? (rec.status === 'unavailable' ? t('stUnavailable') : (rec.ranges || []).map(function (r) { return rangeText(r.from, r.to); }).join('、')) : t('stUnanswered')) + (fixed[d] ? '／' + t('fixed') : '');
      return '<button type="button" class="day st-' + st + (ui.emp.day === d ? ' sel' : '') + (d === S.today ? ' today' : '') + '" data-act="day" data-d="' + d + '" aria-label="' + esc(label) + '">' +
        '<span class="dn">' + (d.slice(8) === '01' || d === p.start ? Number(d.slice(5, 7)) + '/' : '') + Number(d.slice(8)) + '</span>' +
        // 勤務不可曜日・例外日は、日付セルの中に横長の帯で「❌ 勤務不可」
        (ng ? '<span class="ng-band" aria-hidden="true">❌<span class="ng-full"> ' + esc(t('ngShort')) + '</span><span class="ng-mini">' + esc(t('ngMini')) + '</span></span>' : '<span class="mk" aria-hidden="true">' + marksHtml(marks) + '</span>') +
        (fixed[d] ? '<span class="fxdot" aria-hidden="true"></span>' : '') + '</button>';
    });
    return html + '</div>';
  }

  function bulkTools(me) {
    var html = '<div class="btn-row"><button type="button" class="btn btn-sm" data-act="undo"' + (ui.emp.undo.length ? '' : ' disabled') + '>↶ ' + esc(t('undo')) + '</button>' +
      '<button type="button" class="btn btn-sm btn-ghost btn-danger" data-act="wishreset">↺ ' + esc(t('wishReset')) + '</button></div>' +
      '<details class="bulk"><summary>' + esc(t('bulkTitle', stampDef(me, ui.emp.stamp).label)) + '</summary>' +
      '<p class="small muted">' + esc(t('bulkHelp')) + '</p><div class="chips">';
    WEEK_ORDER.forEach(function (w) { html += '<button type="button" class="chip" data-act="bulkwd" data-v="' + w + '">' + esc(t('everyWd', wdName(w))) + '</button>'; });
    html += '</div><div class="btn-row">' +
      '<button type="button" class="btn btn-sm" data-act="bulk" data-v="weekdays">' + esc(t('bulkWeekdays')) + '</button>' +
      '<button type="button" class="btn btn-sm" data-act="bulk" data-v="weekends">' + esc(t('bulkWeekends')) + '</button>' +
      '<button type="button" class="btn btn-sm" data-act="bulk" data-v="copyprev">' + esc(t('bulkCopyPrevPeriod')) + '</button></div></details>';
    return html;
  }

  function dayEditor(me, d, editable) {
    var rec = availRec(me.id, d);
    var prof = S.profiles[me.id] || {};
    var ex = (prof.dayExceptions || {})[d];
    var weeklyNg = (prof.ngDays || []).indexOf(E.weekday(d)) >= 0;
    var html = '<section class="card" id="dayeditor"><h2 class="h2">' + esc(t('dayEditor', fmtDate(d))) + '</h2>';
    S.assignments.filter(function (a) { return a.userId === me.id && a.date === d && a.status === 'published'; }).forEach(function (a) {
      html += '<p class="fixed-line"><span class="tag tag-fixed">' + esc(t('fixed')) + '</span> ' + esc(locName(a.locationId) + ' ' + rangeText(a.from, a.to)) + '</p>';
    });
    // 勤務不可曜日・例外日（優先: 例外日 → 毎週の曜日）
    if (isNg(me.id, d)) {
      html += '<p class="ng-note">❌ ' + esc(ex === 'ng' ? t('ngByException') : t('ngByWeekday', wdName(E.weekday(d)))) + '</p>' +
        (rec ? '<p class="muted small">' + esc(t('ngKeepsWish')) + '</p>' : '') +
        (editable ? '<div class="btn-row"><button type="button" class="btn btn-sm btn-primary" data-act="dayex" data-v="' + (ex === 'ng' ? 'clear' : 'ok') + '">' + esc(ex === 'ng' ? t('exClear') : t('exMakeOk')) + '</button></div>' : '');
      return html + '</section>';
    }
    if (ex === 'ok' && weeklyNg) html += '<p class="note small">' + esc(t('okByException', wdName(E.weekday(d)))) + ' <button type="button" class="link" data-act="dayex" data-v="clear">' + esc(t('exClear')) + '</button></p>';
    if (!rec) {
      html += '<p>' + esc(t('stUnanswered')) + '</p>';
    } else if (rec.status === 'unavailable') {
      html += '<p><span class="tag">' + esc(t('wish')) + '</span> ' + esc(t('stUnavailable')) + '</p>' +
        '<label class="lbl" for="reason">' + esc(t('reason')) + '</label>' +
        '<textarea id="reason" class="inp" rows="2" data-act="reason" placeholder="' + esc(t('reasonPlaceholder')) + '"' + (editable ? '' : ' disabled') + '>' + esc(rec.reason || '') + '</textarea>';
    } else {
      html += '<p class="muted small">' + esc(t('dayEditorHelp')) + '</p>';
      (rec.ranges || []).forEach(function (r, i) {
        html += '<div class="range-row">' +
          sel('', 'aria-label="' + esc(t('from')) + '" data-act="rng" data-i="' + i + '" data-k="from"' + (editable ? '' : ' disabled'), timeOptions(r.from, 0, FROM_MAX)) + '〜' +
          sel('', 'aria-label="' + esc(t('to')) + '" data-act="rng" data-i="' + i + '" data-k="to"' + (editable ? '' : ' disabled'), timeOptions(r.to, 30, TO_MAX)) +
          (editable ? '<button type="button" class="btn btn-sm btn-ghost" data-act="rngdel" data-i="' + i + '">' + esc(t('removeRange')) + '</button>' : '') +
          '</div>';
      });
      if ((rec.ranges || []).some(function (r) { return r.to <= r.from; })) html += '<p class="err">' + esc(t('errRange')) + '</p>';
      if (editable) html += '<div class="btn-row"><button type="button" class="btn btn-sm" data-act="rngadd">' + esc(t('addRange')) + '</button></div>';
    }
    if (editable && !weeklyNg && ex !== 'ng') html += '<p class="small"><button type="button" class="link" data-act="dayex" data-v="ng">' + esc(t('exMakeNg')) + '</button></p>';
    return html + '</section>';
  }

  function submitCard(me, p, sub) {
    var avail = 0, ng = 0;
    E.periodDates(p).forEach(function (d) {
      var r = availRec(me.id, d);
      if (isNg(me.id, d) || (r && r.status === 'unavailable')) ng++; else if (r) avail++;
    });
    var prof = S.profiles[me.id] || {};
    return '<section class="card"><h2 class="h2">' + esc(t('review')) + '</h2>' +
      '<p class="review"><span>' + esc(t('reviewAvail', avail)) + '</span><span>' + esc(t('reviewNg', ng)) + '</span></p>' +
      '<p class="muted small">' + esc(t('targetsSummary', targetText(prof))) + ' <button type="button" class="link" data-act="gosettings">' + esc(t('changeInSettings')) + '</button></p>' +
      '<button type="button" class="btn btn-primary btn-block" data-act="submit">' + esc(sub && sub.submittedAt ? t('resubmit') : t('submit')) + '</button></section>';
  }
  function targetText(prof) {
    function v(x) { return x == null || x === '' ? '—' : x; }
    return t('targetLine', v(prof.monthDays), v(prof.monthHours), v(prof.weekDays), v(prof.weekHours));
  }

  var NOTICE_TOP = 3;
  /*
   * 未読のお知らせの箱。新しい順に最大3件を1行ずつ（押すと中身が開く）。残りは「ほかN件を見る」で個人設定のお知らせへ
   * シフト希望のタブでは箱を1行に畳んでおく（希望のカレンダーが1画面目に見えるように）。押せば開く
   */
  function noticeBox(me, unread) {
    var list = unread.slice().sort(function (a, b) { return Date.parse(b.at) - Date.parse(a.at); });
    var boxOpen = ui.emp.noticeBoxOpen != null ? ui.emp.noticeBoxOpen : ui.emp.tab !== 'wish';
    var html = '<details class="notice-box"' + (boxOpen ? ' open' : '') + '><summary class="notice-box-head" data-act="noticebox">' +
      '<span class="notice-box-title">' + esc(t('noticeUnreadN', list.length)) + '</span>' +
      (boxOpen ? '' : '<span class="notice-mini-text muted">' + esc(list[0].text) + '</span>') + '</summary><ul class="notice-mini-list">';
    list.slice(0, NOTICE_TOP).forEach(function (m) {
      var open = ui.emp.noticeOpen === m.id;
      html += '<li><details class="notice-mini"' + (open ? ' open' : '') + '><summary data-act="noticeopen" data-v="' + esc(m.id) + '"><span class="notice-mini-text">' + esc(m.text) + '</span></summary>' +
        '<div class="notice-mini-body"><p class="notice-from">' + esc(t('noticeFrom', m.fromName, fmtDT(m.at))) + '</p><p class="notice-text">' + esc(m.text) + '</p>' + helpReply(me, m) +
        '<button type="button" class="btn btn-sm" data-act="msgread" data-id="' + m.id + '">' + esc(t('markRead')) + '</button></div></details></li>';
    });
    html += '</ul>';
    if (list.length > NOTICE_TOP) html += '<button type="button" class="btn btn-sm btn-ghost notice-more" data-act="etab" data-v="settings">' + esc(t('noticeMore', list.length - NOTICE_TOP)) + '</button>';
    return html + '</details>';
  }

  // ON/OFF スイッチ（role="switch"）
  function switchBtn(on, act, v, label) {
    return '<button type="button" class="switch' + (on ? ' on' : '') + '" role="switch" aria-checked="' + on + '" aria-label="' + esc(label) + '" data-act="' + act + '" data-v="' + esc(v) + '"><span class="knob" aria-hidden="true"></span></button>';
  }

  // ---------- 個人設定 ----------
  function settingsView(me) {
    var html = '';
    var prof = S.profiles[me.id] || {};
    // お知らせ
    var msgs = (S.messages || []).filter(function (m) { return m.to.indexOf(me.id) >= 0; });
    html += '<section class="card"><h2 class="h2">' + esc(t('notices')) + '</h2>';
    if (!msgs.length) html += '<p class="muted">' + esc(t('noNotices')) + '</p>';
    msgs.forEach(function (m) {
      var read = (m.readBy || {})[me.id];
      html += '<div class="shift-card' + (read ? '' : ' unread') + '"><p class="notice-from">' + esc(t('noticeFrom', m.fromName, fmtDT(m.at))) + (read ? '' : ' <span class="tag tag-draft">' + esc(t('unread')) + '</span>') + '</p>' +
        '<p class="notice-text">' + esc(m.text) + '</p>' + helpReply(me, m) + (read ? '' : '<button type="button" class="btn btn-sm" data-act="msgread" data-id="' + m.id + '">' + esc(t('markRead')) + '</button>') + '</div>';
    });
    html += '</section>';

    // シフトスタンプ設定（表示・非表示。マイスタンプの編集もここ）
    function row(key, color, name, time, extra) {
      var on = stampVisible(me, key);
      return '<li class="set-row' + (on ? '' : ' off') + '"><span class="set-color" style="' + colorVars(color) + '" aria-hidden="true"></span><span class="set-main"><strong>' + esc(name) + '</strong>' + (time ? '<span class="muted small tnum">' + esc(time) + '</span>' : '') + '</span>' + (extra || '') + switchBtn(on, 'stampvis', key, name) + '</li>';
    }
    html += '<section class="card" id="stampset"><h2 class="h2">' + esc(t('stampSettingsTitle')) + '</h2><p class="muted small">' + esc(t('stampSettingsHelp')) + '</p>' +
      '<p class="lbl">' + esc(t('stampsAdmin')) + '</p><ul class="list set-list">';
    St.enabledStamps(S).forEach(function (s) { html += row(s.id, s.color, stampName(s), rangeText(s.from, s.to)); });
    html += row('all', S.settings.allColor, t('stampAll'), t('stampAllNote'));
    html += row('custom', 'gray', t('stampCustom'), t('stampCustomHelp'));
    html += '</ul><p class="lbl" id="mystamps">' + esc(t('myStampsTitle')) + '</p><ul class="list set-list">';
    var mine = S.personalStamps[me.id] || [];
    for (var i = 0; i < St.PERSONAL_SLOTS; i++) {
      var p = mine[i];
      if (ui.emp.editStamp === i) { html += '<li>' + personalEditor(i) + '</li>'; continue; }
      if (p) html += row('p' + i, S.settings.personalColor, p.name, rangeText(p.from, p.to), '<button type="button" class="btn btn-sm btn-ghost" data-act="pedit" data-i="' + i + '">' + esc(t('edit2')) + '</button>');
      else html += '<li class="set-row"><span class="set-color" style="' + colorVars(S.settings.personalColor) + '" aria-hidden="true"></span><span class="set-main"><span class="muted">' + esc(t('stampEditTitle', i + 1) + '：' + t('stampEmpty')) + '</span></span><button type="button" class="btn btn-sm" data-act="pedit" data-i="' + i + '">' + esc(t('stampAdd')) + '</button></li>';
    }
    html += '</ul><p class="muted small">' + esc(t('stampSettingsNote')) + '</p></section>';

    // 勤務不可曜日（毎週）と、個別日付の例外
    var ngDays = prof.ngDays || [];
    html += '<section class="card" id="ngdays"><h2 class="h2">' + esc(t('ngDaysTitle')) + '</h2><p class="muted small">' + esc(t('ngDaysHelp')) + '</p><ul class="list set-list">' +
      WEEK_ORDER.map(function (w) {
        var on = ngDays.indexOf(w) >= 0;
        return '<li class="set-row"><span class="set-main"><strong>' + esc(t('weekdayLong')[(w + 6) % 7]) + '</strong><span class="small ' + (on ? 'warn' : 'muted') + '">' + esc(on ? t('ngOn') : t('ngOff')) + '</span></span>' + switchBtn(on, 'ngday', w, t('weekdayLong')[(w + 6) % 7] + ' ' + t('ngShort')) + '</li>';
      }).join('') + '</ul>';
    var exs = Object.keys(prof.dayExceptions || {}).filter(function (d) { return d >= S.today; }).sort();
    var exd = ui.emp.exDraft || (ui.emp.exDraft = { date: S.today, kind: 'ok' });
    html += '<h3 class="h3">' + esc(t('exTitle')) + '</h3><p class="muted small">' + esc(t('exHelp')) + '</p>';
    if (exs.length) html += '<ul class="list">' + exs.map(function (d) {
      var k = prof.dayExceptions[d];
      return '<li><span class="li-date">' + esc(fmtDate(d)) + '</span><span class="tag ' + (k === 'ng' ? 'tag-ng' : 'tag-fixed') + '">' + esc(k === 'ng' ? t('exNg') : t('exOk')) + '</span>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-act="exdel" data-v="' + d + '">' + esc(t('removeRange')) + '</button></li>';
    }).join('') + '</ul>';
    html += '<div class="range-row"><input class="inp inp-date" type="date" data-act="exdate" value="' + esc(exd.date) + '" min="' + esc(S.today) + '" aria-label="' + esc(t('date')) + '">' +
      '<div class="seg seg-sm">' + chip(exd.kind === 'ok', 'exkind', 'ok', esc(t('exOk'))) + chip(exd.kind === 'ng', 'exkind', 'ng', esc(t('exNg'))) + '</div>' +
      '<button type="button" class="btn btn-sm btn-primary" data-act="exadd">' + esc(t('exAdd')) + '</button></div></section>';

    // 希望の働き方（月・週）
    function num(key, label, max) {
      return '<label class="lbl">' + esc(label) + '<input class="inp" type="number" min="0" max="' + max + '" inputmode="numeric" data-act="prof" data-k="' + key + '" value="' + esc(prof[key] != null ? prof[key] : '') + '"></label>';
    }
    html += '<section class="card"><h2 class="h2">' + esc(t('targets')) + '</h2>' +
      '<h3 class="h3">' + esc(t('perMonth')) + '</h3><div class="grid2">' + num('monthDays', t('targetDays'), 31) + num('monthHours', t('targetHoursMonth'), 300) + '</div>' +
      '<h3 class="h3">' + esc(t('perWeek')) + '</h3><div class="grid2">' + num('weekDays', t('targetDaysWeek'), 7) + num('weekHours', t('targetHours'), 80) + '</div>' +
      '<p class="muted small">' + esc(t('targetHelp')) + '</p></section>';

    // ヘルプ（ほかの店舗）を受けるか（本人が決める。GM はこの設定に従ってヘルプを送る）
    var hp = prof.helpPref || 'ok';
    html += '<section class="card"><h2 class="h2">' + esc(t('helpPrefTitle')) + '</h2><p class="muted small">' + esc(t('helpPrefHelp')) + '</p>' +
      '<div class="seg seg-sm seg-wrap">' + chip(hp === 'ok', 'hpref', 'ok', esc(t('helpPrefOk'))) + chip(hp === 'limited', 'hpref', 'limited', esc(t('helpPrefLimited'))) + chip(hp === 'no', 'hpref', 'no', esc(t('helpPrefNo'))) + '</div>' +
      (hp === 'limited' ? '<div class="range-row"><span class="lbl-inline">' + esc(t('helpMaxLabel')) + '</span>' + sel('', 'data-act="hmax" aria-label="' + esc(t('helpMaxLabel')) + '"', [1, 2, 3, 4, 6, 8].map(function (n) { return '<option value="' + n + '"' + (n === (prof.helpMax || 2) ? ' selected' : '') + '>' + esc(t('timesPerMonth', n)) + '</option>'; }).join('')) + '</div>' : '') +
      '</section>';

    // 固定シフトの希望（申請 → GM が承認すると、シフト作成で先に入る）
    var myPats = (S.fixedPatterns || []).filter(function (x) { return x.userId === me.id; });
    var fq = prof.fixedRequest;
    var fd = ui.emp.fixedDraft || (ui.emp.fixedDraft = fq && fq.status === 'pending' ? { days: fq.days.slice(), from: fq.from, to: fq.to, note: fq.note || '' } : { days: [], from: 540, to: 840, note: '' });
    html += '<section class="card" id="fixedwish"><h2 class="h2">📌 ' + esc(t('fixedWishTitle')) + '</h2><p class="muted small">' + esc(t('fixedWishHelp')) + '</p>' +
      (myPats.length ? '<p>' + esc(t('fixedNow')) + '：' + myPats.map(function (x) { return '<span class="tag tag-fixedpat">' + esc(fixedText(x)) + '</span>'; }).join(' ') + '</p>' : '') +
      (fq ? '<p class="small"><span class="tag ' + (fq.status === 'approved' ? 'tag-fixed' : fq.status === 'rejected' ? '' : 'tag-draft') + '">' + esc(t('fixedStatus_' + fq.status)) + '</span> ' + esc(fixedText(fq)) + '</p>' : '') +
      '<div class="chips">' + WEEK_ORDER.map(function (w) {
        var on = fd.days.indexOf(w) >= 0;
        return '<button type="button" class="chip chip-sm' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-act="fqday" data-v="' + w + '">' + esc(wdName(w)) + '</button>';
      }).join('') + '</div><div class="range-row">' +
      sel('', 'data-act="fqf" aria-label="' + esc(t('from')) + '"', timeOptions(fd.from, 0, FROM_MAX)) + '〜' + sel('', 'data-act="fqt" aria-label="' + esc(t('to')) + '"', timeOptions(fd.to, 30, TO_MAX)) + '</div>' +
      '<label class="lbl" for="fqnote">' + esc(t('helpNote')) + '</label><textarea id="fqnote" class="inp" rows="2" data-act="fqnote" placeholder="' + esc(t('fixedNotePh')) + '">' + esc(fd.note) + '</textarea>' +
      (fd.to <= fd.from ? '<p class="err">' + esc(t('errRange')) + '</p>' : '') +
      '<div class="btn-row"><button type="button" class="btn btn-primary btn-sm" data-act="fqsend"' + (fd.days.length && fd.to > fd.from ? '' : ' disabled') + '>' + esc(fq && fq.status === 'pending' ? t('fixedResend') : t('fixedSend')) + '</button>' +
      (fq && fq.status === 'pending' ? '<button type="button" class="btn btn-ghost btn-sm" data-act="fqcancel">' + esc(t('fixedCancel')) + '</button>' : '') + '</div></section>';

    // 所属店舗（閲覧のみ）
    html += '<section class="card"><h2 class="h2">' + esc(t('homeStoreTitle')) + '</h2>' +
      '<p class="big">' + esc(locName(me.homeLocationId)) + '</p>' +
      (me.supportLocationIds.length ? '<p>' + esc(t('supportStores')) + '：' + esc(me.supportLocationIds.map(locName).join('、')) + '</p>' : '') +
      '<p class="note">🔒 ' + esc(t('homeStoreLocked')) + '</p></section>';
    return html;
  }

  function personalEditor(i) {
    var d = ui.emp.stampDraft;
    return '<div class="sub-panel" style="' + colorVars(S.settings.personalColor) + '"><p class="lbl">' + esc(t('stampEditTitle', i + 1)) + '</p>' +
      '<label class="lbl">' + esc(t('stampNameLabel')) + '<input class="inp" maxlength="12" data-act="pname" value="' + esc(d.name) + '"></label>' +
      '<div class="range-row">' + sel('', 'aria-label="' + esc(t('from')) + '" data-act="pfrom"', timeOptions(d.from, 0, FROM_MAX)) + '〜' +
      sel('', 'aria-label="' + esc(t('to')) + '" data-act="pto"', timeOptions(d.to, 30, TO_MAX)) + '</div>' +
      (d.to <= d.from ? '<p class="err">' + esc(t('errRange')) + '</p>' : '') +
      '<div class="btn-row"><button type="button" class="btn btn-sm btn-primary" data-act="psave"' + (d.to <= d.from ? ' disabled' : '') + '>' + esc(t('save')) + '</button>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-act="pcancel">' + esc(t('cancel')) + '</button>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-act="pclear">' + esc(t('stampDelete')) + '</button></div></div>';
  }
  // ---------- 今月のシフト（本人） ----------
  function breakLine(a) {
    var b = E.breakCheck(a);
    var planned = (a.breaks || []).map(function (x) { return rangeText(x.from, x.to); }).join('、');
    var html = '<div class="break-box">' +
      '<div><span class="muted small">' + esc(t('breakRequired')) + '</span><strong>' + esc(b.required ? mins(b.required) : t('breakNone')) + '</strong></div>' +
      '<div><span class="muted small">' + esc(t('breakPlanned')) + '</span><strong>' + esc(planned || '—') + '</strong></div>' +
      '<div><span class="muted small">' + esc(t('laborExpected')) + '</span><strong>' + esc(mins(b.labor)) + '</strong></div></div>';
    if (!b.ok) html += '<p class="warn small">⚠ ' + esc(t('breakWarn_' + b.reason)) + '</p>';
    return html;
  }

  function mineView(me) {
    var ym = ui.emp.mineMonth || S.currentMonth;
    ui.emp.mineMonth = ym;
    var list = myAssignments(me.id, ym, true);
    var byDate = {};
    list.forEach(function (a) { (byDate[a.date] = byDate[a.date] || []).push(a); });
    var html = '<section class="card"><h1 class="h1">' + esc(t('tabMine')) + '</h1>';
    html += monthGrid(ym, function (d) {
      var items = byDate[d] || [];
      var pub = items.filter(function (a) { return a.status === 'published'; });
      var draft = items.length && !pub.length;
      return '<button type="button" class="day' + (pub.length ? ' has-shift' : draft ? ' has-draft' : '') + (ui.emp.mineDay === d ? ' sel' : '') + (d === S.today ? ' today' : '') + '" data-act="mineday" data-d="' + d + '"' +
        ' aria-label="' + esc(fmtDate(d) + (items.length ? '：' + items.map(function (a) { return rangeText(a.from, a.to); }).join('、') : '')) + '">' +
        '<span class="dn">' + Number(d.slice(8)) + '</span>' +
        (items.length ? '<span class="fx">' + esc(E.splitTime(items[0].from).text) + '</span><span class="fx2">' + esc(tm(items[0].to)) + '</span>' : '') + '</button>';
    }, { act: 'minemonth', canPrev: ym > S.currentMonth, canNext: ym < periodMonth() });
    var total = list.filter(function (a) { return a.status === 'published'; }).reduce(function (s, a) { return s + E.breakCheck(a).labor; }, 0);
    html += '<p class="muted">' + esc(t('mineTotal', list.filter(function (a) { return a.status === 'published'; }).length, mins(total))) + '</p></section>';

    var day = ui.emp.mineDay && ui.emp.mineDay.slice(0, 7) === ym ? ui.emp.mineDay : null;
    var show = day ? (byDate[day] || []) : list;
    html += '<section class="card"><h2 class="h2">' + esc(day ? fmtDate(day) : t('mineList')) + '</h2>';
    if (!show.length) html += '<p class="muted">' + esc(day ? t('mineNoShiftDay') : t('noShifts')) + '</p>';
    show.forEach(function (a) {
      html += '<div class="shift-card' + (a.status === 'draft' ? ' draft' : '') + '"><div class="row-between"><strong class="tnum">' + esc((day ? '' : fmtDate(a.date) + '  ') + rangeText(a.from, a.to)) + '</strong>' +
        (a.status === 'draft' ? '<span class="tag tag-draft">' + esc(t('notFixed')) + '</span>' : '<span class="tag tag-fixed">' + esc(t('fixed')) + '</span>') + '</div>' +
        '<p class="muted small">' + esc(locName(a.locationId)) + '</p>' + breakLine(a) + '</div>';
    });
    html += '<p class="muted small">' + esc(t('breakNote')) + '</p></section>';
    return html;
  }

  // ---------- 所属店舗全体のシフト ----------
  function staffStoreView(me) {
    var locs = [me.homeLocationId].concat(me.supportLocationIds);
    var loc = ui.emp.storeLoc && locs.indexOf(ui.emp.storeLoc) >= 0 ? ui.emp.storeLoc : me.homeLocationId;
    ui.emp.storeLoc = loc;
    var d = ui.emp.storeDate || S.today;
    ui.emp.storeDate = d;
    var mode = ui.emp.storeMode;
    var html = '<section class="card"><h1 class="h1">' + esc(t('tabStore')) + '</h1><div class="toolbar-row">' +
      (locs.length > 1 ? sel('', 'data-act="sloc" aria-label="' + esc(t('store')) + '"', locs.map(function (l) { return '<option value="' + l + '"' + (l === loc ? ' selected' : '') + '>' + esc(locName(l)) + '</option>'; }).join('')) : '<strong>' + esc(locName(loc)) + '</strong>') +
      '<div class="seg seg-sm">' + chip(mode === 'week', 'smode', 'week', esc(t('viewWeek'))) + chip(mode === 'day', 'smode', 'day', esc(t('viewDay'))) + '</div></div>' +
      navRow('snav', mode === 'week' ? weekLabel(d) : fmtDate(d, { year: 'numeric' }));
    // 公開済みの勤務だけ。名前と時間以外（連絡先・給与・在留資格など）は出さない
    var pubs = S.assignments.filter(function (a) { return a.locationId === loc && a.status === 'published'; });
    if (mode === 'week') html += weekTable(loc, E.weekDates(d), pubs, { readOnly: true, me: me.id });
    else html += dayBars(pubs, d, me.id);
    html += '<p class="muted small">' + esc(t('storePrivacy')) + '</p></section>';
    return html;
  }
  function weekLabel(d) { var w = E.weekDates(d); return fmtDate(w[0]) + ' 〜 ' + fmtDate(w[6]); }
  function navRow(act, label) {
    return '<div class="cal-head"><button type="button" class="round" data-act="' + act + '" data-v="-1" aria-label="' + esc(t('prev')) + '">‹</button>' +
      '<p class="cal-title">' + esc(label) + '</p>' +
      '<button type="button" class="round" data-act="' + act + '" data-v="1" aria-label="' + esc(t('next2')) + '">›</button></div>';
  }

  // 日表示の勤務バー（読み取り）
  function dayBars(list, d, highlight) {
    var rows = list.filter(function (a) { return E.onDayAxis(a, d); }).sort(function (a, b) { return E.onDayAxis(a, d).from - E.onDayAxis(b, d).from; });
    if (!rows.length) return '<p class="muted">' + esc(t('noAssignments')) + '</p>';
    return '<div class="scroll-x tl-box"><div class="tl">' + hourScale() + rows.map(function (a) { return tlRow(a, d, a.userId === highlight ? ' me' : ''); }).join('') + '</div></div>';
  }
  // 1時間ごとの目盛り（0〜23）。スマホでも24時間が横に動かさず入る幅に割る
  function hourScale() {
    var out = '';
    for (var hh = 0; hh < 24; hh++) out += '<span' + (hh % 6 ? '' : ' class="h6"') + '>' + hh + '</span>';
    return '<div class="tl-hours" aria-hidden="true">' + out + '</div>';
  }
  // 1人ぶん: 名前と時間は棒の上の行に書く（棒が短くても欠けない）
  function tlRow(a, d, cls) {
    var ax = E.onDayAxis(a, d);
    var brk = (a.breaks || []).map(function (b) {
      var bx = E.onDayAxis({ date: a.date, from: b.from, to: b.to }, d);
      if (!bx) return '';
      return '<span class="tl-break" style="left:' + ((bx.from - ax.from) / (ax.to - ax.from) * 100) + '%;width:' + ((bx.to - bx.from) / (ax.to - ax.from) * 100) + '%"></span>';
    }).join('');
    return '<div class="tl-row"><p class="tl-who"><strong>' + esc(userById(a.userId).name) + '</strong><span class="tnum">' + esc(a.date === d ? rangeText(a.from, a.to) : t('fromPrevDay', tm(a.from) + '〜' + tm(a.to - DAY))) + '</span></p>' + // 前の日の夜勤は「前日22:00〜07:00」
      '<div class="tl-track" aria-hidden="true"><span class="tl-bar' + (a.status === 'draft' ? ' draft' : '') + (cls || '') + '" style="left:' + (ax.from / DAY * 100) + '%;width:' + ((ax.to - ax.from) / DAY * 100) + '%">' + brk + '</span></div></div>';
  }

  /*
   * 週の表（行=従業員、列=日）。管理者は編集、従業員は閲覧
   * opts: { readOnly, me, withWish, loc }
   */
  function weekTable(loc, dates, list, opts) {
    var people = {};
    list.forEach(function (a) { if (dates.indexOf(a.date) >= 0) people[a.userId] = true; });
    var users;
    if (opts.readOnly) users = Object.keys(people).map(userById);
    else {
      var members = St.usersForLocation(S, loc);
      users = members.filter(function (u) {
        if (!ui.adm.onlyActive || people[u.id]) return true;
        return dates.some(function (d) { var r = availRec(u.id, d); return r && r.status !== 'unavailable'; });
      });
      // ヘルプで入っている他店舗のスタッフも行に出す
      Object.keys(people).forEach(function (id) { if (!members.some(function (u) { return u.id === id; })) users.push(userById(id)); });
    }
    users.sort(function (a, b) { return (people[b.id] ? 1 : 0) - (people[a.id] ? 1 : 0) || a.order - b.order; });
    var html = '<div class="scroll-x"><table class="wk"><thead><tr><th scope="col" class="wk-name">' + esc(t('staff')) + '</th>' +
      dates.map(function (d) {
        var oneop = !opts.readOnly && St.overridesOn(S, loc, d).some(function (o) { return o.count === 1; });
        return '<th scope="col"' + (d === S.today ? ' class="is-today"' : '') + '>' + esc(fmtDate(d)) + (oneop ? '<br><span class="tag tag-oneop">' + esc(t('oneop')) + '</span>' : '') + '</th>';
      }).join('') + '</tr>';
    if (!opts.readOnly) {
      // 帯ごとの不足（色だけに頼らず数字で）
      var stamps = St.enabledStamps(S);
      var all = S.assignments.filter(function (a) { return a.locationId === loc; });
      var covs = {};
      // 上の大きな数字と同じ数え方にする: どの帯も、その日の 0:00〜24:00 の中だけを見る（深夜帯は、その日の 0:00〜朝と 22:00〜24:00）。
      // まだ組んでいない日と、今日のもう過ぎた時間は入れない
      St.shortOf(S, loc, dates).days.forEach(function (x) {
        var cut = St.cutFor(x.date);
        covs[x.date] = x.made ? E.coverage(St.requirementsFor(S, loc, x.date), all, x.date).filter(function (q) { return q.from >= cut; }) : null;
      });
      stamps.forEach(function (s) {
        html += '<tr class="wk-band"><th scope="row" class="wk-name">' + esc(stampName(s)) + '</th>' + dates.map(function (d) {
          var r = E.bandShortage(covs[d], covs[d], s);
          if (!r.need) return '<td class="b-none">—</td>';
          // 配置／必要（いちばん足りない時間で）。足りなければ赤
          return '<td class="' + (r.short > 0 ? 'b-short' : 'b-ok') + '"><span class="bn">' + (r.need - Math.max(0, r.short)) + '/' + r.need + '</span>' + (r.short > 0 ? '<span class="bs">−' + r.short + '</span>' : '') + '</td>';
        }).join('') + '</tr>';
      });
    }
    html += '</thead><tbody>';
    if (!users.length) html += '<tr><td colspan="8" class="muted">' + esc(t('noAssignments')) + '</td></tr>';
    users.forEach(function (u) {
      var mine = opts.me === u.id;
      html += '<tr' + (mine ? ' class="wk-me"' : '') + '><th scope="row" class="wk-name">' + esc(u.name) + memberTag(u, loc) + '</th>';
      dates.forEach(function (d) {
        var items = list.filter(function (a) { return a.userId === u.id && a.date === d; });
        var inner = items.map(function (a) {
          var bc = E.breakCheck(a);
          return '<span class="wk-shift' + (a.status === 'draft' ? ' draft' : '') + '">' + (a.fixed ? '📌' : '') + esc(rangeText(a.from, a.to)) + (!bc.ok && !opts.readOnly ? ' ⚠' : '') + '</span>';
        }).join('');
        if (!opts.readOnly) {
          // ほかの店舗の勤務（店名は出さず「他店」とだけ。重なりを避けるために必要な情報）
          S.assignments.forEach(function (a) {
            if (a.userId === u.id && a.date === d && a.locationId !== loc) inner += '<span class="wk-other">' + esc(t('otherShort') + ' ' + rangeText(a.from, a.to)) + '</span>';
          });
          if (isNg(u.id, d)) inner += '<span class="wk-ng">❌ ' + esc(t('ngShort')) + '</span>';
          else if (ui.adm.showWish) {
            var rec = availRec(u.id, d);
            var marks = rec ? dayMarks(u, rec) : [];
            inner += '<span class="wk-wish">' + (marks.length ? marksHtml(marks) : '·') + '</span>';
          }
          var on = ui.adm.cell && ui.adm.cell.uid === u.id && ui.adm.cell.date === d;
          html += '<td class="wk-cell' + (on ? ' on' : '') + '"><button type="button" class="wk-btn" data-act="cell" data-uid="' + u.id + '" data-d="' + d + '" aria-label="' + esc(u.name + ' ' + fmtDate(d)) + '">' + inner + '</button></td>';
        } else html += '<td class="wk-cell">' + (inner || '') + '</td>';
      });
      html += '</tr>';
    });
    return html + '</tbody></table></div>';
  }

  // =====================================================================
  // 管理者
  // =====================================================================
  function myLocations(me) { return St.activeLocations(S).filter(function (l) { return me.locationIds.indexOf(l.id) >= 0; }); }
  // 店舗の選択（1店舗だけの店長には店名だけを出す）
  function storePicker(locs) {
    // 店舗の切り替えはメニューの下に1つだけ置く（各画面には出さない）
    void locs;
    return '';
    // eslint-disable-next-line no-unreachable
    if (locs.length === 1) return '<strong class="store-name">' + esc(locName(locs[0].id)) + '</strong>';
    // ブロックごとにまとめる
    var groups = {};
    locs.forEach(function (l) { var b = blockLabel(l); (groups[b] = groups[b] || []).push(l); });
    return sel('', 'data-act="loc" aria-label="' + esc(t('store')) + '"', Object.keys(groups).map(function (b) {
      return '<optgroup label="' + esc(b) + '">' + groups[b].map(function (l) { return '<option value="' + l.id + '"' + (l.id === ui.adm.loc ? ' selected' : '') + '>' + esc(locName(l.id)) + '</option>'; }).join('') + '</optgroup>';
    }).join(''));
  }
  // 所属以外の人の印: 応援（応援登録あり）／ヘルプ（ヘルプ依頼で入った人）
  function memberTag(u, loc, a) {
    if (u.homeLocationId === loc) return '';
    var isHelp = a ? a.help : !(u.supportLocationIds.indexOf(loc) >= 0);
    return isHelp ? ' <span class="tag tag-help">' + esc(t('helpTag')) + '</span>' : ' <span class="tag">' + esc(t('support')) + '</span>';
  }
  function adminView(me) {
    var locs = myLocations(me);
    // 選んでいた店舗が無くなっていたら（店舗を減らしたあとなど）、最初の店舗にする
    if (locs.length && !locs.some(function (l) { return l.id === ui.adm.loc; })) ui.adm.loc = locs[0].id;
    if (!locs.length) return '<section class="card"><p class="muted">' + esc(t('noStores')) + '</p></section>'; // 担当の店舗がすべて無効になったとき
    if (!ui.adm.date) ui.adm.date = S.today;
    var html = adminNav(me, locs);
    var sl = scopedLoc();
    html += '<div class="scope' + (sl ? ' scoped' : '') + '"' + (sl ? ' style="--store:' + storeColor(sl) + '"' : '') + '>';
    if (ui.adm.tab === 'tasks') html += tasksView(me);
    else if (ui.adm.tab === 'make') html += makeView(me, locs);
    else if (ui.adm.tab === 'shifts') html += shiftsView(me, locs);
    else if (ui.adm.tab === 'staff') html += staffView(me, locs);
    else if (ui.adm.tab === 'help') html += helpView(me, locs);
    else if (ui.adm.tab === 'stores') html += storesView();
    else if (ui.adm.tab === 'roles') html += rolesView();
    else if (ui.adm.tab === 'overview') html += overview(locs);
    else if (ui.adm.tab === 'tpl') html += tplEditor(me, locs);
    else if (ui.adm.tab === 'stamps') html += stampSettings();
    else if (ui.adm.tab === 'notify') html += notifySettings();
    else if (ui.adm.tab === 'testdata') html += testDataView();
    else if (ui.adm.tab === 'metrics') html += metricsView(locs);
    else if (ui.adm.tab === 'collect') html += collectSettings();
    else if (ui.adm.tab === 'gmset') html += gmSettings(me);
    else if (ui.adm.tab === 'subs') html += submissions(me);
    else html += history();
    return html + '</div>';
  }

  /*
   * 管理者のメニュー
   *   よく使う: タスク／シフト（作成・表）／提出・連絡／ヘルプ
   *   たまに使う: 「その他」から縦に開く（店舗・人・設定・記録にまとめる）
   *   店舗の切り替えはメニューのすぐ下（どの画面からでも1タップ）
   */
  function moreItems(me, locs) {
    var groups = [];
    var st = [];
    if (locs.length > 1) st.push({ id: 'overview', icon: 'overview', label: t('tabOverview') });
    if (me.role === 'corp') st.push({ id: 'stores', icon: 'store', label: t('tabStores') });
    if (canDo('templates')) st.push({ id: 'tpl', icon: 'tpl', label: t('tabTemplates') });
    if (st.length) groups.push({ label: t('grpStores'), items: st });
    var people = [{ id: 'staff', icon: 'staff', label: t('tabStaff') }];
    if (me.role === 'corp' && St.USE_AM) people.push({ id: 'roles', icon: 'roles', label: t('tabRoles') });
    groups.push({ label: t('grpPeople'), items: people });
    if (me.role === 'corp') {
      var set = [{ id: 'gmset', icon: 'settings', label: t('tabGmSet') }, { id: 'collect', icon: 'send', label: t('tabCollect') }, { id: 'stamps', icon: 'stamps', label: t('tabStamps') }, { id: 'notify', icon: 'notify', label: t('tabNotify') }];
      if (St.isTestEnv()) set.push({ id: 'testdata', icon: 'testdata', label: t('tabTestData') });
      groups.push({ label: t('grpSettings'), items: set });
    }
    groups.push({ label: t('grpRecords'), items: [{ id: 'metrics', icon: 'overview', label: t('tabMetrics') }, { id: 'hist', icon: 'hist', label: t('tabHistory') }] });
    return groups;
  }
  // 店舗ごとの色（見分けるための帯・点。文字の色には使わない）
  var STORE_COLORS = ['#3B7DB8', '#C98A1B', '#2F8F6B', '#8463B0', '#C2557A', '#5B8A8F', '#7D7F3A', '#8A6A52'];
  function storeColor(locId) {
    var i = S.locations.map(function (l) { return l.id; }).indexOf(locId);
    return STORE_COLORS[(i < 0 ? 0 : i) % STORE_COLORS.length];
  }
  /*
   * 今の画面が「1つの店舗の情報」か「全店舗（担当店舗）の情報」か
   *   1店舗: シフト作成・シフト表・提出・連絡、店舗を選んだあとのスタッフ、店舗の雛形（本部の雛形以外）
   *   それ以外: タスク・ヘルプ・店舗横断・マスター・設定・履歴など
   */
  function scopedLoc() {
    var A = ui.adm;
    if (['make', 'shifts', 'subs'].indexOf(A.tab) >= 0) return A.loc;
    if (A.tab === 'staff' && A.staffLoc && A.staffLoc !== 'inactive') return A.staffLoc;
    if (A.tab === 'tpl' && A.tplTarget && A.tplTarget !== 'hq') return A.tplTarget;
    return null;
  }
  // どの画面でも、上の帯で直近の空きが目に入るようにする（「空き 今日2・3日9・7日21時間」）
  function nearLine(get) {
    var any = St.NEAR.some(function (n) { return get(n).short || get(n).unmade; });
    if (!any) return '<span class="near-line is-ok">' + esc(t('nearLineOk')) + '</span>';
    return '<span class="near-line">' + esc(t('nearLine')) + St.NEAR.map(function (n) { var x = get(n); return ' <span class="' + (x.short || x.unmade ? 'nl-gap' : '') + '">' + esc(t('nearCol', n)) + ' <b class="tnum">' + esc(x.unmade ? t('nearUnmade') : fmtQ(x.short) + t('hoursUnit')) + '</b></span>'; }).join('') + '</span>';
  }
  // メニューの下の帯: いま触っている店舗（色・店名・切り替え）か、全店舗の画面か
  function ctxBar(me, locs) {
    var loc = scopedLoc();
    if (!loc) {
      return '<div class="ctx-bar ctx-all">' + icon('overview') + '<span class="ctx-main"><span class="ctx-label">' + esc(t('ctxViewing')) + '</span><strong>' +
        esc(me.role === 'corp' ? t('ctxAllStores', locs.length) : t('ctxMyStores', locs.length)) + '</strong>' + (ui.adm.tab === 'tasks' ? '' : nearLine(function (n) { return nearSum(locs, n); })) + '</span></div>';
    }
    var sel = locs.length === 1 ? '' : (function () {
      var groupsB = {};
      locs.forEach(function (l) { var b = blockLabel(l); (groupsB[b] = groupsB[b] || []).push(l); });
      return '<label class="ctx-switch"><span class="ctx-switch-text">' + esc(t('ctxSwitch')) + icon('chevron') + '</span><select id="storesel" class="ctx-select" data-act="loc" aria-label="' + esc(t('ctxSwitchAria')) + '">' + Object.keys(groupsB).map(function (b) {
        return '<optgroup label="' + esc(b) + '">' + groupsB[b].map(function (l) { return '<option value="' + l.id + '"' + (l.id === loc ? ' selected' : '') + '>' + esc(locName(l.id)) + '</option>'; }).join('') + '</optgroup>';
      }).join('') + '</select></label>';
    })();
    return '<div class="ctx-bar" style="--store:' + storeColor(loc) + '"><span class="store-dot" aria-hidden="true"></span><span class="ctx-main"><span class="ctx-label">' + esc(t('ctxEditing')) + '</span><strong class="ctx-name">' + esc(locName(loc)) + '</strong>' + nearLine(function (n) { return nearOf(loc)[n]; }) + '</span>' + sel + '</div>';
  }
  function adminNav(me, locs) {
    var tab = ui.adm.tab;
    var groups = moreItems(me, locs);
    var moreIds = [];
    groups.forEach(function (g) { g.items.forEach(function (x) { moreIds.push(x.id); }); });
    var inMore = moreIds.indexOf(tab) >= 0;
    var curMore = null;
    groups.forEach(function (g) { g.items.forEach(function (x) { if (x.id === tab) curMore = x; }); });
    var items = [
      { id: 'tasks', icon: 'tasks', label: t('tabTasks'), badge: tasksFor(me).length },
      { id: 'make', icon: 'shift', label: t('navShift'), act: 'shiftmenu', on: tab === 'make' || tab === 'shifts' || !!ui.adm.shiftOpen, expanded: !!ui.adm.shiftOpen },
      { id: 'subs', icon: 'send', label: t('navSubs') },
      // ヘルプ（二次募集の状況）は GM だけ。AM からの要請はなくした
      me.role === 'corp' ? { id: 'help', icon: 'help', label: t('tabHelp'), badge: (S.helpRequests || []).filter(helpOpen).length } : null,
      { id: 'more', icon: curMore ? curMore.icon : 'more', label: curMore ? curMore.label : t('navMore'), act: 'more', on: inMore || ui.adm.moreOpen, expanded: !!ui.adm.moreOpen }
    ];
    items = items.filter(Boolean);
    var html = '<div class="nav-wrap">' + iconNav(items, 'tab', ui.adm.shiftOpen ? null : tab, t('menu')); // 一覧を開いている間は「シフト」だけを選んだ見た目にする
    if (ui.adm.moreOpen) {
      html += '<div class="more-menu" role="menu">' + groups.map(function (g) {
        return '<p class="more-group">' + esc(g.label) + '</p>' + g.items.map(function (x) {
          return '<button type="button" role="menuitem" class="more-item' + (x.id === tab ? ' on' : '') + '" data-act="tab" data-v="' + x.id + '">' + icon(x.icon) + '<span>' + esc(x.label) + '</span></button>';
        }).join('');
      }).join('') + '</div>';
    }
    if (ui.adm.shiftOpen) html += shiftMenu(locs);
    html += ctxBar(me, locs) + '</div>';
    // シフトは「作成」と「表」を切り替える
    if (tab === 'make' || tab === 'shifts') html += '<div class="seg seg-2 sub-seg">' + chip(tab === 'make', 'tab', 'make', icon('tasks') + esc(t('tabMake'))) + chip(tab === 'shifts', 'tab', 'shifts', icon('shift') + esc(t('tabShifts'))) + '</div>';
    return html;
  }

  /*
   * 上のメニューの「シフト」を押すと開く、店舗の一覧（型の名前: アコーディオン）。押した店舗のシフトへ進む
   * 行の作りは最初の画面と同じ（今日・3日・7日の空き）なので、どの店を先に開くかがここでも分かる
   */
  function shiftMenu(locs) {
    return '<div class="more-menu store-menu"><div class="near-head"><span class="near-name muted small">' + esc(t('nearPick')) + '</span>' + St.NEAR.map(function (n) { return '<span class="near-h">' + esc(t('nearCol', n)) + '</span>'; }).join('') + '</div>' +
      byUrgency(locs).map(function (l) {
        return '<button type="button" class="near-row' + (scopedLoc() === l.id ? ' on' : '') + '" data-act="pickstore" data-v="' + l.id + '">' + nearCells(l.id, locName(l.id), storeColor(l.id)) + '</button>';
      }).join('') + '</div>';
  }

  // ---------- 直近の空き（今日・3日・7日） ----------
  var nearCache = { key: null, by: {} };
  function nearOf(loc) {
    var key = S.rev + '|' + Math.floor(St.now() / 60000);
    if (nearCache.key !== key) nearCache = { key: key, by: {} };
    return nearCache.by[loc] || (nearCache.by[loc] = St.nearTerm(S, loc));
  }
  function nearSum(locs, n) {
    var x = sumShort(locs.map(function (l) { return nearOf(l.id)[n]; }));
    x.unmade = locs.reduce(function (m, l) { return Math.max(m, nearOf(l.id)[n].unmade); }, 0);
    return x;
  }
  // 急ぐ順: 今日の空きが多い店 → 3日 → 7日
  function byUrgency(locs) {
    function v(l, n) { var x = nearOf(l.id)[n]; return x.short + x.unmade * 1000; }
    return locs.slice().sort(function (a, b) { return v(b, 1) - v(a, 1) || v(b, 3) - v(a, 3) || v(b, 7) - v(a, 7); });
  }
  function urgency(loc) {
    var x = nearOf(loc);
    var open = function (n) { return x[n].short || x[n].unmade; };
    return open(1) ? 'today' : open(3) ? 'soon' : open(7) ? 'week' : 'none';
  }
  // 1マス: 上に何%、下に何時間ぶん。色が濃いほど空いている（型の名前: ヒートマップ）
  function nearCell(x, n) {
    var pct0 = Number(pctNum(x)) || 0; // 出ている数字と同じ丸め方で色を決める（同じ「5%」なら同じ濃さ）
    var small = x.short && pctNum(x) === '<1'; // 「1%未満」は幅320でマスからはみ出すので小さくする
    var lv = x.unmade ? 'lv3' : !x.short ? 'lv0' : pct0 < 5 ? 'lv1' : pct0 < 12 ? 'lv2' : 'lv3';
    var body = x.unmade ? '<b>' + esc(t('nearUnmade')) + '</b><small>' + esc(t('nearDays', x.unmade)) + '</small>' :
      !x.short ? '<b>' + icon('check') + '</b><small>' + esc(t('nearFull')) + '</small>' :
        '<b' + (small ? ' class="is-long"' : '') + '>' + esc(pctText(x)) + '</b><small' + (fmtQ(x.short).length > 4 ? ' class="is-long"' : '') + '>' + esc(t('nearHours', fmtQ(x.short))) + '</small>';
    return '<span class="near-cell ' + lv + '"><span class="sr-only">' + esc(t('nearCol', n)) + ' </span>' + body + '</span>';
  }
  function nearCells(loc, name, color, sub) { // sub: { badge: 急ぎの札, text: 残りの仕事 }（最初の画面だけ）
    var x = nearOf(loc);
    return '<span class="near-name"><span class="store-dot" style="--store:' + color + '" aria-hidden="true"></span><span class="near-id"><span>' + esc(name) + '</span>' + (sub ? sub.badge : '') + '</span></span>' +
      St.NEAR.map(function (n) { return nearCell(x[n], n); }).join('') + (sub ? '<span class="near-sub">' + sub.text + '</span>' : '');
  }
  // 店舗に残っている仕事を1行で（最初の画面の店舗の行）
  function todoLine(me, loc, tasks) {
    // 下の「希望をまだ出していない人」と同じ人たちを数える（まだ回収を始めていない期間は入れない）
    var missing = gmTargets().chase.reduce(function (n, x) { return n + (x.loc === loc ? x.uids.length : 0); }, 0);
    var parts = tasks.filter(function (k) { return k.v === loc && k.short; }).map(function (k) { return k.short; });
    if (missing) parts.push(t('kMissing', missing));
    var u = urgency(loc);
    return { badge: '<span class="urg urg-' + u + '">' + esc(t('urg_' + u)) + '</span>', text: esc(parts.length ? t('nearTodo', parts.join(t('listSep'))) : t('nearTodoNone')) };
  }
  function nearDrafts() {
    var end = E.addDays(S.today, 6);
    var on = St.activeLocations(S).map(function (l) { return l.id; });
    return S.assignments.filter(function (a) { return a.status === 'draft' && a.date >= S.today && a.date <= end && on.indexOf(a.locationId) >= 0; });
  }
  // 見ている期間（今日・3日・7日）。選ぶまでは、空きのあるいちばん近い期間を出す
  function nearN(locs) {
    if (ui.adm.nearDays) return ui.adm.nearDays;
    return St.NEAR.filter(function (n) { var x = nearSum(locs, n); return x.short || x.unmade; })[0] || 7;
  }
  function dayWord(d) { return d === S.today ? t('todayWord') : d === E.addDays(S.today, 1) ? t('tomorrowWord') : fmtDate(d); }
  // もう募集を出している空きか（同じ店・同じ日・重なる時間で、募集中の要請がある）
  function askedGap(loc, g) {
    return (S.helpRequests || []).some(function (q) { return q.fromLoc === loc && q.date === g.date && q.from < g.to && g.from < q.to && helpRecruiting(q); });
  }
  // 最初の画面のいちばん上: 店舗ごとの緊急度・残りの仕事と、空いている時間の一覧
  function nearCard(me) {
    var locs = byUrgency(St.activeLocations(S));
    var n = nearN(locs);
    var tasks = tasksFor(me);
    var html = '<section class="card near-card" id="near"><h1 class="h1">' + esc(t('nearTitle')) + ' <small>' + esc(t('nearTitleSub')) + '</small></h1>' +
      '<div class="near-head"><span class="near-name muted small">' + esc(t('nearOrder')) + '</span>' + St.NEAR.map(function (k) {
        return '<button type="button" class="near-h' + (k === n ? ' on' : '') + '" aria-pressed="' + (k === n) + '" data-act="neardays" data-v="' + k + '">' + esc(t('nearCol', k)) + '</button>';
      }).join('') + '</div>' +
      '<div class="near-row near-total"><span class="near-name"><span>' + esc(t('nearAll')) + '</span></span>' + St.NEAR.map(function (k) { return nearCell(nearSum(locs, k), k); }).join('') + '</div>' +
      '<ul class="near-list">' + locs.map(function (l) {
        return '<li><button type="button" class="near-row" data-act="nearstore" data-v="' + l.id + '">' + nearCells(l.id, locName(l.id), storeColor(l.id), todoLine(me, l.id, tasks)) + '</button></li>';
      }).join('') + '</ul>';
    // 選んだ期間の空き。押すと、その時間に入れる人の一覧へ
    var gaps = [];
    locs.forEach(function (l) { nearOf(l.id)[n].gaps.forEach(function (g) { gaps.push({ loc: l.id, g: g }); }); });
    gaps.sort(function (a, b) { return a.g.date.localeCompare(b.g.date) || a.g.from - b.g.from; });
    var row = function (x) {
      return '<li><button type="button" class="gap-row" data-act="neargap" data-loc="' + x.loc + '" data-d="' + x.g.date + '" data-f="' + x.g.from + '" data-t="' + x.g.to + '"><span class="gap-when tnum"><strong>' + esc(dayWord(x.g.date)) + '</strong> ' + esc(rangeText(x.g.from, x.g.to)) + '</span>' +
        '<span class="gap-store"><span class="store-dot" style="--store:' + storeColor(x.loc) + '" aria-hidden="true"></span>' + esc(locName(x.loc)) + '</span><span class="gap-n">' + esc(t('gapPeople', x.g.count)) + '</span>' + icon('chevron', 'frow-go') + '</button></li>';
    };
    // まだ組んでいない日がある店。押すと、その週の仮シフトを組む画面へ（空きの時間には混ざっていないので、先に別に出す）
    var blank = locs.filter(function (l) { return nearOf(l.id)[n].unmade; });
    if (blank.length) {
      html += '<h2 class="h3">' + esc(t('nearBlankTitle')) + '</h2><ul class="gap-list">' + blank.map(function (l) {
        var ds = nearOf(l.id)[n].unmadeDates;
        return '<li><button type="button" class="gap-row" data-act="nearblank" data-v="' + l.id + '" data-d="' + ds[0] + '"><span class="gap-when"><strong>' + esc(t('nearBlankFrom', dayWord(ds[0]))) + '</strong> ' + esc(t('nearDays', ds.length)) + '</span>' +
          '<span class="gap-store"><span class="store-dot" style="--store:' + storeColor(l.id) + '" aria-hidden="true"></span>' + esc(locName(l.id)) + '</span><span class="gap-n">' + esc(t('nearBlankGo')) + '</span>' + icon('chevron', 'frow-go') + '</button></li>';
      }).join('') + '</ul>';
    }
    if (gaps.length || !blank.length || ui.adm.nearResult) html += '<h2 class="h3">' + esc(t('nearGapsTitle', t('nearColLong', n), gaps.length)) + '</h2>';
    if (ui.adm.nearResult) html += '<p class="result-line">' + esc(ui.adm.nearResult) + '</p>';
    // 埋めたあとの未公開（7日ぶん）。来週分は店舗の画面で公開するので、直近の分はここから公開できるようにする
    var drafts = nearDrafts().length;
    var pub = drafts ? '<button type="button" class="btn btn-block' + (gaps.length ? '' : ' btn-primary') + '" data-act="nearpublish">' + esc(t('nearPublish', drafts)) + '</button>' : '';
    if (!gaps.length) return html + (blank.length ? '' : '<p class="ok-line">' + esc(t('nearNoGaps', t('nearColLong', n))) + '</p>') + pub + '</section>';
    html += '<ul class="gap-list">' + gaps.slice(0, 4).map(row).join('') + '</ul>' +
      (gaps.length > 4 ? '<details data-keep="neargaps"' + (keepOpen('neargaps') ? ' open' : '') + '><summary>' + esc(t('nearMore', gaps.length - 4)) + '</summary><ul class="gap-list">' + gaps.slice(4).map(row).join('') + '</ul></details>' : '');
    var again = gaps.every(function (x) { return askedGap(x.loc, x.g); });
    return html + '<button type="button" class="btn btn-primary btn-block" data-act="nearask" data-v="' + n + '">' + esc(t(again ? 'nearAskAgain' : 'nearAsk', t('nearColLong', n), fmtQ(nearSum(locs, n).short))) + '</button>' + pub + '</section>';
  }

  // ---------- GM の個人設定（めったに変えないもの） ----------
  function gmSettings(me) {
    var locs = St.activeLocations(S);
    var cur = locs.every(function (l) { return l.wishUnit === locs[0].wishUnit; }) ? locs[0].wishUnit : null; // 以前のデータで店舗ごとに違うときは、どれも選ばれていない形で出す
    var unit = ui.adm.unitDraft || cur;
    var dirty = unit !== cur;
    return '<section class="card"><h1 class="h1">' + icon('settings') + ' ' + esc(t('tabGmSet')) + '</h1><p class="muted">' + esc(me.name) + '</p>' +
      '<h2 class="h2">' + esc(t('mkSetting')) + '</h2><p class="muted small">' + esc(t('gmUnitHelp', locs.length)) + '</p>' +
      '<div class="seg seg-sm">' + ['week', '2week', 'month'].map(function (u) { return chip(unit === u, 'unit', u, esc(unitLabel(u))); }).join('') + '</div>' +
      '<p class="muted small">' + esc(t('mkSettingHelp')) + '</p>' +
      '<div class="btn-row"><button type="button" class="btn btn-primary" data-act="unitapply"' + (dirty ? '' : ' disabled') + '>' + esc(t('apply')) + '</button>' +
      (dirty ? '<button type="button" class="btn btn-ghost" data-act="unitrevert">' + esc(t('tplRevert')) + '</button>' : '') + '</div></section>';
  }

  function locAssign(locId) { return S.assignments.filter(function (a) { return a.locationId === locId; }); }

  // ---------- シフト表（月・週・日） ----------
  function shiftsView(me, locs) {
    var v = ui.adm.view;
    var d = ui.adm.date;
    var label = v === 'month' ? ymLabel(d.slice(0, 7)) : v === 'week' ? weekLabel(d) : fmtDate(d, { year: 'numeric' });
    // 表示切替・店舗・日付は固定の位置に（切り替えても保持する）
    var html = '<div class="toolbar"><div class="toolbar-row">' +
      '<div class="seg seg-sm">' + chip(v === 'month', 'view', 'month', esc(t('viewMonth'))) + chip(v === 'week', 'view', 'week', esc(t('viewWeek'))) + chip(v === 'day', 'view', 'day', esc(t('viewDay'))) + '</div>' +
      storePicker(locs) +
      '<button type="button" class="btn btn-sm btn-ghost" data-act="today">' + esc(t('todayBtn')) + '</button>' +
      '<label class="check"><input type="checkbox" data-act="showwish"' + (ui.adm.showWish ? ' checked' : '') + '> ' + esc(t('showWish')) + '</label>' +
      '</div>' + navRow('anav', label) + '</div>';
    if (v === 'month') html += monthView();
    else if (v === 'week') html += weekView();
    else html += dayView();
    return html;
  }

  function monthView() {
    var loc = ui.adm.loc;
    var ym = ui.adm.date.slice(0, 7);
    var all = locAssign(loc);
    var staff = St.usersForLocation(S, loc);
    var sum = St.shortOf(S, loc, E.monthDates(ym));
    var grid = monthGrid(ym, function (d) {
      var x = sum.days.filter(function (y) { return y.date === d; })[0];
      var q = x.short;
      var people = {};
      all.forEach(function (a) { if (a.date === d) people[a.userId] = true; });
      var drafts = all.filter(function (a) { return a.date === d && a.status === 'draft'; }).length;
      var wishes = staff.filter(function (u) { var r = availRec(u.id, d); return r && r.status !== 'unavailable'; }).length;
      return '<button type="button" class="day mday ' + (!x.made ? 'm-none' : q ? 'm-short' : 'm-ok') + (d === S.today ? ' today' : '') + '" data-act="openday" data-d="' + d + '" aria-label="' + esc(fmtDate(d) + '：' + (!x.made ? t('fillNone') : q ? t('shortHours', fmtQ(q)) : t('ok'))) + '">' +
        '<span class="dn">' + Number(d.slice(8)) + '</span>' +
        '<span class="m1">' + (!x.made ? '—' : q ? fmtQ(q) + 'h' : '✓') + '</span>' +
        '<span class="m2">' + esc(t('peopleShort', Object.keys(people).length)) + '</span>' +
        (ui.adm.showWish ? '<span class="m3">' + esc(t('wishShort', wishes)) + '</span>' : '') +
        (drafts ? '<span class="m4">' + esc(t('unpublished')) + '</span>' : '') +
        (St.overridesOn(S, loc, d).some(function (o) { return o.count === 1; }) ? '<span class="m5">' + esc(t('oneop')) + '</span>' : '') + '</button>';
    });
    return '<section class="card">' + fillMade(sum) + fromNow(E.monthDates(ym)) + grid +
      '<p class="legend small">' + esc(t('monthLegend')) + '</p>' +
      '<div class="btn-row"><button type="button" class="btn btn-primary" data-act="publish" data-v="month"' + permDis('publish') + '>' + esc(t('publishMonth', ymLabel(ym))) + '</button></div></section>';
  }

  // 今日が入っている表では、今日の数え方を一言そえる
  function fromNow(dates) { return dates.indexOf(S.today) >= 0 ? '<p class="muted small">' + esc(t('todayFromNow')) + '</p>' : ''; }
  function weekView() {
    var loc = ui.adm.loc;
    var dates = E.weekDates(ui.adm.date);
    var html = '<section class="card">' + fillMade(St.shortOf(S, loc, dates)) + fromNow(dates) + '<div class="row-between"><h2 class="h2">' + esc(t('weekTitle')) + '</h2>' +
      '<label class="check"><input type="checkbox" data-act="onlyactive"' + (ui.adm.onlyActive ? ' checked' : '') + '> ' + esc(t('onlyActive')) + '</label></div>' +
      '<p class="small muted">' + esc(t('weekHelp')) + '</p>' +
      weekTable(loc, dates, locAssign(loc), { readOnly: false }) +
      '<p class="legend small">' + esc(t('weekLegend')) + '</p>' +
      '<div class="btn-row"><button type="button" class="btn" data-act="autoweek">' + esc(t('autoFillWeek')) + '</button>' +
      '<button type="button" class="btn btn-primary" data-act="publish" data-v="week"' + permDis('publish') + '>' + esc(t('publishWeek')) + '</button></div></section>';
    if (ui.adm.cell) html += cellPanel(loc);
    return html;
  }

  // 週の表で押したマス（1人×1日）の編集
  function cellPanel(loc) {
    var c = ui.adm.cell;
    var u = userById(c.uid);
    var rec = availRec(u.id, c.date);
    var items = S.assignments.filter(function (a) { return a.userId === u.id && a.date === c.date; });
    var html = '<section class="card cand" id="cellpanel"><div class="row-between"><h2 class="h2">' + esc(u.name + '・' + fmtDate(c.date)) + '</h2>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-act="cellclose">' + esc(t('close')) + '</button></div>' +
      (ui.adm.showWish ? '<p><span class="tag">' + esc(t('wish')) + '</span> ' + esc(!rec ? t('stUnanswered') : rec.status === 'unavailable' ? t('stUnavailable') + (rec.reason ? '（' + rec.reason + '）' : '') :
        rec.ranges.map(function (r) { return rangeText(r.from, r.to); }).join('、')) + '</p>' : '<p class="muted small">' + esc(t('wishHidden')) + '</p>') +
      (isNg(u.id, c.date) ? '<p class="ng-note">❌ ' + esc(t('ngAdminNote', u.name)) + '</p>' : '') +
      '<p class="muted small">' + esc(t('targetsSummary', targetText(S.profiles[u.id] || {}))) + '・' + esc(t('weekHours', Math.round(E.minutesFor(S.assignments, u.id, E.weekDates(c.date)) / 6) / 10)) + '</p>';
    items.forEach(function (a) {
      if (a.locationId !== loc && currentUser().role !== 'corp') {
        // 店長には、ほかの店舗の勤務は時間だけを見せる
        html += '<div class="shift-card other"><strong class="tnum">' + esc(rangeText(a.from, a.to)) + '</strong> <span class="muted small">' + esc(t('otherStoreShift')) + '</span></div>';
        return;
      }
      html += '<div class="shift-card' + (a.status === 'draft' ? ' draft' : '') + '"><div class="row-between"><strong class="tnum">' + esc(rangeText(a.from, a.to)) + '</strong><span class="muted small">' + esc(locName(a.locationId)) + '</span>' +
        (a.status === 'draft' ? '<span class="tag tag-draft">' + esc(t('unpublished')) + '</span>' : '<span class="tag tag-fixed">' + esc(t('fixed')) + '</span>') + '</div>' +
        breakLine(a) +
        (a.locationId === loc ? '<div class="btn-row"><button type="button" class="btn btn-sm btn-ghost" data-act="autobreak" data-id="' + a.id + '">' + esc(t('breakAuto')) + '</button>' +
          '<button type="button" class="btn btn-sm btn-ghost" data-act="unassign" data-id="' + a.id + '">' + esc(t('remove')) + '</button>' +
          '<button type="button" class="btn btn-sm btn-ghost" data-act="openday" data-d="' + a.date + '">' + esc(t('openDayDetail')) + '</button></div>' : '') + '</div>';
    });
    // 帯スタンプで配置
    html += '<p class="lbl">' + esc(t('assignByBand')) + '</p><div class="stamps">';
    St.enabledStamps(S).forEach(function (s) { html += quickAssign(u, c.date, loc, s.from, s.to, stampName(s)); });
    html += '</div><p class="lbl">' + esc(t('assignCustom')) + '</p><div class="range-row">' +
      sel('', 'aria-label="' + esc(t('from')) + '" data-act="cellf"', timeOptions(ui.adm.cellRange.from, 0, FROM_MAX)) + '〜' +
      sel('', 'aria-label="' + esc(t('to')) + '" data-act="cellt"', timeOptions(ui.adm.cellRange.to, 30, TO_MAX)) + '</div><div class="stamps">' +
      quickAssign(u, c.date, loc, ui.adm.cellRange.from, ui.adm.cellRange.to, t('assign')) + '</div>';
    return html + '</section>';
  }
  function quickAssign(u, date, loc, from, to, label) {
    if (to <= from) return '<p class="err">' + esc(t('errRange')) + '</p>';
    var probe = { id: '__p', userId: u.id, date: date, from: from, to: to };
    var conflict = E.conflictsFor(S.assignments, probe).length > 0;
    var st = E.availabilityFor(S.availability, u.id, date, from, to, NG());
    // 重複はハード制約（押せない）。勤務不可は警告して確認すれば配置できる（希望提出の制限で、割当の禁止ではない）
    var blocked = conflict;
    var ngNote = st === 'unavailable' ? (isNg(u.id, date) ? t('exNgDay') : t('exUnavailable')) : '';
    var note = conflict ? t('exConflict') : ngNote || (st === 'outside' ? t('warnOutside') : st === 'unanswered' ? t('warnUnanswered') : statusLabel(st));
    return '<button type="button" class="stamp' + (blocked ? ' is-blocked' : st === 'unavailable' ? ' is-ng' : st === 'outside' || st === 'unanswered' ? ' is-warn' : ' is-fit') + '" data-act="qassign" data-uid="' + u.id + '" data-f="' + from + '" data-t="' + to + '"' + (blocked ? ' disabled' : '') + '>' +
      '<span class="stamp-name">' + esc(label) + '</span><span class="stamp-time">' + esc(rangeText(from, to)) + '</span><span class="stamp-time">' + esc(note) + '</span></button>';
  }

  function dayView() {
    var loc = ui.adm.loc;
    var d = ui.adm.date;
    var req = St.requirementsFor(S, loc, d);
    var all = locAssign(loc);
    var slots = E.coverage(req, all, d);
    var day = St.shortOf(S, loc, [d]).days[0];
    var gaps = day.gaps; // 今日は、もう過ぎた時間を出さない
    var overs = E.overages(req, all, d);
    var dayList = all.filter(function (a) { return E.onDayAxis(a, d); })
      .sort(function (a, b) { return (a.date === d ? 1 : 0) - (b.date === d ? 1 : 0) || a.from - b.from; });

    var html = '<section class="card">' + fillMade(St.shortOf(S, loc, [d])) + fromNow([d]) + timeline(slots, dayList, d, loc, day.made ? St.cutFor(d) : DAY) +
      '<div class="btn-row">' +
      '<button type="button" class="btn" data-act="auto">' + esc(t('autoFill')) + '</button>' +
      '<button type="button" class="btn" data-act="copyweek">' + esc(t('copyLastWeek')) + '</button>' +
      '<button type="button" class="btn btn-primary" data-act="publish" data-v="day"' + permDis('publish') + '>' + esc(t('publishDay')) + '</button></div></section>';

    html += '<section class="card"><h2 class="h2">' + esc(t(day.made ? 'shortages' : 'needHours')) + '</h2>';
    if (!day.made) html += '<p class="muted small">' + esc(t('needHoursHelp')) + '</p>';
    if (!gaps.length) html += '<p class="ok-line">' + esc(t('noShortage')) + '</p>';
    else {
      html += '<ul class="list">' + gaps.map(function (g) {
        var on = ui.adm.gap && !ui.adm.replacing && ui.adm.gap.key === g.from + '-' + g.to;
        return '<li class="gap"><span class="gap-time tnum">' + esc(rangeText(g.from, g.to)) + '</span><span class="' + (day.made ? 'gap-n' : 'muted small') + '">' + esc(t(day.made ? 'shortLabel' : 'needLabel', g.count)) + '</span>' +
          '<button type="button" class="btn btn-sm' + (on ? ' btn-primary' : '') + '" aria-expanded="' + !!on + '" data-act="gap" data-f="' + g.from + '" data-t="' + g.to + '">' + esc(t('showCandidates')) + '</button></li>';
      }).join('') + '</ul>';
    }
    if (overs.length) {
      html += '<h3 class="h3">' + esc(t('overages')) + '</h3><ul class="list">' + overs.map(function (o) {
        return '<li><span class="tnum">' + esc(rangeText(o.from, o.to)) + '</span><span class="over-n">' + esc(t('overLabel', o.count)) + '</span></li>';
      }).join('') + '</ul>';
    }
    // 候補がいなければ、この日の空きをそのままほかの店のスタッフに募集する（GM の判断だけで出せる。もう一度も同じボタン）
    if (gaps.length && d >= S.today && day.made && currentUser().role === 'corp') {
      var again = gaps.every(function (g) { return askedGap(loc, { date: d, from: g.from, to: g.to }); });
      html += (ui.adm.dayResult && ui.adm.dayResult.key === loc + d ? '<p class="result-line">' + esc(ui.adm.dayResult.text) + '</p>' : '') +
        '<button type="button" class="btn btn-block" data-act="dayask" data-d="' + d + '">' + esc(t(again ? 'dayAskAgain' : 'dayAsk')) + '</button>';
    }
    html += '</section>';
    if (ui.adm.gap) html += candidatePanel(loc, d);
    html += overrideEditor(loc, d);

    html += '<section class="card"><h2 class="h2">' + esc(t('assignments')) + '</h2>';
    if (!dayList.length) html += '<p class="muted">' + esc(t('noAssignments')) + '</p>';
    dayList.forEach(function (a) {
      var u = userById(a.userId);
      var fromPrev = a.date !== d;
      if (ui.adm.editing === a.id) {
        var ed = ui.adm.editDraft;
        html += '<div class="shift-card"><strong>' + esc(u.name) + '</strong><div class="range-row"><span class="lbl-inline">' + esc(t('shiftTime')) + '</span>' +
          sel('', 'data-act="editf" aria-label="' + esc(t('from')) + '"', timeOptions(ed.from, 0, FROM_MAX)) + '〜' + sel('', 'data-act="editt" aria-label="' + esc(t('to')) + '"', timeOptions(ed.to, 30, TO_MAX)) + '</div>' +
          '<div class="range-row"><span class="lbl-inline">' + esc(t('breakPlanned')) + '</span>' +
          sel('', 'data-act="editbf" aria-label="' + esc(t('breakStart')) + '"', timeOptions(ed.bfrom, ed.from, ed.to)) +
          sel('', 'data-act="editbl" aria-label="' + esc(t('breakLength')) + '"', [0, 15, 30, 45, 60, 75, 90].map(function (m) { return '<option value="' + m + '"' + (m === ed.blen ? ' selected' : '') + '>' + esc(m ? mins(m) : t('breakNoneShort')) + '</option>'; }).join('')) + '</div>' +
          '<p class="muted small">' + esc(t('breakRequired')) + ' ' + esc(mins(E.requiredBreak(ed.to - ed.from)) || '0') + '</p>' +
          '<div class="btn-row"><button type="button" class="btn btn-sm btn-primary" data-act="editsave" data-id="' + a.id + '">' + esc(t('save')) + '</button>' +
          '<button type="button" class="btn btn-sm btn-ghost" data-act="editcancel">' + esc(t('cancel')) + '</button></div></div>';
        return;
      }
      html += '<div class="shift-card' + (a.status === 'draft' ? ' draft' : '') + '"><div class="row-between"><strong>' + esc(u.name) + memberTag(u, loc, a) + '</strong>' +
        '<span class="tnum">' + esc((fromPrev ? fmtDate(a.date) + ' ' : '') + rangeText(a.from, a.to)) + '</span>' +
        (a.status === 'draft' ? '<span class="tag tag-draft">' + esc(t('unpublished')) + '</span>' : '<span class="tag tag-fixed">' + esc(t('fixed')) + '</span>') + '</div>' +
        breakLine(a) +
        (fromPrev ? '' : '<div class="btn-row tight">' +
          '<button type="button" class="btn btn-sm btn-ghost" data-act="edit" data-id="' + a.id + '">' + esc(t('edit')) + '</button>' +
          '<button type="button" class="btn btn-sm btn-ghost" data-act="replace" data-id="' + a.id + '">' + esc(t('replace')) + '</button>' +
          '<button type="button" class="btn btn-sm btn-ghost" data-act="unassign" data-id="' + a.id + '">' + esc(t('remove')) + '</button></div>') + '</div>';
    });
    return html + '</section>';
  }

  // openFrom: この時刻より前は「足りない」と出さない（今日のもう過ぎた時間。まだ組んでいない日は1日じゅう）
  function timeline(slots, list, d, loc, openFrom) {
    var lack = function (s) { return s.from >= (openFrom || 0) ? Math.max(0, s.need - s.have) : 0; };
    var cells = slots.map(function (s) {
      var cls = s.need === 0 && s.have === 0 ? 'c-none' : s.have < s.need ? (lack(s) ? 'c-short' : 'c-none') : s.have > s.need ? 'c-over' : 'c-ok';
      return '<span class="tl-c ' + cls + '" title="' + esc(rangeText(s.from, s.to) + ' ' + t('need') + s.need + ' / ' + t('have') + s.have) + '"></span>';
    }).join('');
    var bars = list.map(function (a) { return tlRow(a, d); }).join('');
    var nums = '';
    for (var h1 = 0; h1 < 24; h1++) {
      var worst = 0;
      for (var k = h1 * 4; k < h1 * 4 + 4; k++) worst = Math.max(worst, lack(slots[k]));
      nums += '<span class="tl-n' + (worst > 0 ? ' short' : '') + '">' + (worst > 0 ? '−' + worst : '') + '</span>';
    }
    // ワンオペ・人数変更の例外がある時間帯
    var ov = loc ? St.overridesOn(S, loc, d).map(function (o) {
      var ax = E.onDayAxis(o, d);
      return '<span class="tl-ov' + (o.count === 1 ? ' oneop' : '') + '" style="left:' + (ax.from / DAY * 100) + '%;width:' + ((ax.to - ax.from) / DAY * 100) + '%">' + esc(o.count === 1 ? t('oneop') : o.count === 0 ? t('ovClosed') : t('ovCount', o.count)) + '</span>';
    }).join('') : '';
    return '<div class="scroll-x tl-box"><div class="tl">' + hourScale() +
      (ov ? '<div class="tl-ovrow">' + ov + '</div>' : '') +
      '<div class="tl-strip" aria-hidden="true">' + cells + '</div>' +
      '<div class="tl-nums" aria-hidden="true">' + nums + '</div>' + bars + '</div></div>' +
      '<p class="legend small" aria-hidden="true">' + [['c-short', t('shortages')], ['c-ok', t('ok')], ['c-over', t('overages')], ['lg-draft', t('unpublished')], ['lg-break', t('breakPlanned')]].map(function (x) { return '<span class="lg-item"><span class="lg ' + x[0] + '"></span>' + esc(x[1]) + '</span>'; }).join('') + '</p>';
  }

  function candidatePanel(loc, d) {
    var g = ui.adm.gap;
    var others = S.assignments.filter(function (a) { return a.id !== ui.adm.replacing; });
    var ctx = { users: St.usersForLocation(S, loc), availability: S.availability, assignments: others, ngFn: NG() };
    var res = E.candidates(ctx, loc, d, g.from, g.to);
    var html = '<section class="card cand" id="cand"><h2 class="h2">' + esc(t('candidatesTitle', rangeText(g.from, g.to))) + '</h2>' +
      '<div class="range-row"><span class="lbl-inline">' + esc(t('assignRange')) + '</span>' +
      sel('', 'data-act="gapf" aria-label="' + esc(t('from')) + '"', timeOptions(g.from, 0, FROM_MAX)) + '〜' +
      sel('', 'data-act="gapt" aria-label="' + esc(t('to')) + '"', timeOptions(g.to, 30, TO_MAX)) +
      '<button type="button" class="btn btn-sm btn-ghost" data-act="gapclose">' + esc(t('cancel')) + '</button></div>' +
      '<p class="muted small">' + esc(t('breakAutoNote', mins(E.requiredBreak(g.to - g.from)) || '0')) + '</p>';
    if (g.to <= g.from) return html + '<p class="err">' + esc(t('errRange')) + '</p></section>';
    function row(r) {
      var warn = r.status === 'outside' || r.status === 'unanswered';
      return '<li class="cand-row"><span class="li-name">' + esc(r.user.name) +
        ' <span class="tag">' + esc(r.home ? t('homeStore') : t('support')) + '</span>' +
        '</span>' +
        '<span class="cst cst-' + r.status + '">' + esc(statusLabel(r.status)) + '</span>' +
        '<span class="muted small">' + esc(t('weekHours', Math.round(r.weekMinutes / 6) / 10)) + '</span>' +
        '<button type="button" class="btn btn-sm ' + (warn ? 'btn-ghost' : 'btn-primary') + '" data-act="assign" data-uid="' + r.user.id + '">' + esc(t('assign')) + '</button></li>';
    }
    var fit = res.ok.filter(function (r) { return r.status === 'preferred' || r.status === 'available'; });
    var soft = res.ok.filter(function (r) { return r.status === 'outside' || r.status === 'unanswered'; });
    html += fit.length ? '<ul class="list">' + fit.map(row).join('') + '</ul>' : '<p class="muted">' + esc(t('noFit')) + '</p>';
    if (soft.length) html += '<details><summary>' + esc(t('softList')) + '（' + soft.length + '）</summary><ul class="list">' + soft.map(row).join('') + '</ul></details>';
    if (res.excluded.length) {
      html += '<details><summary>' + esc(t('excluded')) + '（' + res.excluded.length + '）</summary><ul class="list">' + res.excluded.map(function (r) {
        return '<li><span class="li-name">' + esc(r.user.name) + '</span><span class="muted small">' + esc(r.reason === 'conflict' ? t('exConflict') : t('exUnavailable')) + '</span></li>';
      }).join('') + '</ul></details>';
    }
    return html + '</section>';
  }

  // ---------- 店舗横断 ----------
  function overview(locs) {
    var start = ui.adm.overviewWeek || E.weekDates(S.today)[0];
    ui.adm.overviewWeek = start;
    var dates = E.weekDates(start);
    // ブロック別に絞り込み・まとめて表示
    var blocks = [];
    locs.forEach(function (l) { var b = l.block || t('noBlock'); if (blocks.indexOf(b) < 0) blocks.push(b); });
    var bf = ui.adm.blockFilter && blocks.indexOf(ui.adm.blockFilter) >= 0 ? ui.adm.blockFilter : 'all';
    locs = locs.filter(function (l) { return bf === 'all' || (l.block || t('noBlock')) === bf; });
    var html = '<section class="card"><div class="row-between"><h1 class="h1">' + esc(t('tabOverview')) + '</h1>' +
      '<label class="check"><input type="checkbox" data-act="onlyshort"' + (ui.adm.onlyShort ? ' checked' : '') + '> ' + esc(t('onlyShort')) + '</label></div>' +
      '<div class="chips">' + chip(bf === 'all', 'blockfilter', 'all', esc(t('allBlocks'))) + blocks.map(function (b) { return chip(bf === b, 'blockfilter', b, esc(b)); }).join('') + '</div>' +
      navRow('oweek', weekLabel(start)) + fromNow(dates) +
      '<div class="scroll-x"><table class="tbl"><thead><tr><th scope="col">' + esc(t('store')) + '</th>' +
      dates.map(function (d) { return '<th scope="col">' + esc(fmtDate(d)) + '</th>'; }).join('') + '</tr></thead><tbody>';
    var lastBlock = null;
    locs.forEach(function (l) {
      var bl = blockLabel(l);
      if (bl !== lastBlock) { html += '<tr class="block-row"><th colspan="8" scope="colgroup">' + esc(bl) + '</th></tr>'; lastBlock = bl; }
      html += '<tr><th scope="row">' + esc(locName(l.id)) + '</th>';
      dates.forEach(function (d) {
        var x = St.shortOf(S, l.id, [d]).days[0];
        var q = x.short;
        var drafts = S.assignments.filter(function (a) { return a.locationId === l.id && a.date === d && a.status === 'draft'; }).length;
        if (ui.adm.onlyShort && (!q || !x.made)) { html += '<td class="cell-dim">—</td>'; return; }
        html += '<td><button type="button" class="cellbtn ' + (!x.made ? 'is-none' : q ? 'is-short' : 'is-ok') + '" data-act="open" data-loc="' + l.id + '" data-d="' + d + '">' +
          '<span>' + esc(!x.made ? t('fillNoneShort') : q ? t('shortHours', fmtQ(q)) : t('ok')) + '</span>' +
          (drafts ? '<span class="small tag-draft">' + esc(t('unpublished')) + ' ' + drafts + '</span>' : '') + '</button></td>';
      });
      html += '</tr>';
    });
    return html + '</tbody></table></div></section>';
  }

  // ---------- 店舗の雛形 ----------
  function tplTargets(me, locs) {
    var list = me.role === 'corp' ? ['hq'] : [];
    return list.concat(locs.map(function (l) { return l.id; }));
  }
  function tplEditor(me, locs) {
    var targets = tplTargets(me, locs);
    var target = targets.indexOf(ui.adm.tplTarget) >= 0 ? ui.adm.tplTarget : targets[0];
    if (!ui.adm.tplDraft || ui.adm.tplDraft.target !== target) {
      ui.adm.tplDraft = { target: target, days: St.clone(S.templates[target].days), window: target === 'hq' ? null : St.clone(St.locationById(S, target).window) };
    }
    ui.adm.tplTarget = target;
    var draft = ui.adm.tplDraft;
    var w = ui.adm.tplDay;
    var cfg = draft.days[w];
    var stamps = St.enabledStamps(S);
    var changed = WEEK_ORDER.filter(function (x) { return JSON.stringify(draft.days[x]) !== JSON.stringify(S.templates[target].days[x]); });
    var winChanged = false; // 「全時間帯」は時間帯マスターの 0:00〜翌0:00 で固定（店舗ごとの募集範囲はやめた）

    var html = '<section class="card"><h1 class="h1">' + esc(t('tplTitle')) + '</h1><p class="muted small">' + esc(t('tplHelp')) + '</p>' +
      '<label class="lbl">' + esc(t('tplTarget')) + sel('', 'data-act="tpltargetsel"', targets.map(function (x) { return '<option value="' + x + '"' + (x === target ? ' selected' : '') + '>' + esc(locName(x)) + '</option>'; }).join('')) + '</label>';
    if (target !== 'hq') {
      var src = S.templates[target].copiedFrom;
      html += '<p class="muted small">' + esc(src ? t('tplCopiedFrom', locName(src)) : '') + '</p>' +
        '<div class="btn-row">' + (S.templates.hq ? '<button type="button" class="btn btn-sm" data-act="tplcopy" data-v="hq">' + esc(t('tplCopyHq')) + '</button>' : '') +
        sel('', 'data-act="tplcopysel" aria-label="' + esc(t('tplCopyOther')) + '"', '<option value="">' + esc(t('tplCopyOther')) + '</option>' + locs.filter(function (l) { return l.id !== target; }).map(function (l) { return '<option value="' + l.id + '">' + esc(locName(l.id)) + '</option>'; }).join('')) + '</div>' +
        '';
    }
    html += '</section>';

    // 曜日
    html += '<section class="card"><div class="chips" role="group" aria-label="' + esc(t('weekday')) + '">' + WEEK_ORDER.map(function (x) {
      return chip(x === w, 'tplday', x, esc(wdName(x)) + (changed.indexOf(x) >= 0 ? ' •' : ''));
    }).join('') + '</div>';
    html += '<h2 class="h2">' + esc(t('tplBandsTitle', wdName(w))) + '</h2>';
    stamps.forEach(function (s) {
      var c = (cfg.bands && cfg.bands[s.id]) || 0;
      html += '<div class="stepper-row"><span class="stp-name"><strong>' + esc(stampName(s)) + '</strong><span class="muted small">' + esc(rangeText(s.from, s.to)) + '</span></span>' +
        '<span class="stepper"><button type="button" class="round" data-act="tplband" data-id="' + s.id + '" data-v="-1" aria-label="' + esc(t('minus', stampName(s))) + '"' + (c <= 0 ? ' disabled' : '') + '>−</button>' +
        '<span class="stp-n" aria-live="polite">' + c + '</span>' +
        '<button type="button" class="round" data-act="tplband" data-id="' + s.id + '" data-v="1" aria-label="' + esc(t('plus', stampName(s))) + '">＋</button></span></div>';
    });
    html += '<h3 class="h3">' + esc(t('tplExtraTitle')) + '</h3><p class="muted small">' + esc(t('tplExtraHelp')) + '</p>';
    (cfg.extra || []).forEach(function (r, i) {
      html += '<div class="range-row">' + sel('', 'data-act="tplxf" data-i="' + i + '" aria-label="' + esc(t('from')) + '"', timeOptions(r.from, 0, FROM_MAX)) + '〜' +
        sel('', 'data-act="tplxt" data-i="' + i + '" aria-label="' + esc(t('to')) + '"', timeOptions(r.to, 30, TO_MAX)) +
        '<span class="stepper"><button type="button" class="round round-sm" data-act="tplxc" data-i="' + i + '" data-v="-1" aria-label="−"' + (r.count <= 1 ? ' disabled' : '') + '>−</button><span class="stp-n">+' + r.count + '</span>' +
        '<button type="button" class="round round-sm" data-act="tplxc" data-i="' + i + '" data-v="1" aria-label="＋">＋</button></span>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-act="tplxdel" data-i="' + i + '">' + esc(t('removeRange')) + '</button></div>';
      if (r.to <= r.from) html += '<p class="err">' + esc(t('errRange')) + '</p>';
    });
    html += '<button type="button" class="btn btn-sm" data-act="tplxadd">' + esc(t('addRow')) + '</button>';

    // プレビュー（この曜日の1時間ごとの必要人数）
    html += '<h3 class="h3">' + esc(t('tplPreview')) + '</h3>' + tplPreview(draft, w);

    html += '<p class="lbl">' + esc(t('tplCopyDay', wdName(w))) + '</p><div class="btn-row">' +
      '<button type="button" class="btn btn-sm" data-act="tplcopyday" data-v="weekdays">' + esc(t('toWeekdays')) + '</button>' +
      '<button type="button" class="btn btn-sm" data-act="tplcopyday" data-v="weekends">' + esc(t('toWeekends')) + '</button>' +
      '<button type="button" class="btn btn-sm" data-act="tplcopyday" data-v="all">' + esc(t('toAllDays')) + '</button></div></section>';

    // 保存
    var dirty = changed.length || winChanged;
    html += '<section class="card"><p class="' + (dirty ? 'warn' : 'muted') + '">' + esc(dirty ? t('tplDirty', changed.map(wdName).join('・') + (winChanged ? (changed.length ? '・' : '') + t('tplWindow') : '')) : t('tplClean')) + '</p>' +
      '<div class="btn-row"><button type="button" class="btn btn-primary" data-act="tplsave"' + (dirty ? '' : ' disabled') + '>' + esc(t('apply')) + '</button>' +
      '<button type="button" class="btn btn-ghost" data-act="tplrevert"' + (dirty ? '' : ' disabled') + '>' + esc(t('tplRevert')) + '</button></div>';
    // 一括適用（企業管理者）
    if (me.role === 'corp') {
      html += '<h3 class="h3">' + esc(t('tplApplyTitle')) + '</h3><p class="muted small">' + esc(t('tplApplyHelp')) + '</p><div class="chips">';
      locs.filter(function (l) { return l.id !== target; }).forEach(function (l) {
        var on = !!ui.adm.tplApply[l.id];
        html += chip(on, 'tplapplypick', l.id, (on ? '✓ ' : '') + esc(locName(l.id)));
      });
      var picked = Object.keys(ui.adm.tplApply).filter(function (k) { return ui.adm.tplApply[k] && k !== target; });
      html += '</div><button type="button" class="btn btn-sm" data-act="tplapply"' + (picked.length && !dirty ? '' : ' disabled') + '>' + esc(t('tplApplyBtn', picked.length)) + '</button>' +
        (dirty ? '<p class="muted small">' + esc(t('tplApplySaveFirst')) + '</p>' : '');
    }
    return html + '</section>' + (target !== 'hq' ? overrideEditor(target, null) : '');
  }
  function tplPreview(draft, w) {
    // その曜日の日付（来月の最初のその曜日）で組み立てる。前日の深夜帯の続きも含む
    var d = periodMonth() + '-01';
    while (E.weekday(d) !== w) d = E.addDays(d, 1);
    var req = E.buildRequirements({ days: draft.days }, St.enabledStamps(S), d);
    var cov = E.coverage(req, [], d);
    var max = 1;
    var hours = [];
    for (var hh = 0; hh < 24; hh++) { var n = cov[hh * 4].need; hours.push(n); if (n > max) max = n; }
    return '<div class="scroll-x"><div class="pv">' + hours.map(function (n, i) {
      return '<div class="pv-col" title="' + esc(i + ':00 ' + t('need') + n) + '"><span class="pv-n">' + (n || '') + '</span><span class="pv-bar" style="height:' + (n / max * 60) + 'px"></span><span class="pv-h">' + i + '</span></div>';
    }).join('') + '</div></div><p class="muted small">' + esc(t('tplPreviewHelp')) + '</p>';
  }

  // ---------- 時間帯スタンプの設定（企業管理者） ----------
  function stampSettings() {
    if (!ui.adm.stampsDraft) { ui.adm.stampsDraft = St.clone(S.settings.stamps); ui.adm.stampsExtra = { all: S.settings.allColor, personal: S.settings.personalColor }; }
    var list = ui.adm.stampsDraft;
    var ex = ui.adm.stampsExtra;
    function colorSel(act, cur, i) {
      return '<span class="color-pick">' + Object.keys(St.COLORS).filter(function (c) { return c !== 'red'; }).map(function (c) {
        var on = c === cur;
        return '<button type="button" class="swatch' + (on ? ' on' : '') + '" style="' + colorVars(c) + '" aria-pressed="' + on + '" aria-label="' + esc(t('color_' + c)) + '" data-act="' + act + '" data-v="' + c + '"' + (i != null ? ' data-i="' + i + '"' : '') + '></button>';
      }).join('') + '</span>';
    }
    var html = '<section class="card"><h1 class="h1">' + esc(t('tabStamps')) + '</h1><p class="muted small">' + esc(t('stampsHelp')) + '</p>';
    var invalid = false;
    list.forEach(function (s, i) {
      if (s.to <= s.from || !s.name.ja.trim()) invalid = true;
      html += '<div class="sub-panel"><label class="check"><input type="checkbox" data-act="stpon" data-i="' + i + '"' + (s.enabled ? ' checked' : '') + '> ' + esc(t('stampEnabled')) + '</label>' +
        '<div class="grid2"><label class="lbl">' + esc(t('stampNameLabel')) + '<input class="inp" maxlength="10" data-act="stpname" data-i="' + i + '" value="' + esc(s.name.ja) + '"></label>' +
        '<label class="lbl">' + esc(t('stampShortLabel')) + '<input class="inp" maxlength="2" data-act="stpshort" data-i="' + i + '" value="' + esc(s.short.ja) + '"></label></div>' +
        '<div class="range-row">' + sel('', 'data-act="stpf" data-i="' + i + '" aria-label="' + esc(t('from')) + '"', timeOptions(s.from, 0, FROM_MAX)) + '〜' +
        sel('', 'data-act="stpt" data-i="' + i + '" aria-label="' + esc(t('to')) + '"', timeOptions(s.to, 30, TO_MAX)) + '</div>' +
        '<div class="range-row"><span class="lbl-inline">' + esc(t('color')) + '</span>' + colorSel('stpcolor', s.color, i) + '</div></div>';
    });
    html += '<div class="sub-panel"><p class="lbl">' + esc(t('colorOthers')) + '</p>' +
      '<div class="range-row"><span class="lbl-inline stp-lbl">' + esc(t('stampAll')) + '</span>' + colorSel('allcolor', ex.all) + '</div>' +
      '<div class="range-row"><span class="lbl-inline stp-lbl">' + esc(t('stampsMineShort')) + '</span>' + colorSel('pcolor', ex.personal) + '</div>' +
      '<p class="muted small">' + esc(t('colorNgNote')) + '</p></div>';
    if (invalid) html += '<p class="err">' + esc(t('errRange')) + '</p>';
    return html + '<div class="btn-row"><button type="button" class="btn btn-primary" data-act="stpsave"' + (invalid ? ' disabled' : '') + '>' + esc(t('apply')) + '</button>' +
      '<button type="button" class="btn btn-ghost" data-act="stprevert">' + esc(t('tplRevert')) + '</button></div></section>';
  }

  // ---------- 提出状況・履歴 ----------
  // ---------- シフト作成（募集期間ごとの流れ） ----------
  function makePeriodOf(loc) {
    var l = St.locationById(S, loc);
    if (!ui.adm.makePeriod || ui.adm.makePeriod.unit !== l.wishUnit || ui.adm.makeLoc !== loc) {
      ui.adm.makePeriod = St.openPeriod(S, loc);
      ui.adm.makeLoc = loc;
    }
    return ui.adm.makePeriod;
  }
  function makeView(me, locs) {
    var loc = ui.adm.loc;
    var l = St.locationById(S, loc);
    var p = makePeriodOf(loc);
    var dates = E.periodDates(p);
    var deadline = St.deadlineOf(S, loc, p);
    var staff = S.users.filter(function (u) { return u.role === 'employee' && u.homeLocationId === loc; });
    var done = staff.filter(function (u) { var s = St.submissionFor(S, u.id, p); return s && s.submittedAt; });
    var inPeriod = locAssign(loc).filter(function (a) { return a.date >= p.start && a.date <= p.end; });
    var drafts = inPeriod.filter(function (a) { return a.status === 'draft'; });
    var breakIssues = inPeriod.filter(function (a) { return !E.breakCheck(a).ok; });

    // GM は全店舗まとめて組むコマンドへすぐ行ける
    var html = (me.role === 'corp' ? '<button type="button" class="btn btn-sm btn-ghost cmd-link" data-act="goallstores">' + icon('shift') + ' ' + esc(t('allLink')) + '</button>' : '') + '<div class="toolbar"><div class="toolbar-row">' +
      storePicker(locs) +
      '</div>' + navRow('mperiod', periodLabel(p)) + '</div>';

    // 1. まだ埋まっていない時間（いちばん上に大きく）→ 日ごと → 埋めるボタン
    var sum = St.shortOf(S, loc, dates);
    html += '<section class="card fill-card"><h2 class="h2">' + esc(t('fillStoreTitle', locName(loc))) + '</h2>';
    if (!sum.made) {
      html += '<p class="fill-none">' + esc(t('fillNone')) + '</p><p class="muted">' + esc(t('mkDraftHelp')) + '</p>' +
        '<button type="button" class="btn btn-primary btn-block" data-act="mkauto">' + esc(t('mkDraftBtn', locName(loc))) + '</button></section>';
    } else {
      html += fillBlock(sum, 'lg');
      // 日ごと。2週までは1日1行（何時に何人空いているか）、月はカレンダー
      html += '<h3 class="h3">' + esc(t('fillByDay')) + '</h3>' + (dates.length <= 14 ? dayRows(sum.days) : '<div class="cal">' + dateGrid(dates, function (d) {
        var x = sum.days.filter(function (y) { return y.date === d; })[0];
        var label = fmtDate(d) + '：' + (x.short ? t('shortHours', fmtQ(x.short)) : t('ok'));
        return '<button type="button" class="day mday ' + (x.short ? 'm-short' : 'm-ok') + '" data-act="openday" data-d="' + d + '" aria-label="' + esc(label) + '">' +
          '<span class="dn">' + (d.slice(8) === '01' || d === p.start ? Number(d.slice(5, 7)) + '/' : '') + Number(d.slice(8)) + '</span>' +
          '<span class="m1">' + (x.short ? fmtQ(x.short) + 'h' : '✓') + '</span></button>';
      }) + '</div><p class="legend small">' + esc(t('mkShortLegend')) + '</p>');
      if (sum.short) {
        // 希望が合う人がまだいるときだけ「入れる」。いなければ（全店舗の仮シフトで、もう入れてある）全店舗の画面の募集へ進む
        html += me.role === 'corp' ? (helpFillFor(loc, p).length ? '<button type="button" class="btn btn-primary btn-block" data-act="mkhelpfill">' + esc(t('mkHelpFill')) + '</button>' :
          '<button type="button" class="btn btn-primary btn-block" data-act="goallstores">' + esc(t('mkGoRecruit')) + '</button>') :
          '<p class="muted small">' + esc(t('mkGapsByGM')) + '</p>';
      }
      html += '<details class="how" data-keep="mkredo"' + (keepOpen('mkredo') ? ' open' : '') + '><summary>' + esc(t('mkRedo')) + '</summary>' +
        '<p class="muted small">' + esc(t('mkDraftHelp')) + ' ' + esc(t('mkDraftCapNote')) + '</p>' +
        '<label class="check"><input type="checkbox" data-act="mkclear"' + (ui.adm.mkClear ? ' checked' : '') + '> ' + esc(t('mkClearDrafts', drafts.length)) + '</label>' +
        '<div class="btn-row"><button type="button" class="btn" data-act="mkauto">' + esc(t('mkDraftBtn', locName(loc))) + '</button></div></details></section>';
    }

    // 2. 公開
    html += '<section class="card"><h2 class="h2">' + esc(t('mkPublish')) + '</h2>' +
      '<p>' + esc(drafts.length ? t('mkPublishInfo', drafts.length) : inPeriod.length ? t('mkPublished', inPeriod.length) : t('mkPublishNone')) + '</p>' +
      (sum.made && sum.short && drafts.length ? '<p class="muted small">' + esc(t('mkPublishShortWarn', fmtQ(sum.short))) + '</p>' : '') +
      '<button type="button" class="btn ' + (sum.short ? '' : 'btn-primary ') + 'btn-block" data-act="mkpublish"' + permDis('publish') + '' + (drafts.length ? '' : ' disabled') + '>' + esc(t('mkPublishBtn', locName(loc))) + '</button></section>';

    // 3. ふだんは開かなくてよい設定と確認。対応が要るもの（未提出・休憩）は、閉じたままでも札で分かるようにする
    var ct = St.collectionOf(S, p);
    var missing = E.isPast(ct.collectAt, St.now()) ? staff.length - done.length : 0; // まだ回収を始めていない期間は「未提出」と言わない
    var pats = (S.fixedPatterns || []).filter(function (fp) { return fp.locationId === loc; });
    var fr = ui.adm.fixedResult && ui.adm.fixedResult.key === loc + p.id ? ui.adm.fixedResult : null;
    html += '<section class="card more-card"><details data-keep="mkmore"' + (keepOpen('mkmore') ? ' open' : '') + '><summary><span>' + esc(t('mkMore')) + '</span>' +
      (missing ? '<span class="tag tag-draft">' + esc(t('mkMoreMissing', missing)) + '</span>' : '') +
      (breakIssues.length ? '<span class="tag tag-draft">' + esc(t('mkMoreBreaks', breakIssues.length)) + '</span>' : '') + '</summary>';
    html += '<div class="more-sec"><h3 class="h3">' + esc(t('mkCollect')) + '</h3>' +
      '<p>' + esc(E.isPast(ct.collectAt, St.now()) ? t('submittedCount', done.length, staff.length) : t('collectFrom', fmtDT(ct.collectAt, true))) + '</p>' +
      '<p class="muted small">' + esc(t('deadline', fmtDL(deadline, true))) + (St.isClosed(S, loc, p) ? '（' + esc(t('closed')) + '）' : '') + '</p>' +
      (missing ? '<button type="button" class="btn" data-act="goremind">' + esc(t('mkRemind', missing)) + '</button>' : '') + '</div>';
    // 固定シフト
    html += '<div class="more-sec"><h3 class="h3">' + esc(t('mkFixed')) + '</h3>' +
      '<p class="muted small">' + esc(t('mkFixedHelp')) + '</p>' +
      (pats.length ? '<ul class="list">' + pats.map(function (fp) { return '<li><span class="li-name">' + esc(userById(fp.userId).name) + '</span><span class="tnum">' + esc(fixedText(fp)) + '</span></li>'; }).join('') + '</ul>' : '<p class="muted">' + esc(t('fixedNoneStore')) + '</p>') +
      (fr ? '<p class="' + (fr.skipped.length ? 'warn' : 'ok-line') + ' small">' + esc(t('mkFixedResult', fr.added, fr.skipped.length)) + '</p>' +
        (fr.skipped.length ? '<ul class="list">' + fr.skipped.slice(0, 10).map(function (k) { return '<li><span class="li-date">' + esc(fmtDate(k.date)) + '</span><span>' + esc(userById(k.userId).name) + '</span><span class="muted small">' + esc(k.reason === 'unavailable' ? t('exUnavailable') : t('exConflict')) + '</span></li>'; }).join('') + '</ul>' : '') : '') +
      (pats.length ? '<div class="btn-row"><button type="button" class="btn" data-act="mkfixed"' + permDis('publish') + '>' + esc(t('withStore', locName(loc), t('mkFixedBtn', periodLabel(p)))) + '</button></div>' : '') + '</div>';
    // 休憩の確認
    html += '<div class="more-sec"><h3 class="h3">' + esc(t('mkBreaks')) + '</h3>' +
      (breakIssues.length ? '<p class="warn">' + esc(t('mkBreakIssues', breakIssues.length)) + '</p><ul class="list">' + breakIssues.slice(0, 8).map(function (a) {
        return '<li><span class="li-date">' + esc(fmtDate(a.date)) + '</span><span>' + esc(userById(a.userId).name + ' ' + rangeText(a.from, a.to)) + '</span><span class="warn small">' + esc(t('breakWarn_' + E.breakCheck(a).reason)) + '</span>' +
          '<button type="button" class="btn btn-sm btn-ghost" data-act="autobreak" data-id="' + a.id + '">' + esc(t('breakAuto')) + '</button></li>';
      }).join('') + '</ul>' : '<p class="ok-line">' + esc(t('mkBreaksOk')) + '</p>') + '</div>';
    // 希望を集める予定。集める単位は GM の「個人設定」、回収・締切は「回収スケジュール」で全店舗共通に決まる
    html += '<div class="more-sec"><h3 class="h3">' + esc(t('mkSchedule', unitLabel(l.wishUnit))) + '</h3>' +
      '<ul class="list coll-list">' + collRows(ct, St.deadlineOf(S, loc, p)) + '</ul><p class="muted small">' + esc(t('collByGM')) + '</p></div>';
    return html + '</details></section>';
  }
  // 開いた折りたたみは、描き直しても開いたままにする（data-keep。toggle イベントで覚える）
  function keepOpen(key) { return !!(ui.adm.open && ui.adm.open[key]); }
  // ほかの店のスタッフのうち、希望が合って入れられる勤務の案。画面とボタンの両方で使うので、データが変わるまで覚えておく
  var helpCache = null;
  function helpFillFor(loc, p) {
    var key = [S.rev, loc, p.id].join('|');
    if (helpCache && helpCache.key === key) return helpCache.list;
    var work = S.assignments.slice();
    var list = [];
    E.periodDates(p).forEach(function (d) { St.helpFill(S, loc, d, work, NG()).forEach(function (a) { work.push(a); list.push(a); }); });
    helpCache = { key: key, list: list };
    return list;
  }
  // 日ごとの空き（1日1行。押すとその日のシフト表）
  function dayRows(days) {
    return '<ul class="frows">' + days.map(function (x) {
      var gaps = x.gaps.slice(0, 2).map(function (g) { return t('fillGap', rangeText(g.from, g.to), g.count); }).join(t('listSep')) + (x.gaps.length > 2 ? t('fillGapMore', x.gaps.length - 2) : '');
      return '<li><button type="button" class="frow frow-day" data-act="openday" data-d="' + x.date + '"><span class="frow-name">' + esc(fmtDate(x.date)) + '</span>' + fillBar(x) + fillSide(x) +
        (x.short ? '<span class="frow-sub">' + esc(gaps) + '</span>' : '') + icon('chevron', 'frow-go') + '</button></li>';
    }).join('') + '</ul>';
  }

  // ---------- 特定日の例外（ワンオペなど） ----------
  function overrideEditor(loc, fixedDate) {
    var list = (S.overrides || []).filter(function (o) {
      return o.locationId === loc && (fixedDate ? E.onDayAxis(o, fixedDate) : o.date >= S.today);
    }).sort(function (a, b) { return a.date.localeCompare(b.date) || a.from - b.from; });
    var dr = ui.adm.ovDraft;
    if (!dr || dr.loc !== loc || (fixedDate && dr.date !== fixedDate)) dr = ui.adm.ovDraft = { loc: loc, date: fixedDate || S.today, from: 120, to: 300, kind: 'oneop', count: 1 };
    var html = '<section class="card"><h2 class="h2">' + esc(t('ovTitle')) + '</h2><p class="muted small">' + esc(t('ovHelp')) + '</p>';
    if (!list.length) html += '<p class="muted">' + esc(t('ovNone')) + '</p>';
    else html += '<ul class="list">' + list.map(function (o) {
      return '<li>' + (fixedDate && o.date === fixedDate ? '' : '<span class="li-date">' + esc(fmtDate(o.date)) + '</span>') +
        '<span class="tnum">' + esc(rangeText(o.from, o.to)) + '</span>' +
        '<span class="tag ' + (o.count === 1 ? 'tag-oneop' : '') + '">' + esc(o.count === 1 ? t('oneop') : o.count === 0 ? t('ovClosed') : t('ovCount', o.count)) + '</span>' +
        (St.nightOneop(o) ? '<span class="tag tag-ng">' + esc(t('oneopNightVoid')) + '</span>' : '') +
        '<button type="button" class="btn btn-sm btn-ghost" data-act="ovdel" data-id="' + o.id + '">' + esc(t('removeRange')) + '</button></li>';
    }).join('') + '</ul>';
    html += '<div class="sub-panel"><p class="lbl">' + esc(t('ovAdd')) + '</p>' +
      (fixedDate ? '' : '<label class="lbl">' + esc(t('date')) + '<input class="inp" type="date" data-act="ovdate" value="' + esc(dr.date) + '" min="' + esc(S.today) + '"></label>') +
      '<div class="range-row">' + sel('', 'data-act="ovf" aria-label="' + esc(t('from')) + '"', timeOptions(dr.from, 0, FROM_MAX)) + '〜' +
      sel('', 'data-act="ovt" aria-label="' + esc(t('to')) + '"', timeOptions(dr.to, 30, TO_MAX)) + '</div>' +
      '<div class="seg seg-sm">' + chip(dr.kind === 'oneop', 'ovkind', 'oneop', esc(t('oneopLong'))) + chip(dr.kind === 'count', 'ovkind', 'count', esc(t('ovKindCount'))) + chip(dr.kind === 'closed', 'ovkind', 'closed', esc(t('ovClosed'))) + '</div>' +
      (dr.kind === 'count' ? '<label class="lbl-inline">' + esc(t('count')) + '<input class="inp inp-num" type="number" min="2" max="20" data-act="ovcount" value="' + dr.count + '"></label>' : '') +
      (dr.to <= dr.from ? '<p class="err">' + esc(t('errRange')) + '</p>' : '') +
      (dr.kind === 'oneop' ? '<p class="muted small">⚠ ' + esc(t('oneopNote')) + '</p>' : '') +
      // 深夜・早朝（22:00〜翌9:00）は2人体制が基本。ワンオペを入れようとしたら強く知らせる
      (dr.kind === 'oneop' && (dr.from < 540 || dr.to > 1320) ? '<p class="err">' + esc(t('oneopNightBan')) + '</p>' : '') +
      '<div class="btn-row"><button type="button" class="btn btn-primary btn-sm" data-act="ovadd"' + permDis('overrides') + '' + (dr.to <= dr.from || St.nightOneop({ from: dr.from, to: dr.to, count: dr.kind === 'oneop' ? 1 : dr.count }) ? ' disabled' : '') + '>' + esc(t('apply')) + '</button></div></div>';
    return html + '</section>';
  }

  // ---------- 店舗マスター（GM） ----------
  function blockLabel(l) { return (l.block || t('noBlock')) + (l.blockStatus === 'confirmed' ? '' : '（' + t('blockCandidate') + '）'); }
  function storesView() {
    var dr = ui.adm.storeDraft || (ui.adm.storeDraft = St.clone(S.locations));
    var changed = JSON.stringify(dr) !== JSON.stringify(S.locations);
    var html = '<section class="card"><h1 class="h1">' + esc(t('tabStores')) + '</h1><p class="muted small">' + esc(t('storesHelp')) + '</p><ul class="list">';
    dr.forEach(function (l, i) {
      var staff = S.users.filter(function (u) { return u.role === 'employee' && u.homeLocationId === l.id; }).length;
      var ams = S.users.filter(function (u) { return u.role === 'store' && u.active !== false && u.locationIds.indexOf(l.id) >= 0; }).map(function (u) { return u.name; });
      html += '<li class="store-row' + (l.active === false ? ' off' : '') + '"><div class="grid2 store-grid">' +
        '<label class="lbl">' + esc(t('storeName')) + '<input class="inp" data-act="stname" data-i="' + i + '" value="' + esc(l.name.ja) + '"></label>' +
        '<label class="lbl">' + esc(t('blockName')) + '<input class="inp" data-act="stblock" data-i="' + i + '" value="' + esc(l.block || '') + '" placeholder="' + esc(t('blockPh')) + '"></label></div>' +
        '<div class="staff-extra"><span class="seg seg-sm">' + chip(l.blockStatus !== 'confirmed', 'stbstat', i + ':candidate', esc(t('blockCandidate'))) + chip(l.blockStatus === 'confirmed', 'stbstat', i + ':confirmed', esc(t('blockConfirmed'))) + '</span>' +
        '<span class="muted small">' + esc(t('peopleShort', staff) + (ams.length ? '・' + ams.join('、') : '')) + '</span>' +
        '<span class="set-main"></span><span class="small">' + esc(t('storeActive')) + '</span>' + switchBtn(l.active !== false, 'stactive', i, t('storeActive') + ' ' + l.name.ja) + '</div></li>';
    });
    html += '</ul><button type="button" class="btn btn-sm" data-act="stadd">＋ ' + esc(t('storeAdd')) + '</button>' +
      '<p class="muted small">' + esc(t('storeDeactivateNote')) + '</p></section>';
    html += '<section class="card"><p class="' + (changed ? 'warn' : 'muted') + '">' + esc(changed ? t('storesDirty') : t('tplClean')) + '</p>' +
      '<div class="btn-row"><button type="button" class="btn btn-primary" data-act="stapply"' + (changed ? '' : ' disabled') + '>' + esc(t('apply')) + '</button>' +
      '<button type="button" class="btn btn-ghost" data-act="strevert"' + (changed ? '' : ' disabled') + '>' + esc(t('tplRevert')) + '</button></div></section>';
    return html;
  }

  // ---------- 役職（GM・AM）と AM の権限 ----------
  var PERMS = ['templates', 'overrides', 'periodUnit', 'publish', 'fixedApprove', 'staffHome'];
  function rolesView() {
    var dr = ui.adm.roleDraft || (ui.adm.roleDraft = {
      managers: S.users.filter(function (u) { return u.role !== 'employee'; }).map(function (u) { return { id: u.id, name: u.name, title: u.title || (u.role === 'corp' ? 'GM' : 'AM'), locationIds: u.locationIds.slice() }; }),
      perms: St.clone(S.settings.amPerms || {})
    });
    var orig = JSON.stringify({ managers: S.users.filter(function (u) { return u.role !== 'employee'; }).map(function (u) { return { id: u.id, name: u.name, title: u.title || (u.role === 'corp' ? 'GM' : 'AM'), locationIds: u.locationIds.slice() }; }), perms: S.settings.amPerms || {} });
    var changed = JSON.stringify(dr) !== orig;
    var locs = St.activeLocations(S);
    var html = '<section class="card"><h1 class="h1">' + esc(t('tabRoles')) + '</h1><p class="muted small">' + esc(t('rolesHelp')) + '</p>' +
      '<p class="small">' + (S.settings.roles || []).map(function (r) { return '<span class="tag">' + esc(r.code + '：' + r.name.ja) + '</span>'; }).join(' ') + ' <span class="tag">' + esc(t('crew') + '：' + t('crewLong')) + '</span></p><ul class="list">';
    dr.managers.forEach(function (m, i) {
      html += '<li class="store-row"><div class="grid2 store-grid"><label class="lbl">' + esc(t('stampNameLabel')) + '<input class="inp" data-act="rmname" data-i="' + i + '" value="' + esc(m.name) + '"></label>' +
        '<div><p class="lbl">' + esc(t('roleTitle')) + '</p><span class="seg seg-sm">' + chip(m.title === 'GM', 'rmtitle', i + ':GM', 'GM') + chip(m.title === 'AM', 'rmtitle', i + ':AM', 'AM') + '</span></div></div>' +
        (m.title === 'AM' ? '<p class="lbl">' + esc(t('amStores')) + '</p><div class="chips">' + locs.map(function (l) {
          var on = m.locationIds.indexOf(l.id) >= 0;
          return '<button type="button" class="chip chip-sm' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-act="rmloc" data-v="' + i + ':' + l.id + '">' + esc(locName(l.id)) + '</button>';
        }).join('') + '</div>' : '<p class="muted small">' + esc(t('gmAllStores')) + '</p>') +
        (m.title === 'AM' && !m.locationIds.length ? '<p class="err">' + esc(t('amNoStore')) + '</p>' : '') + '</li>';
    });
    html += '</ul><button type="button" class="btn btn-sm" data-act="rmadd">＋ ' + esc(t('managerAdd')) + '</button></section>';
    html += '<section class="card"><h2 class="h2">' + esc(t('amPermsTitle')) + '</h2><p class="muted small">' + esc(t('amPermsHelp')) + '</p><ul class="list set-list">' +
      PERMS.map(function (k) { return '<li class="set-row"><span class="set-main"><strong>' + esc(t('perm_' + k)) + '</strong></span>' + switchBtn(!!dr.perms[k], 'rmperm', k, t('perm_' + k)) + '</li>'; }).join('') + '</ul></section>';
    var invalid = dr.managers.some(function (m) { return !m.name.trim() || (m.title === 'AM' && !m.locationIds.length); }) || !dr.managers.some(function (m) { return m.title === 'GM'; });
    html += '<section class="card"><p class="' + (changed ? 'warn' : 'muted') + '">' + esc(changed ? t('rolesDirty') : t('tplClean')) + '</p>' +
      (!dr.managers.some(function (m) { return m.title === 'GM'; }) ? '<p class="err">' + esc(t('needOneGM')) + '</p>' : '') +
      '<div class="btn-row"><button type="button" class="btn btn-primary" data-act="rmapply"' + (changed && !invalid ? '' : ' disabled') + '>' + esc(t('apply')) + '</button>' +
      '<button type="button" class="btn btn-ghost" data-act="rmrevert"' + (changed ? '' : ' disabled') + '>' + esc(t('tplRevert')) + '</button></div></section>';
    return html;
  }

  // 固定シフトの表示（例: 月・水・金 09:00〜14:00）
  function fixedText(f) { return WEEK_ORDER.filter(function (w) { return f.days.indexOf(w) >= 0; }).map(wdName).join('・') + ' ' + rangeText(f.from, f.to); }
  function helpPrefText(prof) {
    return prof.helpPref === 'no' ? t('helpPrefNo') : prof.helpPref === 'limited' ? t('helpPrefLimitedN', prof.helpMax || 0) : t('helpPrefOk');
  }
  // スタッフの行の2段目: 固定シフト・ヘルプの設定
  function staffExtras(u) {
    var prof = S.profiles[u.id] || {};
    var pats = (S.fixedPatterns || []).filter(function (p) { return p.userId === u.id; });
    var fe = ui.adm.fixedEdit;
    var html = '<div class="staff-extra"><span class="small">📌 ' + (pats.length ? pats.map(function (p) { return '<span class="tag tag-fixedpat">' + esc(fixedText(p)) + '</span>'; }).join(' ') : '<span class="muted">' + esc(t('fixedNone')) + '</span>') + '</span>' +
      '<span class="small ' + (prof.helpPref === 'no' ? 'warn' : 'muted') + '">' + esc(t('helpPrefLabel') + ': ' + helpPrefText(prof)) + '</span>' +
      ((prof.ngDays || []).length ? '<span class="small warn">❌ ' + esc(t('ngDaysShort') + ': ' + WEEK_ORDER.filter(function (w) { return prof.ngDays.indexOf(w) >= 0; }).map(wdName).join('・')) + '</span>' : '') +
      '<button type="button" class="btn btn-sm btn-ghost" data-act="fxedit" data-uid="' + u.id + '">' + esc(t('fixedEdit')) + '</button></div>';
    if (fe && fe.uid === u.id) {
      html += '<div class="sub-panel fixed-editor"><p class="lbl">' + esc(t('fixedEditTitle', u.name)) + '</p>';
      pats.forEach(function (p) {
        html += '<p class="small">' + esc(fixedText(p)) + ' <button type="button" class="btn btn-sm btn-ghost" data-act="fxdel" data-id="' + p.id + '">' + esc(t('removeRange')) + '</button></p>';
      });
      html += '<div class="chips">' + WEEK_ORDER.map(function (w) {
        var on = fe.days.indexOf(w) >= 0;
        return '<button type="button" class="chip chip-sm' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-act="fxday" data-v="' + w + '">' + esc(wdName(w)) + '</button>';
      }).join('') + '</div><div class="range-row">' +
        sel('', 'data-act="fxf" aria-label="' + esc(t('from')) + '"', timeOptions(fe.from, 0, FROM_MAX)) + '〜' + sel('', 'data-act="fxt" aria-label="' + esc(t('to')) + '"', timeOptions(fe.to, 30, TO_MAX)) + '</div>' +
        (fe.to <= fe.from ? '<p class="err">' + esc(t('errRange')) + '</p>' : '') +
        '<p class="muted small">' + esc(t('fixedEditHelp')) + '</p>' +
        '<div class="btn-row"><button type="button" class="btn btn-sm btn-primary" data-act="fxsave"' + permDis('fixedApprove') + '' + (fe.days.length && fe.to > fe.from ? '' : ' disabled') + '>' + esc(t('fixedAdd')) + '</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-act="fxclose">' + esc(t('close')) + '</button></div></div>';
    }
    return html;
  }

  // ---------- スタッフ（所属の変更は管理者だけ） ----------
  /*
   * スタッフ: 店舗 → クルー の順にたどる（縦に長くならないように）
   *   1. 店舗のカード（人数・勤務不可曜日の人・ヘルプお断り・固定シフトの申請）
   *   2. 店舗を選ぶと、その店舗のクルーだけを1行ずつ。押した人だけ編集欄を開く
   */
  function staffView(me, locs) {
    var dr = ui.adm.staffDraft = ui.adm.staffDraft || {};
    var changed = Object.keys(dr).filter(function (id) {
      var u = userById(id);
      return u && (dr[id].home !== u.homeLocationId || JSON.stringify(dr[id].support.slice().sort()) !== JSON.stringify(u.supportLocationIds.slice().sort()));
    });
    var sel0 = ui.adm.staffLoc && (me.locationIds.indexOf(ui.adm.staffLoc) >= 0 || ui.adm.staffLoc === 'inactive') ? ui.adm.staffLoc : (locs.length === 1 ? locs[0].id : null);
    var crewOf = function (locId) { return S.users.filter(function (u) { return u.role === 'employee' && u.homeLocationId === locId; }); };
    var html = '';
    if (!sel0) {
      html += '<section class="card"><h1 class="h1">' + esc(t('tabStaff')) + '</h1><p class="muted small">' + esc(t('staffPickStore')) + '</p><div class="store-cards">';
      locs.forEach(function (l) {
        var crew = crewOf(l.id);
        var ng = crew.filter(function (u) { return ((S.profiles[u.id] || {}).ngDays || []).length; }).length;
        var noHelp = crew.filter(function (u) { return (S.profiles[u.id] || {}).helpPref === 'no'; }).length;
        var req = crew.filter(function (u) { var f = (S.profiles[u.id] || {}).fixedRequest; return f && f.status === 'pending'; }).length;
        html += '<button type="button" class="store-card" style="--store:' + storeColor(l.id) + '" data-act="staffstore" data-v="' + l.id + '"><span class="store-dot" aria-hidden="true"></span>' +
          '<span class="sc-main"><strong>' + esc(locName(l.id)) + '</strong><span class="small muted">' + esc(t('crewCount', crew.length)) + '</span></span>' +
          '<span class="sc-badges">' + (req ? '<span class="tag tag-draft">📌' + req + '</span>' : '') + (ng ? '<span class="tag tag-ng">❌' + ng + '</span>' : '') + (noHelp ? '<span class="tag">' + esc(t('noHelpShort', noHelp)) + '</span>' : '') + '</span>' +
          icon('chevron', 'ico-right') + '</button>';
      });
      // 無効の店舗（改訂で候補から外した店舗など）に所属しているクルー
      var orphan = S.users.filter(function (u) { var l = St.locationById(S, u.homeLocationId); return u.role === 'employee' && l && l.active === false; });
      if (orphan.length && me.role === 'corp') html += '<button type="button" class="store-card warn-card" data-act="staffstore" data-v="inactive">' + icon('store') + '<span class="sc-main"><strong>' + esc(t('inactiveStoreCrew')) + '</strong><span class="small">' + esc(t('crewCount', orphan.length)) + '</span></span>' + icon('chevron', 'ico-right') + '</button>';
      html += '</div></section>';
    } else {
      var list = sel0 === 'inactive' ? S.users.filter(function (u) { var l = St.locationById(S, u.homeLocationId); return u.role === 'employee' && l && l.active === false; }) : crewOf(sel0);
      html += '<section class="card"><div class="row-between">' + (locs.length > 1 ? '<button type="button" class="btn btn-sm btn-ghost" data-act="staffstore" data-v="">‹ ' + esc(t('backToStores')) + '</button>' : '') +
        '<h1 class="h1">' + esc(sel0 === 'inactive' ? t('inactiveStoreCrew') : locName(sel0)) + '</h1><span class="muted small">' + esc(t('crewCount', list.length)) + '</span></div>';
      // 固定シフトの申請（この店舗の分）
      var pend = list.filter(function (u) { var f = (S.profiles[u.id] || {}).fixedRequest; return f && f.status === 'pending'; });
      if (pend.length) {
        html += '<div class="sub-panel" id="fixedreq"><p class="lbl">📌 ' + esc(t('fixedReqTitle', pend.length)) + '</p><ul class="list">' + pend.map(function (u) {
          var f = S.profiles[u.id].fixedRequest;
          return '<li class="req"><span class="li-name">' + esc(u.name) + '</span> <span class="tnum">' + esc(fixedText(f)) + '</span>' + (f.note ? '<p class="req-text">' + esc(f.note) + '</p>' : '') +
            '<div class="btn-row tight"><button type="button" class="btn btn-sm btn-primary" data-act="fxapprove"' + permDis('fixedApprove') + ' data-uid="' + u.id + '">' + esc(t('fixedApprove')) + '</button>' +
            '<button type="button" class="btn btn-sm btn-ghost" data-act="fxreject" data-uid="' + u.id + '">' + esc(t('fixedReject')) + '</button></div></li>';
        }).join('') + '</ul></div>';
      }
      html += '<ul class="list crew-list">';
      list.forEach(function (u) {
        var d = dr[u.id] || { home: u.homeLocationId, support: u.supportLocationIds.slice() };
        var prof = S.profiles[u.id] || {};
        var open = ui.adm.staffOpen === u.id;
        var badges = (u.manualNo ? '<span class="tag tag-fixed">' + esc(t('testerN', u.manualNo)) + '</span>' : St.isBot(u) ? '<span class="tag" title="' + esc(t('botShort')) + '">🤖</span>' : '') + (((prof.ngDays || []).length) ? '<span class="tag tag-ng">❌' + WEEK_ORDER.filter(function (w) { return prof.ngDays.indexOf(w) >= 0; }).map(wdName).join('') + '</span>' : '') +
          (prof.helpPref === 'no' ? '<span class="tag">' + esc(t('helpPrefNo')) + '</span>' : '') +
          ((S.fixedPatterns || []).some(function (x) { return x.userId === u.id; }) ? '<span class="tag tag-fixedpat">📌</span>' : '') +
          (u.supportLocationIds.length ? '<span class="tag">' + esc(t('support')) + '</span>' : '') +
          (changed.indexOf(u.id) >= 0 ? '<span class="tag tag-draft">' + esc(t('changedShort')) + '</span>' : '');
        html += '<li class="crew-row' + (open ? ' open' : '') + '"><button type="button" class="crew-head" aria-expanded="' + open + '" data-act="staffopen" data-v="' + u.id + '">' +
          '<span class="crew-name"><strong>' + esc(u.name) + '</strong><span class="muted small">' + esc(u.testerId || '') + '</span></span>' +
          '<span class="sc-badges">' + badges + '</span>' + icon('chevron', 'ico-right' + (open ? ' rot' : '')) + '</button>';
        if (open) {
          html += '<div class="crew-body"><p class="muted small">' + esc(targetText(prof)) + '</p>' +
            '<label class="lbl-inline">' + esc(t('homeStore')) + sel('', 'data-act="staffhome" data-uid="' + u.id + '"' + (canDo('staffHome') ? '' : ' disabled'), St.activeLocations(S).map(function (l) { return '<option value="' + l.id + '"' + (l.id === d.home ? ' selected' : '') + '>' + esc(locName(l.id)) + '</option>'; }).join('') + (St.locationById(S, d.home) && St.locationById(S, d.home).active === false ? '<option value="' + d.home + '" selected>' + esc(locName(d.home) + '（' + t('inactive') + '）') + '</option>' : '')) + '</label>' +
            '<p class="lbl">' + esc(t('supportStores')) + '</p><span class="chips">' + St.activeLocations(S).filter(function (l) { return l.id !== d.home; }).map(function (l) {
              var on = d.support.indexOf(l.id) >= 0;
              return '<button type="button" class="chip chip-sm' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-act="staffsup" data-uid="' + u.id + '" data-v="' + l.id + '">' + esc(locName(l.id)) + '</button>';
            }).join('') + '</span>' + staffExtras(u) + '</div>';
        }
        html += '</li>';
      });
      html += '</ul></section>';
    }
    if (changed.length) {
      // 変更があるときだけ、下に「反映」を出す
      html += '<div class="apply-bar"><span class="warn">' + esc(t('staffDirty', changed.length)) + '</span><span class="btn-row tight">' +
        '<button type="button" class="btn btn-sm btn-ghost" data-act="staffrevert">' + esc(t('tplRevert')) + '</button>' +
        '<button type="button" class="btn btn-sm btn-primary" data-act="staffapply">' + esc(t('apply')) + '</button></span></div>';
    }
    return html;
  }


  // ---------- 日時の選択（カレンダー＋時刻ホイール。24:00 を選べる） ----------
  /*
   * ui.dt[key] = { date, h, m }。h=24 は「その日の 24:00」（保存は翌日 0:00）
   * ホイールはスクロールで選ぶ（指で回す）。押しても選べる。画面全体は描き直さない
   */
  function dtInit(key, iso) {
    ui.dt = ui.dt || {};
    if (!ui.dt[key] || ui.dt[key].src !== iso) {
      var p = E.deadlineParts(iso);
      ui.dt[key] = { src: iso, date: p.date, h: Math.floor(p.minutes / 60), m: p.minutes % 60 };
    }
    return ui.dt[key];
  }
  function dtIso(key) { var v = ui.dt[key]; return E.jstAt(v.date, v.h * 60 + (v.h === 24 ? 0 : v.m)); }
  function dtLabel(key) { var v = ui.dt[key]; return fmtDate(v.date, { year: 'numeric' }) + ' ' + (v.h < 10 ? '0' : '') + v.h + ':' + (v.h === 24 ? '00' : (v.m < 10 ? '0' : '') + v.m); }
  function dtPicker(key, iso, opts) {
    var v = dtInit(key, iso);
    opts = opts || {};
    function wheel(part, max, cur) {
      var items = '';
      for (var n = 0; n <= max; n++) items += '<button type="button" class="wi' + (n === cur ? ' on' : '') + '" data-act="dtpick" data-k="' + key + '" data-part="' + part + '" data-v="' + n + '" aria-pressed="' + (n === cur) + '">' + (n < 10 ? '0' : '') + n + '</button>';
      return '<div class="wheel' + (part === 'm' && v.h === 24 ? ' is-off' : '') + '" data-wheel="' + part + '" data-k="' + key + '" role="listbox" aria-label="' + esc(part === 'h' ? t('hourLabel') : t('minuteLabel')) + '"><div class="wheel-pad"></div>' + items + '<div class="wheel-pad"></div></div>';
    }
    return '<div class="dtp" data-k="' + key + '">' +
      '<label class="lbl-inline">' + icon('shift') + '<input class="inp inp-date" type="date" data-act="dtdate" data-k="' + key + '" value="' + esc(v.date) + '"' + (opts.min ? ' min="' + esc(opts.min) + '"' : '') + ' aria-label="' + esc(t('date')) + '"></label>' +
      '<div class="wheels">' + wheel('h', 24, v.h) + '<span class="wheel-colon" aria-hidden="true">:</span>' + wheel('m', 59, v.m) + '</div>' +
      '<p class="dtp-preview" data-preview="' + key + '">' + esc(dtLabel(key)) + (v.h === 24 ? '<span class="muted small">（' + esc(t('h24Note')) + '）</span>' : '') + '</p></div>';
  }
  // ホイールを選んでいる値の位置まで動かし、スクロールが止まったら値を読む
  function initWheels() {
    Array.prototype.forEach.call(root.querySelectorAll('.wheel'), function (w) {
      var key = w.getAttribute('data-k');
      var part = w.getAttribute('data-wheel');
      var on = w.querySelector('.wi.on');
      var itemH = on ? on.offsetHeight : 36;
      if (on) w.scrollTop = on.offsetTop - w.clientHeight / 2 + itemH / 2;
      var timer = null;
      w.addEventListener('scroll', function () {
        clearTimeout(timer);
        timer = setTimeout(function () {
          var items = w.querySelectorAll('.wi');
          var mid = w.scrollTop + w.clientHeight / 2;
          var best = 0;
          Array.prototype.forEach.call(items, function (it, i) { if (Math.abs(it.offsetTop + it.offsetHeight / 2 - mid) < Math.abs(items[best].offsetTop + items[best].offsetHeight / 2 - mid)) best = i; });
          setDt(key, part, best);
        }, 120);
      });
    });
  }
  function setDt(key, part, n) {
    var v = ui.dt[key];
    if (!v) return;
    v[part] = n;
    if (v.h === 24) v.m = 0;
    // 表示だけ更新する（描き直さない）
    Array.prototype.forEach.call(root.querySelectorAll('.wheel[data-k="' + key + '"]'), function (w) {
      var pt = w.getAttribute('data-wheel');
      w.classList.toggle('is-off', pt === 'm' && v.h === 24);
      Array.prototype.forEach.call(w.querySelectorAll('.wi'), function (it) { var on = Number(it.getAttribute('data-v')) === v[pt]; it.classList.toggle('on', on); it.setAttribute('aria-pressed', on); });
    });
    var pv = root.querySelector('[data-preview="' + key + '"]');
    if (pv) pv.innerHTML = esc(dtLabel(key)) + (v.h === 24 ? '<span class="muted small">（' + esc(t('h24Note')) + '）</span>' : '');
  }

  // ---------- 提出・連絡（提出状況・催促・一斉通知・期限） ----------
  function cooldownNote(st) {
    if (!st.blocked.length) return '';
    if (!st.send.length) return '<p class="cooldown">⏳ ' + esc(st.nextAt ? t('cooldownAll', fmtDT(new Date(st.nextAt).toISOString())) : t('cooldownSameVersion')) + '</p>';
    return '<p class="cooldown small">⏳ ' + esc(t('cooldownSome', st.blocked.length, st.nextAt ? fmtDT(new Date(st.nextAt).toISOString()) : '')) + '</p>';
  }
  function submissions(me) {
    var loc = ui.adm.loc;
    var open = St.openPeriod(S, loc);
    var p = ui.adm.subPeriod && ui.adm.subPeriod.unit === open.unit && ui.adm.subPeriodLoc === loc ? ui.adm.subPeriod :
      ((gmTargets().chase.filter(function (x) { return x.loc === loc; })[0] || {}).period || open); // 最初の画面の「希望の未提出」と同じ期間を先に開く（再回収中なら、その週）
    ui.adm.subPeriod = p;
    ui.adm.subPeriodLoc = loc;
    var deadline = St.deadlineOf(S, loc, p);
    var closed = St.isClosed(S, loc, p);
    var collectAt = St.collectionOf(S, p).collectAt;
    var started = E.isPast(collectAt, St.now()); // まだ回収を始めていない期間は「未提出」と言わず、催促も出さない
    // 締切を過ぎて再回収ができる間は、最初の画面の「提出のお願いを送る」と同じ再回収として送る（期限も再回収の締切）
    var rec = St.inRecollect(S, loc, p);
    var kind = rec ? 'recollect' : 'remind';
    var until = rec ? St.collectionOf(S, p).recollectDeadline : deadline;
    var staff = S.users.filter(function (u) { return u.role === 'employee' && u.homeLocationId === loc; });
    var stat = {};
    staff.forEach(function (u) { stat[u.id] = St.submissionStatus(S, u, p); });
    var done = staff.filter(function (u) { return stat[u.id] === 'submitted'; });
    var missing = staff.filter(function (u) { return stat[u.id] !== 'submitted'; });
    var picks = ui.adm.remindPick;
    // 送る相手は、いま出していない人だけ。回収が始まった・締切を過ぎたときは、選び直しにする（提出した人・見えていない人に送らない）
    var pickKey = loc + p.id + (started ? kind : 'before');
    if (!picks || picks.key !== pickKey) picks = ui.adm.remindPick = { key: pickKey, ids: missing.map(function (u) { return u.id; }) };
    picks.ids = started && !(closed && !rec) ? picks.ids.filter(function (id) { return stat[id] !== 'submitted'; }) : [];
    if (ui.adm.remindText == null || ui.adm.remindKey !== loc + p.id + until) { ui.adm.remindText = t('remindTemplate', periodLabel(p), fmtDL(until)); ui.adm.remindKey = loc + p.id + until; }
    var la = (S.lateAllow || {})[loc + '|' + p.id] || { all: false, uids: [] };
    var over = closed && !rec; // 再回収の締切も過ぎた週。もう間に合わないので、お願いの文は出さない

    var html = '<section class="card"><h1 class="h1">' + icon('send') + ' ' + esc(t('navSubs')) + '</h1>' + navRow('subperiod', periodLabel(p)) +
      '<div class="sub-summary"><p class="big">' + esc(started ? t('submittedCount', done.length, staff.length) : t('collectFrom', fmtDT(collectAt, true))) + '</p>' +
      '<div class="deadline-bar' + (over ? ' is-closed' : '') + '"><span class="dl-icon" aria-hidden="true">⏰</span><span class="dl-main"><strong>' + esc(over ? t('deadlineEndedAt', fmtDL(deadline, true)) : t(rec ? 'reDeadlineUntil' : 'deadlineUntil', fmtDL(until, true))) + '</strong>' +
      '<span class="small">' + esc(t('unitIs', unitLabel(p.unit)) + '・' + t('publishPlanAt', fmtDT(St.publishPlanOf(S, loc, p), true))) + '</span></span>' +
      (canDo('periodUnit') ? '<button type="button" class="btn btn-sm" data-act="dlopen" aria-expanded="' + !!ui.adm.dlOpen + '">' + esc(t('dlChange')) + '</button>' : '') + '</div></div>';
    // 期限の変更・延長・期限後の提出の許可
    if (ui.adm.dlOpen && canDo('periodUnit')) {
      html += '<div class="sub-panel"><p class="lbl">' + esc(t('dlChangeTitle', periodLabel(p))) + '</p>' + dtPicker('dl:' + loc + p.id, deadline, { min: S.today }) +
        '<div class="btn-row"><button type="button" class="btn btn-primary btn-sm" data-act="dlsave">' + esc(t('apply')) + '</button>' +
        '<button type="button" class="btn btn-sm" data-act="dlext" data-v="24">' + esc(t('dlExtend1d')) + '</button>' +
        '<button type="button" class="btn btn-sm" data-act="dlext" data-v="3">' + esc(t('dlExtend3h')) + '</button>' +
        ((S.periodDeadlines || {})[loc + '|' + p.id] ? '<button type="button" class="btn btn-sm btn-ghost" data-act="dlreset">' + esc(t('dlReset')) + '</button>' : '') + '</div>' +
        '<div class="set-row"><span class="set-main"><strong>' + esc(t('lateAllowAll')) + '</strong><span class="muted small">' + esc(t('lateAllowHelp')) + '</span></span>' + switchBtn(!!la.all, 'lateall', '1', t('lateAllowAll')) + '</div></div>';
    }

    // 未提出・期限超過の人（催促）
    if (started) html += '<h2 class="h2">' + esc(t('notSubmittedList')) + '（' + missing.length + '）</h2>';
    if (!started) html += '<p class="muted">' + esc(t('collectFromHelp')) + '</p>';
    else if (!missing.length) html += '<p class="ok-line">' + esc(t('everyoneSubmitted')) + '</p>';
    else {
      var req = { type: kind, loc: loc, caseKey: p.id, to: picks.ids };
      var cs = St.cooldownStatus(S, req);
      html += (over ? '<p class="muted small">' + esc(t(la.all ? 'recollectOverAll' : 'recollectOver')) + '</p>' : '<div class="btn-row tight"><button type="button" class="btn btn-sm btn-ghost" data-act="remindall">' + esc(t('selectAll')) + '</button><button type="button" class="btn btn-sm btn-ghost" data-act="remindnone">' + esc(t('selectNone')) + '</button></div>') + '<ul class="list">' + missing.map(function (u) {
        var on = picks.ids.indexOf(u.id) >= 0;
        var one = St.cooldownStatus(S, { type: kind, loc: loc, caseKey: p.id, to: [u.id] });
        var lastLog = (S.notifyLog || []).filter(function (e) { return e.type === kind && e.loc === loc && e.caseKey === p.id && e.uid === u.id; }).sort(function (x, y) { return y.at - x.at; })[0];
        var allowed = la.all || (la.uids || []).indexOf(u.id) >= 0;
        var recalled = rec && la.recollect && la.recollect.uids.indexOf(u.id) >= 0; // 再回収を受けて、もう出せる人
        return '<li>' + (over ? '<span class="li-name">' + esc(u.name) + '</span>' : '<label class="check"><input type="checkbox" data-act="remindpick" data-uid="' + u.id + '"' + (on ? ' checked' : '') + '> <span class="li-name">' + esc(u.name) + '</span></label>') +
          '<span class="tag ' + (stat[u.id] === 'late' ? 'tag-ng' : 'tag-draft') + '">' + esc(stat[u.id] === 'late' ? t('stLate') : t('notSubmitted')) + '</span>' +
          (lastLog ? '<span class="muted small">' + esc(t('remindedAt', fmtDT(new Date(lastLog.at).toISOString()))) + (one.blocked.length && one.nextAt ? '・' + esc(t('nextAt', fmtDT(new Date(one.nextAt).toISOString()))) : '') + '</span>' : '') +
          (recalled ? '<span class="tag">' + esc(t('canSubmitNow')) + '</span>' : stat[u.id] === 'late' && canDo('periodUnit') && !la.all ? '<button type="button" class="btn btn-sm ' + (allowed ? 'btn-primary' : 'btn-ghost') + '" data-act="lateone" data-uid="' + u.id + '">' + esc(allowed ? t('lateAllowed') : t('lateAllow')) + '</button>' : '') + '</li>';
      }).join('') + '</ul>';
      if (!over) html += '<label class="lbl" for="remindtext">' + esc(t('remindMessage')) + '</label>' +
        '<textarea id="remindtext" class="inp" rows="3" data-act="remindtext">' + esc(ui.adm.remindText) + '</textarea>' +
        (rec && cs.blocked.length && !cs.send.length ? '<p class="cooldown small">' + esc(t('gmChaseWaiting')) + '</p>' : cooldownNote(cs)) +
        '<p class="muted small">' + esc(t('remindNote')) + '</p>' +
        '<button type="button" class="btn btn-primary btn-block" data-act="remindsend"' + (cs.send.length ? '' : ' disabled') + '>' + esc(cs.send.length ? t('withStore', locName(loc), t('remindSend', cs.send.length)) : t(!picks.ids.length ? 'remindPickNone' : rec ? 'recollectSentBtn' : 'remindBlocked')) + '</button>';
    }
    html += '</section>';

    // その他の一斉通知（この店舗のクルー全員）
    var btext = ui.adm.broadcastText || '';
    var bcs = St.cooldownStatus(S, { type: 'broadcast', loc: loc, caseKey: 'b:' + textKey(btext), to: staff.map(function (u) { return u.id; }) });
    html += '<section class="card"><h2 class="h2">' + icon('notify') + ' ' + esc(t('broadcastTitle')) + '</h2><p class="muted small">' + esc(t('broadcastHelp', staff.length)) + '</p>' +
      '<textarea class="inp" rows="3" data-act="broadcasttext" placeholder="' + esc(t('broadcastPh')) + '">' + esc(btext) + '</textarea>' +
      (btext.trim() ? cooldownNote(bcs) : '') +
      '<button type="button" class="btn btn-block" data-act="broadcastsend"' + (btext.trim() && bcs.send.length ? '' : ' disabled') + '>' + esc(t('withStore', locName(loc), t('broadcastSend', bcs.send.length))) + '</button></section>';

    // 送った通知（日時つき）
    var sent = (S.messages || []).filter(function (m) { return m.locationId === loc; }).slice(0, 10);
    if (sent.length) {
      html += '<section class="card"><h2 class="h2">' + icon('hist') + ' ' + esc(t('sentMessages')) + '</h2><ul class="list">' + sent.map(function (m) {
        var read = m.to.filter(function (id) { return (m.readBy || {})[id]; }).length;
        return '<li class="req"><span class="muted small">' + esc(t('sentAtLabel', fmtDT(m.at, true)) + '・' + m.fromName) + '</span> ' + (m.type ? '<span class="tag">' + esc(t('ntype_' + m.type)) + '</span> ' : '') + '<span class="tag">' + esc(t('readCount', read, m.to.length)) + '</span><p class="req-text">' + esc(m.text) + '</p></li>';
      }).join('') + '</ul></section>';
    }

    var reqs = S.requests.filter(function (r) { var u = userById(r.userId); return u && u.homeLocationId === loc; });
    html += '<section class="card"><h2 class="h2">' + esc(t('requests')) + '</h2>';
    if (!reqs.length) html += '<p class="muted">' + esc(t('noRequests')) + '</p>';
    else html += '<ul class="list">' + reqs.map(function (r) {
      return '<li class="req"><span class="li-name">' + esc(userById(r.userId).name) + '</span><span class="muted small">' + esc((r.periodLabel || '') + '・' + fmtDT(r.at)) + '</span>' +
        '<p class="req-text">' + esc(r.text) + '</p>' +
        (r.done ? '<span class="tag tag-fixed">' + esc(t('done')) + '</span>' : '<button type="button" class="btn btn-sm" data-act="reqdone" data-id="' + r.id + '">' + esc(t('markDone')) + '</button>') + '</li>';
    }).join('') + '</ul>';
    return html + '</section>';
  }
  // 同じ内容の通知を見分けるための短い鍵（空白の違いは同じとみなす）
  function textKey(text) {
    var k = String(text || '').replace(/\s+/g, '');
    var hsh = 5381;
    for (var i = 0; i < k.length; i++) hsh = ((hsh * 33) ^ k.charCodeAt(i)) >>> 0;
    return hsh.toString(36);
  }

  // ---------- ヘルプ依頼（所属店舗で埋まらないとき、ほかの店舗に頼む） ----------
  function helpFilled(r) { return (r.helpers || []).length >= r.count; }
  function helpOpen(r) { return r.status === 'open' && !helpFilled(r) && r.date >= S.today; }
  function helpStatus(r) {
    if (r.status === 'closed') return '<span class="tag">' + esc(t('helpClosed')) + '</span>';
    if (helpFilled(r)) return '<span class="tag tag-fixed">' + esc(t('helpFilled')) + '</span>';
    if (r.date < S.today) return '<span class="tag">' + esc(t('helpExpired')) + '</span>';
    return '<span class="tag tag-help">' + esc(t('helpOpenN', (r.helpers || []).length, r.count)) + '</span>';
  }
  function helpWhen(r) { return fmtDate(r.date) + ' ' + rangeText(r.from, r.to); }
  // 募集期限（クルーが応募できる期限）。期限を過ぎると自動で応募を止める（GM が直接送ることはできる）
  function helpDeadline(r) { return St.helpDeadlineOf(r); }
  function helpRecruiting(r) { return St.helpPhase(r, St.now()) === 'recruiting'; }
  // 募集が終わったときの文言。「人数がそろった」と「期限が過ぎた」を分ける（期限の前に締め切ったのに「期限終了」と読めないように）
  function helpEndText(r) {
    var ph = St.helpPhase(r, St.now());
    return ph === 'filled' ? t('helpEndFilled') : ph === 'withdrawn' ? t('helpEndWithdrawn') : t('helpEndExpired', fmtDL(helpDeadline(r)));
  }

  /*
   * ヘルプ要請の流れ
   *   店長: 自分の店舗のスタッフで埋まらない時間を、GM に要請する
   *   GM  : ほかの店舗のスタッフのうち、その時間に希望がある人から選んで送る
   *         本人が「ヘルプを受けない」「月◯回まで（上限に達した）」にしている人は送れない
   */
  // ヘルプ: GM が二次募集の状況（要請・応募）を見て、人を選んで送る画面。AM からの要請はなくした
  function helpView(me, locs) {
    if (me.role === 'corp') return gmHelpInbox(me);
    return tasksView(me);
  }


  // GM: 店長からのヘルプ要請と、送れるスタッフ
  function gmHelpInbox(me) {
    var open = (S.helpRequests || []).filter(helpOpen).sort(function (a, b) { return a.date.localeCompare(b.date) || a.from - b.from; });
    var html = '<section class="card"><h1 class="h1">' + esc(t('helpInboxGM')) + '</h1><p class="muted small">' + esc(t('helpInboxGMHelp')) + '</p>';
    if (!open.length) return html + '<p class="ok-line">' + esc(t('helpNoneOpen')) + '</p></section>';
    open.forEach(function (r) {
      var left = r.count - (r.helpers || []).length;
      html += '<div class="shift-card help-card"><div class="row-between"><strong>' + esc(locName(r.fromLoc)) + '</strong>' + helpStatus(r) + '</div>' +
        '<p class="tnum"><strong>' + esc(helpWhen(r)) + '</strong>・' + esc(t('helpLeft', left)) + '</p>' +
        '<p class="muted small">' + esc(t('helpRequestedBy', r.createdBy) + '・' + fmtDT(r.at)) + '</p>' +
        '<p class="small ' + (helpRecruiting(r) ? '' : 'warn') + '">⏰ ' + esc(helpRecruiting(r) ? t('helpDeadlineAt', fmtDL(helpDeadline(r))) : helpEndText(r)) + '</p>' +
        (r.note ? '<p class="req-text">' + esc(r.note) + '</p>' : '');
      (r.helpers || []).forEach(function (h) { html += '<p class="small">✓ ' + esc(userById(h.uid).name + '（' + locName(h.viaLoc) + '）') + '</p>'; });
      // 応募してきたクルー（GM が選んで送る）
      var vols = (r.volunteers || []).filter(function (v) { return v.status === 'pending' && !(r.helpers || []).some(function (h) { return h.uid === v.uid; }); });
      if (vols.length) html += '<p class="lbl">🙋 ' + esc(t('helpVolunteers', vols.length)) + '</p><ul class="list">' + vols.map(function (v) {
        var u = userById(v.uid);
        return u ? '<li><span class="li-name">' + esc(u.name) + ' <span class="tag">' + esc(locName(u.homeLocationId)) + '</span></span><span class="muted small">' + esc(fmtDT(v.at)) + '</span>' +
          '<button type="button" class="btn btn-sm btn-primary" data-act="hgive" data-id="' + r.id + '" data-uid="' + u.id + '" data-via="' + u.homeLocationId + '">' + esc(t('helpAccept')) + '</button></li>' : '';
      }).join('') + '</ul>';
      // ほかの店舗のスタッフを、希望がある人／希望外・空欄の人／送れない人に分ける
      var fit = [];
      var soft = [];
      var blocked = [];
      S.users.forEach(function (u) {
        if (u.role !== 'employee' || u.homeLocationId === r.fromLoc) return;
        if ((r.helpers || []).some(function (h) { return h.uid === u.id; })) return;
        var conflict = E.conflictsFor(S.assignments, { id: '__p', userId: u.id, date: r.date, from: r.from, to: r.to }).length > 0;
        var st = E.availabilityFor(S.availability, u.id, r.date, r.from, r.to, NG());
        if (conflict || st === 'unavailable') return;
        var b = St.helpBlocked(S, u.id, r.date);
        var row = { u: u, st: st, week: E.minutesFor(S.assignments, u.id, E.weekDates(r.date)) };
        if (b) { row.reason = b; blocked.push(row); } else if (st === 'available' || st === 'preferred') fit.push(row); else soft.push(row);
      });
      function byLoad(a, b) { return a.week - b.week || a.u.order - b.u.order; }
      fit.sort(byLoad); soft.sort(byLoad);
      function row(x, primary) {
        return '<li><span class="li-name">' + esc(x.u.name) + ' <span class="tag">' + esc(locName(x.u.homeLocationId)) + '</span></span>' +
          '<span class="cst cst-' + x.st + '">' + esc(statusLabel(x.st)) + '</span><span class="muted small">' + esc(t('weekHours', Math.round(x.week / 6) / 10)) + '</span>' +
          '<button type="button" class="btn btn-sm ' + (primary ? 'btn-primary' : 'btn-ghost') + '" data-act="hgive" data-id="' + r.id + '" data-uid="' + x.u.id + '" data-via="' + x.u.homeLocationId + '">' + esc(t('helpSendStaff')) + '</button></li>';
      }
      html += '<p class="lbl">' + esc(t('helpFitList')) + '</p>' + (fit.length ? '<ul class="list">' + fit.slice(0, 6).map(function (x) { return row(x, true); }).join('') + '</ul>' : '<p class="muted small">' + esc(t('noFit')) + '</p>');
      if (fit.length > 6) html += '<details><summary>' + esc(t('helpMoreFit', fit.length - 6)) + '</summary><ul class="list">' + fit.slice(6).map(function (x) { return row(x, true); }).join('') + '</ul></details>';
      if (soft.length) html += '<details><summary>' + esc(t('softList')) + '（' + soft.length + '）</summary><ul class="list">' + soft.map(function (x) { return row(x, false); }).join('') + '</ul></details>';
      if (blocked.length) html += '<details><summary>' + esc(t('helpBlockedList')) + '（' + blocked.length + '）</summary><ul class="list">' + blocked.map(function (x) {
        return '<li><span class="li-name">' + esc(x.u.name) + ' <span class="tag">' + esc(locName(x.u.homeLocationId)) + '</span></span><span class="muted small">' + esc(t('helpBlocked_' + x.reason)) + '</span></li>';
      }).join('') + '</ul></details>';
      // 応援募集: 希望がある人にまとめてお知らせ。もう送ってあるときは、GM の判断でもう一度送れる
      if (helpRecruiting(r) && fit.length) {
        var cs = St.cooldownStatus(S, { type: 'help', loc: r.fromLoc, caseKey: r.id, to: fit.map(function (x) { return x.u.id; }) });
        html += '<button type="button" class="btn btn-sm btn-block" data-act="hrecruit" data-id="' + r.id + '">' + icon('notify') + ' ' + esc(cs.send.length ? t('helpRecruitSend', cs.send.length) : t('helpRecruitAgain', fit.length)) + '</button>';
      }
      html += '<div class="btn-row"><button type="button" class="btn btn-sm btn-ghost" data-act="hclose" data-id="' + r.id + '">' + esc(t('helpCloseGM')) + '</button></div></div>';
    });
    return html + '</section>';
  }

  // ---------- やるべきこと（GM は全店、店長は自分の店舗） ----------
  function tasksFor(me) {
    var tasks = [];
    var isGM = me.role === 'corp';
    // GM は「未提出」「埋まらない枠（二次募集）」を一括タスク（上のカード）で片づけるので、店舗ごとには出さない
    me.locationIds.forEach(function (loc) {
      var p = St.openPeriod(S, loc);
      var deadline = St.deadlineOf(S, loc, p);
      var staff = S.users.filter(function (u) { return u.role === 'employee' && u.homeLocationId === loc; });
      var missing = staff.filter(function (u) { var x = St.submissionFor(S, u.id, p); return !(x && x.submittedAt); }).length;
      var hoursLeft = (E.jstMs(deadline) - St.now()) / 3600000;
      if (missing && !isGM) tasks.push({ level: hoursLeft <= 72 ? 'high' : 'low', text: t('taskUnsubmitted', locName(loc), missing, fmtDL(deadline)), act: 'gosubs', v: loc });
      var all = locAssign(loc);
      // 締切を過ぎて、まだ始まっていない期間（確定待ち）: 期限超過の人・不足・未公開
      var closed = E.shiftPeriod(p, -1);
      if (!isGM && closed.start > S.today && St.isClosed(S, loc, closed)) {
        var lateN = staff.filter(function (u) { return St.submissionStatus(S, u, closed) === 'late'; }).length;
        if (lateN) tasks.push({ level: 'mid', text: t('taskLate', locName(loc), periodLabel(closed), lateN), act: 'gosubs', v: loc });
        var cShort = E.periodDates(closed).filter(function (d) { return E.shortages(St.requirementsFor(S, loc, d), all, d).length; }).length;
        if (cShort) tasks.push({ level: 'high', text: t('taskShort', locName(loc), periodLabel(closed), cShort) + '・' + t('publishPlanShort', fmtDT(St.publishPlanOf(S, loc, closed))), act: 'gomake', v: loc });
      }
      var inP = all.filter(function (a) { return a.date >= p.start && a.date <= p.end; });
      // 未公開は期間ごとに分ける。「開く」で、その件数の期間がそのまま開くようにする（受付中の期間とは限らない）
      var unit = St.locationById(S, loc).wishUnit;
      var draftIn = {};
      all.forEach(function (a) { if (a.status !== 'draft') return; var q = E.periodOf(unit, a.date); if (q.end < S.today) return; (draftIn[q.start] = draftIn[q.start] || { p: q, n: 0 }).n++; });
      Object.keys(draftIn).sort().forEach(function (k, i, ks) {
        var x = draftIn[k];
        tasks.push({ level: 'mid', text: t('taskDrafts', locName(loc), periodLabel(x.p), x.n), short: i ? null : t('kDrafts', ks.reduce(function (n, y) { return n + draftIn[y].n; }, 0)), act: 'gomake', v: loc, d: x.p.start });
      });
      var br = inP.filter(function (a) { return !E.breakCheck(a).ok; }).length;
      if (br) tasks.push({ level: 'mid', text: t('taskBreaks', locName(loc), br), short: t('kBreaks', br), act: 'gomake', v: loc });
      var fixedReq = staff.filter(function (u) { var f = (S.profiles[u.id] || {}).fixedRequest; return f && f.status === 'pending'; }).length;
      if (fixedReq) tasks.push({ level: 'mid', text: t('taskFixedReq', locName(loc), fixedReq), short: t('kFixedReq', fixedReq), act: 'gostaff', v: loc });
      var lateReq = S.requests.filter(function (r) { var u = userById(r.userId); return u && u.homeLocationId === loc && !r.done; }).length;
      if (lateReq) tasks.push({ level: 'mid', text: t('taskLateReq', locName(loc), lateReq), short: t('kLateReq', lateReq), act: 'gosubs', v: loc });
    });
    var order = { high: 0, mid: 1, low: 2 };
    return tasks.sort(function (a, b) { return order[a.level] - order[b.level]; });
  }
  /*
   * GM の画面のいちばん上: 全店舗の仮シフト
   *   組む前 … ボタン1つ（全店舗の仮シフトを組む。固定で入りたい人 → 自店の人 → その時間に希望を出しているほかの店の人、の順）
   *   組んだ後 … 「まだ埋まっていない ◯%・◯時間ぶん」と、店舗ごとの行。次に押すボタンは1つ（空きをほかの店のスタッフに募集する）
   *   数字は保存データから毎回数えるので、画面を開き直しても・勤務を直しても、いつも今の数字になる
   */
  var gmCache = { rev: -1 };
  function gmTargets() {
    if (gmCache.rev !== S.rev || gmCache.now !== Math.floor(St.now() / 60000)) {
      var fill = St.activeLocations(S).map(function (l) {
        var p = St.planPeriod(S, l.id);
        return { loc: l.id, period: p, x: St.shortOf(S, l.id, E.periodDates(p)) };
      });
      gmCache = { rev: S.rev, now: Math.floor(St.now() / 60000), chase: St.chaseTargets(S), second: St.secondTargets(S), fill: fill };
    }
    return gmCache;
  }
  function gmFillCard(g) {
    var o = ui.adm.allOpts = ui.adm.allOpts || { clear: true };
    var made = g.fill.filter(function (f) { return f.x.made; });
    var same = g.fill.every(function (f) { return f.period.id === g.fill[0].period.id; }); // 店舗ごとに期間を変えているときは、行に期間を出す
    var html = '<section class="card fill-card" id="allstores"><h2 class="h1">' + esc(same ? t('gmFillTitle', periodLabel(g.fill[0].period)) : t('gmFillTitleMixed')) + '</h2>';
    var how = '<details class="how" data-keep="allhow"' + (keepOpen('allhow') ? ' open' : '') + '><summary>' + esc(made.length ? t('gmRedo') : t('gmHow')) + '</summary>' +
      '<ol class="steps-list"><li>' + esc(t('allStep1')) + '</li><li>' + esc(t('allStep2')) + '</li><li>' + esc(t('allStep3')) + '</li></ol>' +
      '<label class="check"><input type="checkbox" data-act="allclear"' + (o.clear ? ' checked' : '') + '> ' + esc(t('allClear')) + '</label>' +
      (made.length ? '<div class="btn-row"><button type="button" class="btn" data-act="allrun">' + esc(t('gmRedoBtn', g.fill.length)) + '</button></div>' : '') + '</details>';
    if (!made.length) {
      return html + '<p class="fill-none">' + esc(t('fillNone')) + '</p><p class="muted">' + esc(t('gmRunHelp', g.fill.length)) + '</p>' +
        '<button type="button" class="btn btn-primary btn-block" data-act="allrun">' + esc(t('allRun', g.fill.length)) + '</button>' + how + '</section>';
    }
    var sum = sumShort(made.map(function (f) { return f.x; }));
    html += fillBlock(sum, 'lg') + '<h3 class="h3">' + esc(t('fillByStore')) + '</h3>' +
      '<ul class="frows">' + g.fill.map(function (f) {
        return '<li><button type="button" class="frow" data-act="allopen" data-v="' + f.loc + '"><span class="frow-name"><span class="store-dot" style="--store:' + storeColor(f.loc) + '" aria-hidden="true"></span>' + esc(locName(f.loc)) + '</span>' +
          (f.x.made ? fillBar(f.x) + fillSide(f.x) : '<span class="fbar fbar-none" aria-hidden="true"></span><span class="muted small">' + esc(t('fillNone')) + '</span>') +
          (same ? '' : '<span class="frow-sub">' + esc(periodRange(f.period)) + '</span>') + icon('chevron', 'frow-go') + '</button></li>';
      }).join('') + '</ul>';
    // 応募が後から来たときのボタン
    var pend = (S.helpRequests || []).filter(function (q) { return q.status === 'open' && q.date >= S.today && (q.volunteers || []).some(function (v) { return v.status === 'pending'; }) && (q.helpers || []).length < q.count; }).length;
    if (ui.adm.secondResult) html += '<p class="result-line">' + esc(ui.adm.secondResult) + '</p>';
    if (g.second.length) html += '<button type="button" class="btn btn-primary btn-block" data-act="second">' + esc(t(ui.adm.secondResult ? 'gmSecondBtnAgain' : 'gmSecondBtn', fmtQ(sum.short))) + '</button>';
    if (pend) html += '<button type="button" class="btn btn-block" data-act="acceptvol">' + esc(t('acceptVolBtn', pend)) + '</button>';
    if (!sum.short) html += '<p class="muted">' + esc(t('gmNextPublish')) + '</p>';
    return html + how + '</section>';
  }
  // シフト希望をまだ出していない人（全店舗。締切前は催促、締切後は再回収）
  function gmChaseCard(g) {
    var people = g.chase.reduce(function (n, x) { return n + x.uids.length; }, 0);
    if (!people) return '';
    var sendable = g.chase.reduce(function (n, x) { return n + x.sendable.length; }, 0);
    var nextAt = g.chase.filter(function (x) { return !x.sendable.length && x.nextAt; }).map(function (x) { return x.nextAt; }).sort(function (a, b) { return a - b; })[0];
    var byLoc = {};
    g.chase.forEach(function (x) { byLoc[x.loc] = (byLoc[x.loc] || 0) + x.uids.length; });
    return '<section class="card"><div class="row-between"><h2 class="h2">' + esc(t('gmChaseTitle')) + '</h2><strong class="count">' + esc(t('peopleCount', people)) + '</strong></div>' +
      '<p class="small muted">' + Object.keys(byLoc).map(function (k) { return esc(locName(k) + ' ' + byLoc[k]); }).join('・') + '</p>' +
      // 送れる人がいないとき: 催促は次回送信可能な時刻、再回収（1回だけ）は「提出待ち」
      (sendable ? '<button type="button" class="btn btn-block" data-act="chaseall">' + esc(t('gmChaseBtn', sendable)) + '</button>' :
        '<p class="cooldown small">' + esc(nextAt && isFinite(nextAt) ? t('cooldownAll', fmtDT(new Date(nextAt).toISOString())) : t('gmChaseWaiting')) + '</p>') + '</section>';
  }
  // 組む前は「希望を出していない人」を先に、組んだ後は「まだ埋まっていない」を先に出す
  function allStoresCard(me) {
    if (me.role !== 'corp' || !St.activeLocations(S).length) return '';
    var g = gmTargets();
    var made = g.fill.some(function (f) { return f.x.made; });
    return nearCard(me) + (made ? gmFillCard(g) + gmChaseCard(g) : gmChaseCard(g) + gmFillCard(g));
  }

  function tasksView(me) {
    var tasks = tasksFor(me);
    var html = allStoresCard(me) + '<section class="card"><h2 class="h2">' + esc(me.role === 'corp' ? t('tasksStore') : t('tabTasks')) + '</h2><p class="muted small">' + esc(me.role === 'corp' ? t('tasksHelpGM') : t('tasksHelpStore')) + '</p>';
    if (!tasks.length) return html + '<p class="ok-line">' + esc(t('tasksNone')) + '</p></section>';
    html += '<ul class="list tasks">' + tasks.map(function (k) {
      return '<li class="task task-' + k.level + '"><span class="task-dot" aria-hidden="true"></span><span class="task-text">' + esc(k.text) + '</span>' +
        '<button type="button" class="btn btn-sm" data-act="' + k.act + '" data-v="' + esc(k.v) + '"' + (k.d ? ' data-d="' + k.d + '"' : '') + '>' + esc(t('taskOpen')) + '</button></li>';
    }).join('') + '</ul>';
    return html + '</section>';
  }

  // ---------- シフト回収（GM が全店舗共通で設定） ----------
  function collRows(ct, deadline) {
    return [['collCollect', ct.collectAt], ['collDeadline', deadline || ct.deadline], ['collRecollect', ct.recollectAt], ['collRecollectDl', ct.recollectDeadline]].map(function (x) {
      var past = E.isPast(x[1], St.now());
      return '<li class="coll-row' + (past ? ' past' : '') + '"><span class="li-name">' + esc(t(x[0])) + '</span><span class="tnum">' + esc(fmtDL(x[1], true)) + '</span>' + (past ? '<span class="tag">' + esc(t('collPast')) + '</span>' : '') + '</li>';
    }).join('');
  }
  // 日の選び方: 回収する週の月〜日（0〜6）と翌週の月〜日（7〜13）
  function dayOptions(cur) {
    var names = [1, 2, 3, 4, 5, 6, 0].map(wdName);
    var out = '';
    for (var d = 0; d < 14; d++) out += '<option value="' + d + '"' + (d === cur ? ' selected' : '') + '>' + esc((d >= 7 ? t('collNextWeek') : t('collThisWeek')) + '（' + names[d % 7] + '）') + '</option>';
    return out;
  }
  function minuteOptions(cur) {
    var out = '';
    for (var m = 0; m <= 1800; m += 30) out += '<option value="' + m + '"' + (m === cur ? ' selected' : '') + '>' + esc((m >= 1440 ? t('collNext') : '') + (Math.floor(m / 60) % 24) + ':' + (m % 60 < 10 ? '0' : '') + (m % 60)) + '</option>';
    return out;
  }
  function collectSettings() {
    var cur = S.settings.collection;
    var dr = ui.adm.collDraft = ui.adm.collDraft || St.clone(cur);
    var dirty = JSON.stringify(dr) !== JSON.stringify(cur);
    var keys = [['collect', 'collCollect'], ['deadline', 'collDeadline'], ['recollect', 'collRecollect'], ['recollectDeadline', 'collRecollectDl']];
    var order = keys.map(function (k) { return dr[k[0]].day * 1440 + dr[k[0]].min; });
    var bad = order.some(function (v, i) { return i > 0 && v <= order[i - 1]; });
    var html = '<section class="card"><h1 class="h1">' + icon('send') + ' ' + esc(t('tabCollect')) + '</h1><p class="muted small">' + esc(t('collHelp')) + '</p>' +
      '<label class="lbl-inline">' + esc(t('collWeeksBefore')) + sel('', 'data-act="collweeks"', [1, 2, 3, 4].map(function (n) { return '<option value="' + n + '"' + (n === dr.weeksBefore ? ' selected' : '') + '>' + esc(t('collWeeksN', n)) + '</option>'; }).join('')) + '</label>' +
      '<ul class="list set-list">' + keys.map(function (k) {
        return '<li class="set-row"><span class="set-main"><strong>' + esc(t(k[1])) + '</strong><span class="muted small">' + esc(t(k[1] + 'Note')) + '</span></span>' +
          '<span class="range-row">' + sel('', 'data-act="collday" data-k="' + k[0] + '" aria-label="' + esc(t(k[1])) + '"', dayOptions(dr[k[0]].day)) + sel('', 'data-act="collmin" data-k="' + k[0] + '" aria-label="' + esc(t(k[1])) + '"', minuteOptions(dr[k[0]].min)) + '</span></li>';
      }).join('') + '</ul>' +
      (bad ? '<p class="err">' + esc(t('collOrderErr')) + '</p>' : '');
    // 例: 来月と、来週の分
    var exMonth = E.periodOf('month', St.shiftMonth(S.currentMonth, 1) + '-01');
    var exWeek = E.shiftPeriod(E.periodOf('week', S.today), 2);
    html += '<p class="lbl">' + esc(t('collExample')) + '</p>' + [exWeek, exMonth].map(function (p) {
      return '<p class="small"><strong>' + esc(periodLabel(p)) + '</strong></p><ul class="list coll-list">' + collRows(E.collectionTimes(p, dr)) + '</ul>';
    }).join('') +
      '<div class="btn-row"><button type="button" class="btn btn-primary" data-act="collapply"' + (dirty && !bad ? '' : ' disabled') + '>' + esc(t('apply')) + '</button>' +
      (dirty ? '<button type="button" class="btn btn-ghost" data-act="collrevert">' + esc(t('tplRevert')) + '</button>' : '') +
      '<button type="button" class="btn btn-ghost" data-act="colldefault">' + esc(t('collDefault')) + '</button></div>' +
      '<p class="muted small">' + esc(t('collApplyNote')) + '</p></section>';
    return html;
  }


  // ---------- 効果測定（試験運用で見る数字） ----------
  function metricsRows(locs) {
    // 店舗ごとの受付中の期間（週・2週・月は店舗の設定どおり）
    return locs.map(function (l) {
      var p = St.openPeriod(S, l.id);
      return { loc: l.id, period: p, m: St.metrics(S, l.id, p), x: St.shortOf(S, l.id, E.periodDates(p)) };
    });
  }
  function pct(x) { return Math.round(x * 1000) / 10 + '%'; }
  function hrs(x) { return x == null ? '—' : (Math.round(x * 10) / 10) + t('hoursUnit'); }
  function metricsView(locs) {
    var rows = metricsRows(locs);
    var html = '<section class="card"><h1 class="h1">' + icon('overview') + ' ' + esc(t('tabMetrics')) + '</h1><p class="muted small">' + esc(t('metricsHelp')) + '</p>' +

      '<div class="tbl-wrap"><table class="tbl metrics"><thead><tr><th scope="col">' + esc(t('store')) + '</th><th scope="col">' + esc(t('mSubmit')) + '</th><th scope="col">' + esc(t('mShortPct')) + '</th><th scope="col">' + esc(t('mShortHours')) + '</th><th scope="col">' + esc(t('mHelp')) + '</th><th scope="col">' + esc(t('mHelpLead')) + '</th><th scope="col">' + esc(t('mBuild')) + '</th></tr></thead><tbody>' +
      rows.map(function (r) {
        var m = r.m;
        return '<tr><th scope="row"><span class="store-dot" style="--store:' + storeColor(r.loc) + '" aria-hidden="true"></span> ' + esc(locName(r.loc)) + '<br><span class="muted small">' + esc(periodLabel(r.period)) + '</span></th>' +
          '<td class="tnum">' + pct(m.submitRate) + '</td><td class="tnum">' + (r.x.made ? esc(pctText(r.x)) : '—') + '</td><td class="tnum">' + (r.x.made ? fmtQ(r.x.short) + esc(t('hoursUnit')) : '—') + '</td>' +
          '<td class="tnum">' + m.helpFilled + '/' + m.helpN + '</td><td class="tnum">' + hrs(m.helpLeadH) + '</td><td class="tnum">' + hrs(m.buildH) + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<button type="button" class="btn" data-act="metricscsv">' + esc(t('metricsCsv')) + '</button>' +
      '<p class="muted small">' + esc(t('metricsNote')) + '</p></section>';
    return html;
  }
  function metricsCsv(locs) {
    var head = [t('store'), t('period'), t('mCrew'), t('mSubmit'), t('rateOwn'), t('mRate'), t('mUnfilled'), t('mHelpN'), t('mHelpFilled'), t('mHelpLead'), t('mBuild')];
    var lines = [head].concat(metricsRows(locs).map(function (r) {
      var m = r.m;
      var n = function (x, d) { return x == null ? '' : String(Math.round(x * Math.pow(10, d)) / Math.pow(10, d)); };
      return [locName(r.loc), periodLabel(r.period), m.crew, n(m.submitRate * 100, 1), r.x.made ? n(m.ownRate * 100, 1) : '', r.x.made ? n(m.rate * 100, 1) : '', r.x.made ? n(r.x.short / 4, 2) : '', m.helpN, m.helpFilled, n(m.helpLeadH, 1), n(m.buildH, 1)];
    }));
    return '﻿' + lines.map(function (l) { return l.map(function (c) { var v = String(c); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','); }).join('\r\n');
  }

  // ---------- 通知の設定（クールタイム。GM だけ） ----------
  function notifySettings() {
    var cd = S.settings.cooldowns || {};
    var rows = [['remind', 1, 168], ['help', 1, 48], ['broadcast', 1, 48]];
    var html = '<section class="card"><h1 class="h1">' + icon('notify') + ' ' + esc(t('tabNotify')) + '</h1><p class="muted small">' + esc(t('notifyHelp')) + '</p><ul class="list set-list">';
    rows.forEach(function (r) {
      var v = cd[r[0]];
      html += '<li class="set-row"><span class="set-main"><strong>' + esc(t('ntype_' + r[0])) + '</strong><span class="muted small">' + esc(t('cdNote_' + r[0])) + '</span></span>' +
        '<span class="stepper"><button type="button" class="round round-sm" data-act="cdstep" data-k="' + r[0] + '" data-v="-1" aria-label="−"' + (v <= r[1] ? ' disabled' : '') + '>−</button><span class="stp-n tnum">' + v + '</span>' +
        '<button type="button" class="round round-sm" data-act="cdstep" data-k="' + r[0] + '" data-v="1" aria-label="＋"' + (v >= r[2] ? ' disabled' : '') + '>＋</button></span><span class="muted small">' + esc(t('hoursUnit')) + '</span></li>';
    });
    html += '<li class="set-row"><span class="set-main"><strong>' + esc(t('ntype_publish')) + '</strong><span class="muted small">' + esc(t('cdNote_publish')) + '</span></span><span class="tag">' + esc(t('oncePerVersion')) + '</span></li></ul>' +
      '<p class="muted small">' + esc(t('notifyServerNote')) + '</p></section>';
    // 送信履歴（日時つき）
    var log = (S.notifyLog || []).slice().sort(function (a, b) { return b.at - a.at; });
    var groups = [];
    log.forEach(function (e) {
      var g = groups[groups.length - 1];
      if (g && g.type === e.type && g.loc === e.loc && g.caseKey === e.caseKey && Math.abs(g.at - e.at) < 1000) g.n++;
      else groups.push({ type: e.type, loc: e.loc, caseKey: e.caseKey, at: e.at, n: 1 });
    });
    html += '<section class="card"><h2 class="h2">' + icon('hist') + ' ' + esc(t('sendLog')) + '</h2>' + (groups.length ? '<ul class="list">' + groups.slice(0, 40).map(function (g) {
      return '<li><span class="muted small tnum">' + esc(fmtDT(new Date(g.at).toISOString(), true)) + '</span><span class="tag">' + esc(t('ntype_' + g.type)) + '</span><span class="small">' + esc(locName(g.loc) + '・' + t('peopleCount', g.n)) + '</span>' +
        // 1回だけ送る種類（回収・確定など）は、次に送れる時刻が無い
        (isFinite(St.cooldownMs(S, g.type)) ? '<span class="muted small">' + esc(t('nextAt', fmtDT(new Date(g.at + St.cooldownMs(S, g.type)).toISOString()))) + '</span>' : '') + '</li>';
    }).join('') + '</ul>' : '<p class="muted">' + esc(t('sendLogEmpty')) + '</p>') + '</section>';
    return html;
  }

  // ---------- テストデータ（テスト環境だけ） ----------
  function testDataView() {
    if (!St.isTestEnv()) return '<section class="card"><p class="err">' + esc(t('tdProdBlocked')) + '</p></section>';
    var testers = S.users.filter(function (u) { return u.isTester; });
    var crews = testers.filter(function (u) { return u.role === 'employee'; });
    var html = '<section class="card"><h1 class="h1">' + icon('testdata') + ' ' + esc(t('tabTestData')) + '</h1><p class="muted small">' + esc(t('tdHelp')) + '</p>' +
      '<p class="big">' + esc(t('tdCount', testers.length, crews.length)) + '</p>' +
      '<ul class="list">' + St.PATTERNS.map(function (p) {
        var n = crews.filter(function (u) { return u.pattern === p.key; }).length;
        return '<li><span class="li-name">' + esc(p.label) + '</span><span class="tag">' + esc(t('peopleCount', n)) + '</span></li>';
      }).join('') + '</ul>' +
      '<p class="muted small">' + esc(t('tdSafety')) + '</p>';
    if (ui.adm.tdConfirm) {
      html += '<div class="sub-panel warn-card"><p><strong>' + esc(t(ui.adm.tdConfirm === 'del' ? 'tdDelConfirm' : 'tdRegenConfirm', testers.length)) + '</strong></p><div class="btn-row">' +
        '<button type="button" class="btn btn-danger" data-act="' + (ui.adm.tdConfirm === 'del' ? 'tddel' : 'tdregen') + '">' + esc(t('confirmDo')) + '</button>' +
        '<button type="button" class="btn btn-ghost" data-act="tdask" data-v="">' + esc(t('cancel')) + '</button></div></div>';
    } else {
      html += '<div class="btn-row"><button type="button" class="btn" data-act="tdask" data-v="regen">' + esc(t('tdRegen')) + '</button>' +
        '<button type="button" class="btn btn-ghost" data-act="tdask" data-v="del"' + (testers.length ? '' : ' disabled') + '>' + esc(t('tdDelete')) + '</button></div>';
    }
    return html + '</section>';
  }

  // ヘルプとして配置する（依頼元の店舗に未公開で入れる）。本人にお知らせを送る
  function assignHelp(r, uid, via, by) {
    if (!addAssignment(uid, r.fromLoc, r.date, r.from, r.to, null, { help: true, helpFrom: via, helpRequestId: r.id })) return false;
    var a = S.assignments[S.assignments.length - 1];
    var me = currentUser();
    commit(function (s) {
      s.helpRequests.forEach(function (x) {
        if (x.id !== r.id) return;
        x.helpers = x.helpers || [];
        x.helpers.push({ uid: uid, viaLoc: via, assignmentId: a.id, by: by, at: new Date().toISOString() });
        (x.volunteers || []).forEach(function (v) { if (v.uid === uid) v.status = 'accepted'; });
      });
      s.messages.unshift({ id: 'msg' + s.nextId++, locationId: via, fromName: me.name, to: [uid], text: t('helpAssignedMsg', locName(r.fromLoc), helpWhen(r)), at: new Date().toISOString(), readBy: {} });
    }, { type: 'hHelp', loc: r.fromLoc, detail: locName(via) + ' → ' + locName(r.fromLoc) + ' ' + helpWhen(r) + ' ' + userById(uid).name });
    return true;
  }

  function history() {
    var me = currentUser();
    // 店長には自分の店舗の履歴（と全店に関わる変更）だけを出す
    var list = S.audit.filter(function (h) { return me.role === 'corp' || h.loc === '*' || me.locationIds.indexOf(h.loc) >= 0; });
    var html = '<section class="card"><h1 class="h1">' + esc(t('tabHistory')) + '</h1>';
    if (!list.length) return html + '<p class="muted">' + esc(t('historyEmpty')) + '</p></section>';
    return html + '<ul class="list">' + list.slice(0, 200).map(function (h) {
      var when = fmtDT(h.at, true);
      return '<li><span class="muted small tnum">' + esc(when) + '</span><span>' + esc(h.actor) + '</span><span class="tag">' + esc(t(h.type)) + '</span><span class="small">' + esc(h.detail || '') + '</span></li>';
    }).join('') + '</ul></section>';
  }

  // =====================================================================
  // 操作
  // =====================================================================
  function detail(a) { var u = userById(a.userId); return locName(a.locationId) + ' ' + fmtDate(a.date) + ' ' + rangeText(a.from, a.to) + ' ' + (u ? u.name : ''); }

  // 配置する（重複・勤務不可はハード制約として保存の直前にも確かめる）
  function addAssignment(uid, loc, date, from, to, replacing, extra) {
    if (to <= from) { ui.toast = t('errRange'); return false; }
    var a = Object.assign({ userId: uid, locationId: loc, date: date, from: from, to: to, status: 'draft', breaks: E.defaultBreaks(from, to) }, extra || {});
    var others = S.assignments.filter(function (x) { return x.id !== replacing; });
    if (E.conflictsFor(others, a).length) { ui.toast = t('errConflict'); return false; }
    // 勤務不可（本人の希望・勤務不可曜日）の日は、はっきり警告して確認できたときだけ配置する
    if (E.availabilityFor(S.availability, uid, date, from, to, NG()) === 'unavailable') {
      var nm = userById(uid).name;
      if (!window.confirm(t('confirmNgAssign', nm, fmtDate(date), isNg(uid, date) ? t('exNgDay') : t('exUnavailable')))) return false;
      a.ngOverride = true;
    }
    commit(function (s) {
      if (replacing) s.assignments = s.assignments.filter(function (x) { return x.id !== replacing; });
      a.id = St.newId(s);
      s.assignments.push(a);
    }, { type: replacing ? 'hEdit' : 'hAssign', detail: detail(a) });
    return true;
  }

  function autoFillDates(dates) {
    var loc = ui.adm.loc;
    var total = 0;
    var work = S.assignments.slice();
    var added = [];
    // 1段目: 自店のクルーだけで組む（埋まらない分はヘルプで。CLAUDE.md の業務ルール）
    var crew = St.homeCrew(S, loc);
    dates.forEach(function (d) {
      var ctx = { users: crew, availability: S.availability, assignments: St.nearFor(work, loc, d, crew), ngFn: NG() };
      E.autoFill(ctx, loc, d, St.requirementsFor(S, loc, d), { capFor: St.capFor(S) }).forEach(function (a) { work.push(a); added.push(a); total++; });
    });
    if (!total) { ui.toast = t('autoFillNone'); return; }
    commit(function (s) { added.forEach(function (a) { a.id = St.newId(s); s.assignments.push(a); }); },
      { type: 'hAuto', detail: locName(loc) + ' ' + fmtDate(dates[0]) + (dates.length > 1 ? '〜' + fmtDate(dates[dates.length - 1]) : '') + ' +' + total });
    ui.toast = t('autoFillDone', total);
  }

  function doCopyWeek() {
    var loc = ui.adm.loc;
    var d = ui.adm.date;
    var src = S.assignments.filter(function (a) { return a.locationId === loc && a.date === E.addDays(d, -7); });
    var work = S.assignments.slice();
    var add = [];
    src.forEach(function (a) {
      var c = { userId: a.userId, locationId: loc, date: d, from: a.from, to: a.to, status: 'draft', breaks: St.clone(a.breaks || []) };
      if (E.conflictsFor(work, c).length) return;
      if (E.availabilityFor(S.availability, a.userId, d, a.from, a.to, NG()) === 'unavailable') return;
      work.push(c);
      add.push(c);
    });
    commit(function (s) { add.forEach(function (a) { a.id = St.newId(s); s.assignments.push(a); }); }, { type: 'hCopy', detail: locName(loc) + ' ' + fmtDate(d) + ' +' + add.length });
    ui.toast = t('copyDone', add.length);
  }

  function doPublish(scope) {
    var loc = ui.adm.loc;
    var d = ui.adm.date;
    var week = E.weekDates(d);
    var inScope = function (a) { return a.locationId === loc && ((scope === 'day' && a.date === d) || (scope === 'week' && week.indexOf(a.date) >= 0) || (scope === 'month' && a.date.slice(0, 7) === d.slice(0, 7))); };
    var label = scope === 'day' ? fmtDate(d) : scope === 'week' ? weekLabel(d) : ymLabel(d.slice(0, 7));
    commit(function (s) { s.assignments.forEach(function (a) { if (inScope(a)) a.status = 'published'; }); }, { type: 'hPublish', loc: loc, detail: locName(loc) + ' ' + label });
    publishNotify(loc, scope + ':' + (scope === 'day' ? d : scope === 'week' ? week[0] : d.slice(0, 7)), label, S.assignments.filter(inScope));
  }
  /*
   * 確定の通知: 同じ確定版（中身が同じ）には1回だけ。シフトが変わって公開し直したときだけ、もう一度送る
   * 送る相手: その範囲にシフトがある人（ヘルプで入る人を含む）
   */
  function publishNotify(loc, scopeKey, label, list) {
    var me = currentUser();
    var to = list.map(function (a) { return a.userId; }).filter(function (x, i, arr) { return arr.indexOf(x) === i; });
    if (!to.length) { ui.toast = t('publishedDone'); return; }
    var ver = E.publishVersion(list);
    var r = St.send(S, { type: 'publish', loc: loc, caseKey: 'pub:' + scopeKey, version: ver, to: to, fromName: me.name, text: t('publishMsg', locName(loc), label) },
      { type: 'hMessage', loc: loc, actor: me.name, detail: t('ntype_publish') + ' ' + locName(loc) + ' ' + label + ' ' + ver });
    S = r.state;
    ui.toast = r.ok ? t('publishedNotified', r.sent.length) : r.stale ? t('staleBanner') : t('publishedNoResend');
  }

  // ---- 従業員の希望 ----
  // 変える前の状態を取り消し用に積む（この画面の中だけ）
  function changeAvail(me, dates, fn) {
    // 提出済みの期間に変更が入ったら「未提出の変更あり」にする
    var pid = empPeriod(me).id;
    var before = dates.map(function (d) { var r = availRec(me.id, d); return { key: me.id + '|' + d, rec: r ? St.clone(r) : null }; });
    var ok = commit(function (s) {
      dates.forEach(function (d) {
        var key = me.id + '|' + d;
        var next = fn(d, s.availability[key] ? St.clone(s.availability[key]) : null);
        if (next) s.availability[key] = next; else delete s.availability[key];
      });
      var sub = s.submissions[me.id + '|' + pid];
      if (sub && sub.submittedAt) sub.dirty = true;
    });
    if (ok) { ui.emp.undo.push(before); if (ui.emp.undo.length > 30) ui.emp.undo.shift(); }
  }
  // スタンプを1日に押した結果
  function stamped(me, cur) {
    var def = stampDef(me, ui.emp.stamp);
    if (!def) return cur;
    if (def.kind === 'clear') return null;
    if (def.kind === 'unavailable') return cur && cur.status === 'unavailable' ? null : { status: 'unavailable', ranges: [], reason: cur && cur.reason };
    if (!def.ranges.length) return cur;
    var base = cur && cur.status !== 'unavailable' ? (cur.ranges && cur.ranges.length ? cur.ranges : [{ from: 0, to: DAY }]) : [];
    if (cur && cur.status === 'preferred') base = base.map(function (r) { return { from: r.from, to: r.to, pref: true }; });
    // 希望度（◎）は使わない。空欄は「そこまで希望していない」日として扱う
    var ranges = E.applyStamp(base, def.ranges, false);
    return ranges.length ? { status: 'available', ranges: ranges } : null;
  }
  function editRanges(me, fn) {
    var d = ui.emp.day;
    changeAvail(me, [d], function (_, rec) {
      if (!rec) return rec;
      var ranges = (rec.ranges || []).map(function (r) { return { from: r.from, to: r.to, pref: !!r.pref || rec.status === 'preferred' }; });
      fn(ranges);
      ranges = ranges.map(function (r) { var c = { from: r.from, to: r.to }; if (r.pref) c.pref = true; return c; });
      return ranges.length ? { status: 'available', ranges: ranges } : null;
    });
  }
  function bulk(me, kind, wd) {
    var p = empPeriod(me);
    var dates = E.periodDates(p);
    if (kind === 'clear') { changeAvail(me, dates, function () { return null; }); return; }
    if (kind === 'copyprev') {
      // 前の期間の同じ曜日から写す（月は4週前、まだ同じ月なら5週前。週・2週は1期間前）
      changeAvail(me, dates.filter(function (d) { return !isNg(me.id, d); }), function (d) {
        var src;
        if (p.unit === 'month') { src = E.addDays(d, -28); if (src >= p.start) src = E.addDays(d, -35); }
        else src = E.addDays(d, p.unit === 'week' ? -7 : -14);
        var r = availRec(me.id, src);
        return r ? St.clone(r) : null;
      });
      return;
    }
    var target = dates.filter(function (d) {
      var w = E.weekday(d);
      // 勤務不可曜日・例外日には押さない
      if (isNg(me.id, d)) return false;
      if (kind === 'wd') return w === wd;
      return kind === 'weekends' ? (w === 0 || w === 6) : (w !== 0 && w !== 6);
    });
    changeAvail(me, target, function (d, cur) { return stamped(me, cur); });
  }

  // ---- イベント ----
  function onClick(ev) {
    var el = ev.target.closest('[data-act]');
    if (!el || el.disabled || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && el.type !== 'checkbox') || el.tagName === 'TEXTAREA') return;
    var act = el.getAttribute('data-act');
    var v = el.getAttribute('data-v');
    var me = currentUser();
    var A = ui.adm;
    var M = ui.emp;
    ui.toast = '';
    ui.banner = '';
    if (act === 'shiftmenu') ui.focusAct = act;
    if (act !== 'shiftmenu') A.shiftOpen = false; // 店舗の一覧は、ほかのボタンを押したら閉じる
    var scrollTo = null;
    function byId(id) { return S.assignments.filter(function (x) { return x.id === id; })[0]; }
    // AM の権限（GM が「役職」で設定）。権限が無い操作は止める
    var NEED = { publish: 'publish', mkpublish: 'publish', ovadd: 'overrides', ovdel: 'overrides', fxapprove: 'fixedApprove', fxreject: 'fixedApprove', fxsave: 'fixedApprove', fxdel: 'fixedApprove', tplsave: 'templates', tplapply: 'templates', mkfixed: 'publish' };
    NEED.dlsave = NEED.dlext = NEED.dlreset = NEED.lateall = NEED.lateone = 'periodUnit';
    if (NEED[act] && !canDo(NEED[act])) { ui.toast = t('noPerm'); render(); return; }
    // GM だけの操作（テストデータは、アカウントが1つも無いときだけ誰でも作り直せる）
    var gmOnly = { tddel: 1, cdstep: 1, tdregen: S.users.length ? 1 : 0, recollectall: 1, reinfo: 1, acceptvol: 1, nearask: 1, dayask: 1, nearpublish: 1, unitapply: 1, collapply: 1, chaseall: 1, second: 1, allrun: 1 };
    if (gmOnly[act] && !(me && me.role === 'corp')) { ui.toast = t('noPerm'); render(); return; }

    switch (act) {
      case 'login':
      case 'trial': {
        var who = act === 'trial' ? trialUser(v) : null;
        ui.userId = act === 'trial' ? (who && who.id) : document.getElementById('acct').value;
        if (!ui.userId) { ui.toast = t('noAccounts'); break; }
        resetEmp(); resetAdm();
        prefSet({ userId: ui.userId, lang: I.lang });
        window.scrollTo(0, 0);
        break;
      }
      case 'logout': ui.userId = null; prefSet({ lang: I.lang }); break;
      case 'resetask': ui.resetAsk = !!v; break;
      case 'resetall': {
        // テスト全体のリセット。入っていた人のアカウントが作り直した後にもあれば、そのまま続ける
        var keep = ui.userId;
        S = St.reset(); resetEmp(); resetAdm(); ui.dt = {};
        ui.resetAsk = false;
        if (!userById(keep)) { ui.userId = null; prefSet({ lang: I.lang }); }
        ui.toast = t('resetAllDone');
        window.scrollTo(0, 0);
        break;
      }

      // ---- 従業員 ----
      case 'etab': M.tab = v; M.noticeBoxOpen = null; window.scrollTo(0, 0); break;
      // お知らせの1行を開く・閉じる（描き直しても開いたままにする）
      case 'noticeopen': ev.preventDefault(); M.noticeOpen = M.noticeOpen === v ? null : v; break;
      case 'noticebox': ev.preventDefault(); M.noticeBoxOpen = !(M.noticeBoxOpen != null ? M.noticeBoxOpen : M.tab !== 'wish'); break;
      case 'stamp': M.stamp = v; break;
      case 'wishreset': {
        var rp = empPeriod(me);
        if (!window.confirm(t('wishResetConfirm', periodLabel(rp)))) return;
        bulk(me, 'clear');
        M.day = null;
        ui.toast = t('wishResetDone');
        break;
      }
      case 'gosettings': M.tab = 'settings'; scrollTo = v || 'mystamps'; break;
      // ---- 個人設定: スタンプの表示・非表示、勤務不可曜日、例外日 ----
      case 'stampvis': {
        commit(function (s) {
          var pr = s.profiles[me.id] = Object.assign(St.defaultProfile(), s.profiles[me.id]);
          var hs = pr.hiddenStamps = (pr.hiddenStamps || []).slice();
          var hi = hs.indexOf(v);
          if (hi >= 0) hs.splice(hi, 1); else hs.push(v);
        });
        break;
      }
      case 'ngday': {
        var wd0 = Number(v);
        commit(function (s) {
          var pr = s.profiles[me.id] = Object.assign(St.defaultProfile(), s.profiles[me.id]);
          var nd = pr.ngDays = (pr.ngDays || []).slice();
          var ni = nd.indexOf(wd0);
          if (ni >= 0) nd.splice(ni, 1); else nd.push(wd0);
        }, { type: 'hNgDays', detail: me.name });
        break;
      }
      case 'dayex':
      case 'exadd':
      case 'exdel': {
        var exDate = act === 'dayex' ? M.day : act === 'exadd' ? M.exDraft.date : v;
        var exKind = act === 'dayex' ? v : act === 'exadd' ? M.exDraft.kind : 'clear';
        commit(function (s) {
          var pr = s.profiles[me.id] = Object.assign(St.defaultProfile(), s.profiles[me.id]);
          var de = pr.dayExceptions = Object.assign({}, pr.dayExceptions || {});
          if (exKind === 'clear') delete de[exDate]; else de[exDate] = exKind;
        }, { type: 'hNgDays', detail: me.name + ' ' + fmtDate(exDate) + ' ' + (exKind === 'ok' ? t('exOk') : exKind === 'ng' ? t('exNg') : t('exClear')) });
        ui.toast = t('saved');
        break;
      }
      case 'exkind': M.exDraft.kind = v; break;
      case 'msgread': { var mid = el.getAttribute('data-id'); commit(function (s) { s.messages.forEach(function (m) { if (m.id === mid) { m.readBy = m.readBy || {}; m.readBy[me.id] = new Date().toISOString(); } }); }); break; }
      case 'period': M.period = E.shiftPeriod(empPeriod(me), Number(v)); M.day = null; M.undo = []; break;
      case 'periodgo': M.period = E.periodOf(empPeriod(me).unit, v); M.day = null; M.undo = []; break;
      case 'day': {
        var d = el.getAttribute('data-d');
        // 勤務不可曜日・例外日はスタンプを押せない。日の詳細で理由と「この日だけ勤務可能にする」を出す
        if (isNg(me.id, d)) { M.day = d; ui.toast = t('ngDayToast'); scrollTo = 'dayeditor'; break; }
        if (periodEditable(me, empPeriod(me))) {
          changeAvail(me, [d], function (_, cur) { return stamped(me, cur); });
          M.day = d;
        } else M.day = M.day === d ? null : d;
        break;
      }
      case 'undo': {
        var last = M.undo.pop();
        if (last) commit(function (s) { last.forEach(function (x) { if (x.rec) s.availability[x.key] = x.rec; else delete s.availability[x.key]; }); });
        break;
      }
      case 'bulk': bulk(me, v); break;
      case 'bulkwd': bulk(me, 'wd', Number(v)); break;
      case 'rngadd': editRanges(me, function (r) { var l = r[r.length - 1]; r.push(l ? { from: Math.min(l.to, FROM_MAX), to: Math.min(l.to + 240, TO_MAX) } : { from: 600, to: 1080 }); }); break;
      case 'rngdel': editRanges(me, function (r) { r.splice(Number(el.getAttribute('data-i')), 1); }); break;
      case 'custadd': { var lc = M.custom[M.custom.length - 1]; M.custom.push({ from: Math.min(lc.to, FROM_MAX), to: Math.min(lc.to + 180, TO_MAX) }); break; }
      case 'custdel': M.custom.splice(Number(el.getAttribute('data-i')), 1); break;
      case 'custsave': {
        // 個人設定のマイスタンプ編集を開く（空きがあればその枠、無ければ1つ目を上書き候補に）
        var list = S.personalStamps[me.id] || [];
        var free = -1;
        for (var k = 0; k < St.PERSONAL_SLOTS; k++) if (!list[k]) { free = k; break; }
        var r0 = M.custom[0];
        M.editStamp = free >= 0 ? free : 0;
        M.stampDraft = { name: t('customDefaultName'), from: r0.from, to: r0.to, pref: false };
        M.tab = 'settings';
        scrollTo = 'mystamps';
        if (free < 0) ui.toast = t('stampFull');
        break;
      }
      case 'pedit': {
        var i = Number(el.getAttribute('data-i'));
        var cur = (S.personalStamps[me.id] || [])[i];
        M.editStamp = i;
        M.stampDraft = cur ? St.clone(cur) : { name: '', from: 1020, to: 1320, pref: false };
        break;
      }
      case 'pcancel': M.editStamp = null; break;
      case 'psave':
      case 'pclear': {
        var idx = M.editStamp;
        if (act === 'psave' && !M.stampDraft.name.trim()) { ui.toast = t('stampNameRequired'); break; }
        var val = act === 'psave' ? { name: M.stampDraft.name.trim(), from: M.stampDraft.from, to: M.stampDraft.to, pref: !!M.stampDraft.pref } : null;
        commit(function (s) {
          var l = s.personalStamps[me.id] = s.personalStamps[me.id] || [];
          while (l.length < St.PERSONAL_SLOTS) l.push(null);
          l[idx] = val;
        });
        M.editStamp = null;
        if (!val && M.stamp === 'p' + idx) M.stamp = 'morning';
        ui.toast = t('saved');
        break;
      }
      case 'submit': {
        var sp = empPeriod(me);
        commit(function (s) {
          var k = me.id + '|' + sp.id;
          // 提出日時を時刻まで残す。期限後（管理者の許可あり）の提出は late 印を付ける
          s.submissions[k] = Object.assign({}, s.submissions[k] || {}, { submittedAt: St.nowIso(), dirty: false, late: St.isClosed(S, me.homeLocationId, sp) });
        }, { type: 'hSubmit', detail: me.name + ' ' + periodLabel(sp) });
        ui.toast = t('submittedToast');
        break;
      }
      case 'request': {
        var text = (document.getElementById('reqtext').value || '').trim();
        if (!text) return;
        commit(function (s) { s.requests.unshift({ id: 'rq' + s.nextId++, userId: me.id, periodId: empPeriod(me).id, periodLabel: periodLabel(empPeriod(me)), text: text, at: St.nowIso(), done: false }); }, { type: 'hRequest', detail: me.name });
        ui.toast = t('requestSent');
        break;
      }
      case 'minemonth': M.mineMonth = St.shiftMonth(M.mineMonth, Number(v)); M.mineDay = null; break;
      case 'mineday': { var md = el.getAttribute('data-d'); M.mineDay = M.mineDay === md ? null : md; break; }
      case 'smode': M.storeMode = v; break;
      case 'snav': M.storeDate = E.addDays(M.storeDate, Number(v) * (M.storeMode === 'week' ? 7 : 1)); break;

      // ---- 管理者 ----
      case 'tab': A.tab = v; if (v === 'subs') A.subPeriod = null; A.gap = null; A.editing = null; A.moreOpen = false; window.scrollTo(0, 0); break;
      case 'more': A.moreOpen = !A.moreOpen; break;
      case 'shiftmenu': A.shiftOpen = !A.shiftOpen; A.moreOpen = false; break;
      case 'pickstore': A.loc = v; A.gap = null; A.cell = null; A.makePeriod = null; A.subPeriod = null; if (A.tab !== 'shifts') A.tab = 'make'; window.scrollTo(0, 0); break;
      case 'neardays': A.nearDays = Number(v); A.nearResult = null; break;
      case 'neargap': {
        A.loc = el.getAttribute('data-loc'); A.date = el.getAttribute('data-d'); A.tab = 'shifts'; A.view = 'day'; A.cell = null; A.replacing = null;
        var nf = Number(el.getAttribute('data-f'));
        var nt = Number(el.getAttribute('data-t'));
        A.gap = { key: nf + '-' + nt, from: nf, to: nt };
        scrollTo = 'cand';
        break;
      }
      case 'nearpublish': {
        var nd = nearDrafts();
        if (!nd.length) break;
        var ids = {};
        nd.forEach(function (a) { ids[a.id] = 1; });
        var nl = fmtDate(S.today) + '〜' + fmtDate(E.addDays(S.today, 6));
        commit(function (s) { s.assignments.forEach(function (a) { if (ids[a.id]) a.status = 'published'; }); }, { type: 'hPublish', loc: '*', detail: nl + ' ' + nd.length });
        St.activeLocations(S).forEach(function (l) {
          var mine = S.assignments.filter(function (a) { return ids[a.id] && a.locationId === l.id; });
          if (mine.length) publishNotify(l.id, 'near:' + S.today, nl, mine);
        });
        A.nearResult = null;
        ui.toast = t('nearPublished', nd.length);
        break;
      }
      case 'nearask':
      case 'dayask': {
        // ヘルプの募集・再募集は GM の判断だけで出す（だれかの許可を待たない）
        var ad = el.getAttribute('data-d');
        var an = Number(v);
        var askTo = ad ? [{ loc: A.loc, dates: [ad] }] : St.activeLocations(S).map(function (l) {
          return { loc: l.id, dates: nearOf(l.id)[an].gaps.map(function (g) { return g.date; }).filter(function (d, k, arr) { return arr.indexOf(d) === k; }) };
        }).filter(function (x) { return x.dates.length; });
        var ar = St.recruit(S, me.name, askTo, { force: true });
        S = ar.state;
        var atext = ar.ok ? t('gmSecondDone', ar.people, ar.placed) : t('askNobody');
        if (!ar.stale) { if (ad) A.dayResult = { key: A.loc + ad, text: atext }; else { A.nearDays = an; A.nearResult = atext; } }
        ui.toast = ar.ok ? t('gmSecondToast') : ar.stale ? t('staleBanner') : t('askNobody');
        break;
      }
      case 'view': A.view = v; A.gap = null; A.editing = null; break;
      case 'today': A.date = S.today; break;
      case 'anav': {
        var n = Number(v);
        if (A.view === 'month') { var nm = St.shiftMonth(A.date.slice(0, 7), n) + '-01'; A.date = nm; }
        else A.date = E.addDays(A.date, n * (A.view === 'week' ? 7 : 1));
        A.gap = null; A.editing = null; A.cell = null;
        break;
      }
      // 最初の画面の店舗の行: 表で見ている数字の場所へ進む（いちばん近い、組んでいない週か、空きのある日。どちらも無ければ次に組む期間）
      case 'nearstore':
      case 'nearblank': {
        var nw = nearOf(v)[7];
        var blankD = el.getAttribute('data-d') || nw.unmadeDates[0];
        var gapD = nw.gaps.length ? nw.gaps[0].date : null;
        A.loc = v; A.gap = null; A.cell = null; A.subPeriod = null; A.makePeriod = null;
        if (act === 'nearstore' && gapD && !(blankD && blankD <= gapD)) { A.tab = 'shifts'; A.view = 'day'; A.date = gapD; }
        else { A.tab = 'make'; if (blankD) { A.makePeriod = E.periodOf(St.locationById(S, v).wishUnit, blankD); A.makeLoc = v; } }
        window.scrollTo(0, 0);
        break;
      }
      case 'openday': A.date = el.getAttribute('data-d'); A.tab = 'shifts'; A.view = 'day'; A.gap = null; A.cell = null; window.scrollTo(0, 0); break;
      case 'openweek': A.date = el.getAttribute('data-d'); A.tab = 'shifts'; A.view = 'week'; A.gap = null; A.cell = null; break;

      // ---- 固定シフト（管理者） ----
      case 'fxedit': { var fu = el.getAttribute('data-uid'); A.fixedEdit = A.fixedEdit && A.fixedEdit.uid === fu ? null : { uid: fu, days: [], from: 540, to: 840 }; break; }
      case 'fxclose': A.fixedEdit = null; break;
      case 'fxday': { var fdays = A.fixedEdit.days; var fi = fdays.indexOf(Number(v)); if (fi >= 0) fdays.splice(fi, 1); else fdays.push(Number(v)); break; }
      case 'fxsave': {
        var fe = A.fixedEdit;
        var fuser = userById(fe.uid);
        var pat = { id: 'fx' + S.nextId, userId: fe.uid, locationId: fuser.homeLocationId, days: fe.days.slice(), from: fe.from, to: fe.to };
        commit(function (s) { s.nextId++; s.fixedPatterns.push(pat); }, { type: 'hFixed', loc: fuser.homeLocationId, detail: fuser.name + ' ' + fixedText(pat) });
        A.fixedEdit.days = [];
        ui.toast = t('fixedSaved');
        break;
      }
      case 'fxdel': {
        var fdid = el.getAttribute('data-id');
        var fpat = S.fixedPatterns.filter(function (x) { return x.id === fdid; })[0];
        commit(function (s) { s.fixedPatterns = s.fixedPatterns.filter(function (x) { return x.id !== fdid; }); }, { type: 'hFixed', loc: fpat.locationId, detail: '− ' + userById(fpat.userId).name + ' ' + fixedText(fpat) });
        break;
      }
      case 'fxapprove':
      case 'fxreject': {
        var au = userById(el.getAttribute('data-uid'));
        var areq = S.profiles[au.id].fixedRequest;
        commit(function (s) {
          var f = s.profiles[au.id].fixedRequest;
          f.status = act === 'fxapprove' ? 'approved' : 'rejected';
          f.decidedBy = me.name;
          if (act === 'fxapprove') s.fixedPatterns.push({ id: 'fx' + s.nextId++, userId: au.id, locationId: au.homeLocationId, days: f.days.slice(), from: f.from, to: f.to });
          s.messages.unshift({ id: 'msg' + s.nextId++, locationId: au.homeLocationId, fromName: me.name, to: [au.id], text: t(act === 'fxapprove' ? 'fixedApprovedMsg' : 'fixedRejectedMsg', fixedText(f)), at: new Date().toISOString(), readBy: {} });
        }, { type: 'hFixed', loc: au.homeLocationId, detail: au.name + ' ' + fixedText(areq) + ' ' + (act === 'fxapprove' ? t('fixedApprove') : t('fixedReject')) });
        ui.toast = act === 'fxapprove' ? t('fixedApprovedToast') : t('fixedRejectedToast');
        break;
      }
      case 'mkfixed': {
        var mp2 = makePeriodOf(A.loc);
        var res = E.expandFixed(S.fixedPatterns.filter(function (fp) { return fp.locationId === A.loc; }), E.periodDates(mp2), S.availability, S.assignments, NG());
        if (res.add.length) commit(function (s) { res.add.forEach(function (a) { a.id = St.newId(s); s.assignments.push(a); }); }, { type: 'hFixed', detail: locName(A.loc) + ' ' + periodLabel(mp2) + ' +' + res.add.length });
        A.fixedResult = { key: A.loc + mp2.id, added: res.add.length, skipped: res.skipped };
        ui.toast = t('mkFixedResult', res.add.length, res.skipped.length);
        break;
      }

      // ---- テスターの個人設定（ヘルプ・固定の申請） ----
      case 'hpref': commit(function (s) { s.profiles[me.id] = Object.assign({}, s.profiles[me.id], { helpPref: v, helpMax: v === 'limited' ? (s.profiles[me.id].helpMax || 2) : null }); }, { type: 'hHelpPref', detail: me.name + ' ' + t(v === 'no' ? 'helpPrefNo' : v === 'limited' ? 'helpPrefLimited' : 'helpPrefOk') }); ui.toast = t('saved'); break;
      case 'fqday': { var qd = M.fixedDraft.days; var qi = qd.indexOf(Number(v)); if (qi >= 0) qd.splice(qi, 1); else qd.push(Number(v)); break; }
      case 'fqsend': {
        var fdr = M.fixedDraft;
        commit(function (s) { s.profiles[me.id] = Object.assign({}, s.profiles[me.id], { fixedRequest: { days: fdr.days.slice(), from: fdr.from, to: fdr.to, note: (fdr.note || '').trim(), status: 'pending', at: St.nowIso() } }); },
          { type: 'hFixed', detail: me.name + ' ' + fixedText(fdr) + ' ' + t('fixedSend') });
        ui.toast = t('fixedSentToast');
        break;
      }
      case 'fqcancel': commit(function (s) { s.profiles[me.id] = Object.assign({}, s.profiles[me.id], { fixedRequest: null }); }); M.fixedDraft = null; break;

      // ---- 店舗マスター（GM） ----
      case 'blockfilter': A.blockFilter = v; break;
      case 'stbstat': { var sp = v.split(':'); A.storeDraft[Number(sp[0])].blockStatus = sp[1]; break; }
      case 'stactive': { var sl = A.storeDraft[Number(v)]; sl.active = sl.active === false; break; }
      case 'stadd': {
        var maxN = A.storeDraft.reduce(function (m, l) { return Math.max(m, Number(l.id.slice(1)) || 0); }, 0);
        var nl = St.makeLocation({ id: 's' + (maxN + 1), name: t('newStoreName') }, 99);
        nl.block = A.storeDraft[0] ? A.storeDraft[0].block : '';
        A.storeDraft.push(nl);
        break;
      }
      case 'strevert': A.storeDraft = null; break;
      case 'stapply': {
        var sd2 = A.storeDraft;
        if (sd2.some(function (l) { return !l.name.ja.trim(); })) { ui.toast = t('storeNameRequired'); break; }
        commit(function (s) {
          sd2.forEach(function (l) {
            l.name.en = l.name.en && l.name.en !== l.name.ja ? l.name.en : l.name.ja;
            if (!s.templates[l.id]) s.templates[l.id] = { copiedFrom: 'hq', days: St.clone(s.templates.hq.days) };
          });
          s.locations = St.clone(sd2);
          // GM は全店舗を見る
          s.users.forEach(function (u) { if (u.role === 'corp') u.locationIds = s.locations.map(function (l) { return l.id; }); });
        }, { type: 'hStores', loc: '*', detail: sd2.map(function (l) { return l.name.ja + (l.active === false ? '（無効）' : ''); }).join('・') });
        A.storeDraft = null;
        ui.toast = t('applied');
        break;
      }
      // ---- 役職（GM・AM） ----
      case 'rmtitle': { var rp = v.split(':'); A.roleDraft.managers[Number(rp[0])].title = rp[1]; break; }
      case 'rmloc': {
        var rl = v.split(':');
        var ml = A.roleDraft.managers[Number(rl[0])].locationIds;
        var mi = ml.indexOf(rl[1]);
        if (mi >= 0) ml.splice(mi, 1); else ml.push(rl[1]);
        break;
      }
      case 'rmadd': A.roleDraft.managers.push({ id: 'a_m' + S.nextId + '_' + A.roleDraft.managers.length, name: t('newManagerName'), title: 'AM', locationIds: [], isNew: true }); break;
      case 'rmperm': A.roleDraft.perms[v] = !A.roleDraft.perms[v]; break;
      case 'rmrevert': A.roleDraft = null; break;
      case 'rmapply': {
        var rd = A.roleDraft;
        commit(function (s) {
          var allIds = s.locations.map(function (l) { return l.id; });
          rd.managers.forEach(function (m, k) {
            var u = s.users.filter(function (x) { return x.id === m.id; })[0];
            if (!u) { u = { id: m.id, order: 0 }; s.users.push(u); }
            u.name = m.name.trim();
            u.title = m.title;
            u.role = m.title === 'GM' ? 'corp' : 'store';
            u.locationIds = m.title === 'GM' ? allIds.slice() : m.locationIds.slice();
          });
          s.settings.amPerms = St.clone(rd.perms);
          s.nextId++;
        }, { type: 'hRoles', loc: '*', detail: rd.managers.map(function (m) { return m.title + ' ' + m.name; }).join('・') });
        A.roleDraft = null;
        ui.toast = t('applied');
        break;
      }

      // ---- タスクから各画面へ ----
      case 'gosubs': A.tab = 'subs'; A.subPeriod = null; A.loc = v; break;
      case 'gomake': {
        var gd = el.getAttribute('data-d');
        A.tab = 'make'; A.loc = v; A.makeLoc = v;
        A.makePeriod = gd ? E.periodOf(St.locationById(S, v).wishUnit, gd) : null;
        window.scrollTo(0, 0);
        break;
      }
      case 'gostaff': A.tab = 'staff'; A.staffLoc = v; A.loc = v; break;

      // ---- ヘルプ依頼 ----
      case 'helpfrom': {
        // 日表示の不足からヘルプ依頼の画面へ（日付・時間・人数を入れておく）
        A.helpDraft = { loc: A.loc, date: A.date, from: Number(el.getAttribute('data-f')), to: Number(el.getAttribute('data-t')), count: Number(el.getAttribute('data-n')) || 1, note: '' };
        A.tab = 'help';
        scrollTo = 'helpform';
        break;
      }
      case 'hgap': A.helpDraft.from = Number(el.getAttribute('data-f')); A.helpDraft.to = Number(el.getAttribute('data-t')); A.helpDraft.count = Number(el.getAttribute('data-n')) || 1; break;
      case 'hcount': A.helpDraft.count = Math.max(1, Math.min(10, A.helpDraft.count + Number(v))); break;
      case 'hsend': {
        var hd = A.helpDraft;
        // 要請は GM に届く（GM がほかの店舗の希望がある人から送る）
        var hdl = ui.dt && ui.dt['help:' + hd.loc + hd.date] ? dtIso('help:' + hd.loc + hd.date) : E.jstAt(hd.date, 0);
        if (Date.parse(hdl) > Date.parse(E.jstAt(hd.date, hd.from))) { ui.toast = t('helpDeadlineTooLate'); break; }
        if (E.isPast(hdl, St.now())) { ui.toast = t('helpDeadlinePast'); break; }
        var req = { id: 'help' + S.nextId, fromLoc: hd.loc, toGM: true, date: hd.date, from: hd.from, to: hd.to, count: hd.count, note: (hd.note || '').trim(), status: 'open', createdBy: me.name, at: St.nowIso(), deadlineAt: hdl, helpers: [], volunteers: [] };
        commit(function (s) { s.nextId++; s.helpRequests = s.helpRequests || []; s.helpRequests.unshift(req); },
          { type: 'hHelp', loc: hd.loc, detail: locName(hd.loc) + ' ' + helpWhen(req) + ' ' + t('peopleCount', hd.count) + ' → GM' });
        A.helpDraft = null;
        ui.toast = t('helpSentToast');
        break;
      }
      case 'hclose': { var cid = el.getAttribute('data-id'); commit(function (s) { s.helpRequests.forEach(function (r) { if (r.id === cid) r.status = 'closed'; }); }); break; }
      case 'cdstep': {
        var ck = el.getAttribute('data-k');
        var lim = { remind: [1, 168], help: [1, 48], broadcast: [1, 48] }[ck];
        var nv = Math.max(lim[0], Math.min(lim[1], (S.settings.cooldowns[ck] || 1) + Number(v)));
        commit(function (st) { st.settings.cooldowns[ck] = nv; }, { type: 'hNotifySet', loc: '*', detail: t('ntype_' + ck) + ' ' + nv + t('hoursUnit') });
        break;
      }
      case 'tdask': A.tdConfirm = v || null; break;
      case 'allscope': A.allOpts.scope = v; break;
      case 'chaseall': {
        var ch = St.chaseAll(S, me.name);
        S = ch.state;
        ui.toast = ch.ok ? t('gmChaseDone', ch.stores, ch.sent) + (ch.bot ? ' ' + t('botSubmitted', ch.bot) : '') : ch.stale ? t('staleBanner') : t('gmNone');
        break;
      }
      case 'second': {
        var sr = St.secondRecruit(S, me.name, { force: true });
        S = sr.state;
        if (sr.ok) A.secondResult = t('gmSecondDone', sr.people, sr.placed);
        ui.toast = sr.ok ? t('gmSecondToast') : sr.stale ? t('staleBanner') : t('askNobody');
        if (sr.ok) scrollTo = 'allstores';
        break;
      }
      case 'recollectall': {
        var rc = St.recollectAll(S, me.name);
        S = rc.state;
        ui.toast = rc.ok ? t('recollectSent', rc.stores, rc.sent) + (rc.bot ? ' ' + t('botSubmitted', rc.bot) : '') : rc.stale ? t('staleBanner') : t('recollectNoneShort');
        break;
      }
      case 'reinfo': {
        var periods = {};
        St.activeLocations(S).forEach(function (l) { periods[l.id] = St.planPeriod(S, l.id); });
        var ri = St.helpReinfo(S, me.name, { periods: periods });
        S = ri.state;
        ui.toast = ri.ok ? t('reinfoDone', ri.requests, ri.people, ri.volunteered || 0) : ri.stale ? t('staleBanner') : t('reinfoNone');
        break;
      }
      case 'acceptvol': {
        var av = St.acceptVolunteers(S, me.name);
        S = av.state;
        ui.toast = av.ok ? t('acceptVolDone', av.placed) : av.stale ? t('staleBanner') : t('acceptVolNone');
        break;
      }
      case 'collapply': {
        var cd = A.collDraft;
        commit(function (st) { st.settings.collection = St.clone(cd); }, { type: 'hCollect', loc: '*', detail: t('tabCollect') + ' ' + t('applied') });
        A.collDraft = null;
        ui.toast = t('applied');
        break;
      }
      case 'collrevert': A.collDraft = null; break;
      case 'colldefault': A.collDraft = St.clone(St.COLLECTION); break;
      case 'clock': {
        // テスト用: 時刻を進める（この端末だけ。実際の時刻には影響しない）
        var off = St.clockOffset();
        if (v === 'reset') off = 0;
        else if (v === 'next') { var nx = nextEvent(); if (nx) off += nx - St.now() + 60000; }
        else off += Number(v) * 3600000;
        St.setClockOffset(off);
        A.nearResult = A.dayResult = A.secondResult = null; // 前の時刻の「◯名に知らせ…」を残さない（組む週も変わることがある）
        S = St.load();
        var tk = St.tick(S);
        if (tk.ok) S = tk.state;
        ui.toast = t('clockSet', fmtDT(St.nowIso(), true)) + (tk.ok ? ' ' + t('clockCollected', tk.sent) : '');
        break;
      }
      case 'goallstores': A.tab = 'tasks'; scrollTo = 'allstores'; break;
      case 'allclear': A.allOpts.clear = el.checked; break;
      case 'allhelp': A.allOpts.help = el.checked; break;
      case 'metricsscope': A.metricsScope = v; break;
      case 'metricscsv': {
        // 試験運用の記録用に CSV を書き出す（Excel で開けるよう BOM 付き）
        var blob = new Blob([metricsCsv(myLocations(me))], { type: 'text/csv;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var link = document.createElement('a');
        link.href = url;
        link.download = 'sonaria-metrics-' + S.today + '.csv';
        document.body.appendChild(link); link.click(); link.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        ui.toast = t('metricsCsvDone');
        break;
      }
      case 'allopen': A.loc = v; A.tab = 'make'; A.makePeriod = null; ui.toast = t('storeSwitched', locName(v)); window.scrollTo(0, 0); break;
      case 'allrun': {
        if (me.role !== 'corp') break;
        // 重い処理なので、ボタンに「組んでいます」を出してから実行する
        el.disabled = true;
        el.textContent = t('allRunning');
        setTimeout(function () {
          var o = A.allOpts;
          // 店舗ごとの受付中の期間を、固定 → 店舗所属 → その時間帯に希望を出している人（ヘルプ可能）の順に埋める
          var plan = St.planAll(S, { scope: 'open', clear: o.clear, help: true });
          var ok = commit(function (st) {
            if (o.clear) {
              var keep = {};
              plan.stores.forEach(function (x) { keep[x.loc] = x.period; });
              st.assignments = st.assignments.filter(function (a) { var p = keep[a.locationId]; return !(a.status === 'draft' && p && a.date >= p.start && a.date <= p.end); });
            }
            plan.add.forEach(function (a) { a.id = St.newId(st); a.status = 'draft'; st.assignments.push(a); });
            St.linkHelp(st, plan.add, 'gm');
          }, { type: 'hAuto', loc: '*', detail: t('allTitle') + ' +' + plan.add.length + (plan.removed ? ' / −' + plan.removed : '') });
          if (ok) {
            A.secondResult = null;
            A.open = null; // 「組み直す」を閉じて、結果を先に見せる
            ui.toast = t('allToast', plan.stores.length);
          }
          render();
          var card = document.getElementById('allstores');
          if (ok && card) card.scrollIntoView({ block: 'start' });
        }, 30);
        return;
      }
      case 'tddel':
      case 'tdregen': {
        var res = act === 'tddel' ? St.deleteTestData(S) : St.regenerateTestData(S);
        if (!res.ok) { ui.toast = t('tdProdBlocked'); break; }
        S = res.state;
        A.tdConfirm = null;
        ui.toast = act === 'tddel' ? t('tdDeleted') : t('tdRegenerated', S.users.filter(function (u) { return u.isTester; }).length);
        // ログイン中のテスターが消えたらログイン画面に戻る
        if (me && !userById(me.id)) { ui.userId = null; prefSet({ lang: I.lang }); }
        break;
      }
      case 'hrecruit': {
        var rq = S.helpRequests.filter(function (r) { return r.id === el.getAttribute('data-id'); })[0];
        if (!rq) break;
        var cand = S.users.filter(function (u) {
          if (u.role !== 'employee' || u.homeLocationId === rq.fromLoc) return false;
          if ((rq.helpers || []).some(function (x) { return x.uid === u.id; })) return false;
          if (E.conflictsFor(S.assignments, { id: '__p', userId: u.id, date: rq.date, from: rq.from, to: rq.to }).length) return false;
          var st0 = E.availabilityFor(S.availability, u.id, rq.date, rq.from, rq.to, NG());
          return (st0 === 'available' || st0 === 'preferred') && !St.helpBlocked(S, u.id, rq.date);
        }).map(function (u) { return u.id; });
        var fresh = St.cooldownStatus(S, { type: 'help', loc: rq.fromLoc, caseKey: rq.id, to: cand }).send;
        var hr = St.send(S, { type: 'help', loc: rq.fromLoc, caseKey: rq.id, to: fresh.length ? fresh : cand, force: true, fromName: me.name, meta: { helpId: rq.id },
          text: t('helpRecruitMsg', locName(rq.fromLoc), helpWhen(rq), rq.count - (rq.helpers || []).length, fmtDL(helpDeadline(rq))) + (rq.note ? '\n' + rq.note : '') },
          { type: 'hHelp', loc: rq.fromLoc, actor: me.name, detail: t('ntype_help') + ' ' + locName(rq.fromLoc) + ' ' + helpWhen(rq) });
        S = hr.state;
        ui.toast = hr.ok ? t('helpRecruitSent', hr.sent.length) + (hr.bot && hr.bot.volunteered ? ' ' + t('botVolunteered', hr.bot.volunteered) : '') : hr.stale ? t('staleBanner') : t('cooldownAll', fmtDT(new Date(hr.nextAt).toISOString()));
        break;
      }
      case 'hvol':
      case 'hvolcancel': {
        var vid = el.getAttribute('data-id');
        var vr = S.helpRequests.filter(function (r) { return r.id === vid; })[0];
        if (act === 'hvol' && (!vr || !helpRecruiting(vr))) { ui.toast = t('helpDeadlinePassedShort'); break; }
        commit(function (s) {
          s.helpRequests.forEach(function (r) {
            if (r.id !== vid) return;
            r.volunteers = (r.volunteers || []).filter(function (x) { return x.uid !== me.id; });
            if (act === 'hvol') r.volunteers.push({ uid: me.id, at: St.nowIso(), status: 'pending' });
          });
        }, { type: 'hHelp', loc: vr ? vr.fromLoc : '*', detail: me.name + ' ' + (act === 'hvol' ? t('helpVolunteer') : t('helpVolunteerCancel')) + (vr ? ' ' + locName(vr.fromLoc) + ' ' + helpWhen(vr) : '') });
        ui.toast = act === 'hvol' ? t('helpVolunteered') : t('helpVolunteerCanceled');
        break;
      }
      case 'hgive': {
        var gr = S.helpRequests.filter(function (r) { return r.id === el.getAttribute('data-id'); })[0];
        if (gr && assignHelp(gr, el.getAttribute('data-uid'), el.getAttribute('data-via'), 'manager')) ui.toast = t('helpGiven');
        break;
      }
      case 'showwish': A.showWish = el.checked; prefSet(Object.assign(prefGet(), { showWish: A.showWish })); break;

      // ---- シフト作成 ----
      case 'mperiod': A.makePeriod = E.shiftPeriod(makePeriodOf(A.loc), Number(v)); break;
      case 'unit': A.unitDraft = v; break;
      case 'unitrevert': A.unitDraft = null; break;
      case 'unitapply': {
        // 反映を押したときだけ、全店舗の「希望を集める単位」を変える（入力済みの希望は日付ごとに残る）
        var ud = A.unitDraft;
        if (!ud || me.role !== 'corp') break;
        commit(function (s) { s.locations.forEach(function (l) { l.wishUnit = ud; }); }, { type: 'hUnit', loc: '*', detail: t('ctxAllStores', St.activeLocations(S).length) + ' ' + unitLabel(ud) });
        A.unitDraft = null; A.makePeriod = null; A.subPeriod = null;
        ui.toast = t('applied');
        break;
      }
      case 'mkclear': A.mkClear = el.checked; break;
      case 'mkauto': {
        var mp = makePeriodOf(A.loc);
        if (A.mkClear) commit(function (s) { s.assignments = s.assignments.filter(function (a) { return !(a.locationId === A.loc && a.status === 'draft' && a.date >= mp.start && a.date <= mp.end); }); });
        autoFillDates(E.periodDates(mp));
        break;
      }
      // ヘルプ（2段目）: GM はほかの店舗のクルーで直接埋める。AM は不足を GM にまとめて要請する
      case 'mkhelpfill': {
        if (me.role !== 'corp') break;
        var hp = makePeriodOf(A.loc);
        var hadd = helpFillFor(A.loc, hp);
        helpCache = null;
        if (!hadd.length) { ui.toast = t('mkHelpNone'); break; }
        commit(function (st) { hadd.forEach(function (a) { a.id = St.newId(st); a.status = 'draft'; st.assignments.push(a); }); St.linkHelp(st, hadd, 'gm'); },
          { type: 'hHelp', loc: A.loc, detail: t('mkHelpFill') + ' ' + locName(A.loc) + ' ' + periodLabel(hp) + ' +' + hadd.length });
        ui.toast = t('mkHelpFilled', hadd.length);
        break;
      }
      case 'mkhelpask': {
        var ap = makePeriodOf(A.loc);
        var cur = S.assignments.filter(function (a) { return a.locationId === A.loc; });
        var gl = St.gapsOf(S, A.loc, E.periodDates(ap), cur).filter(function (g) { return g.to - g.from >= 60 && g.date >= S.today; });
        var open = (S.helpRequests || []).filter(function (r) { return r.fromLoc === A.loc && r.status === 'open'; });
        gl = gl.filter(function (g) { return !open.some(function (r) { return r.date === g.date && r.from === g.from && r.to === g.to; }); });
        if (!gl.length) break;
        commit(function (st) {
          gl.forEach(function (g) {
            // 募集期限は前日の 24:00（過ぎていれば勤務の開始まで）
            var dl = E.jstAt(g.date, 0);
            if (E.isPast(dl, St.now())) dl = E.jstAt(g.date, g.from);
            st.helpRequests.unshift({ id: 'help' + st.nextId++, fromLoc: A.loc, toGM: true, date: g.date, from: g.from, to: g.to, count: g.count, note: t('mkHelpAutoNote'), status: 'open', createdBy: me.name, at: St.nowIso(), deadlineAt: dl, helpers: [], volunteers: [] });
          });
        }, { type: 'hHelp', loc: A.loc, detail: locName(A.loc) + ' ' + periodLabel(ap) + ' ' + t('mkHelpAsk', gl.length) + ' → GM' });
        ui.toast = t('mkHelpAsked', gl.length);
        break;
      }
      case 'mkpublish': {
        var pp = makePeriodOf(A.loc);
        var inP = function (a) { return a.locationId === A.loc && a.date >= pp.start && a.date <= pp.end; };
        commit(function (s) { s.assignments.forEach(function (a) { if (inP(a)) a.status = 'published'; }); },
          { type: 'hPublish', loc: A.loc, detail: locName(A.loc) + ' ' + periodLabel(pp) });
        publishNotify(A.loc, 'period:' + pp.id, periodLabel(pp), S.assignments.filter(inP));
        break;
      }
      case 'goremind': A.tab = 'subs'; A.subPeriod = makePeriodOf(A.loc); A.subPeriodLoc = A.loc; break;

      // ---- 例外（ワンオペなど） ----
      case 'ovkind': A.ovDraft.kind = v; A.ovDraft.count = v === 'oneop' ? 1 : v === 'closed' ? 0 : Math.max(2, A.ovDraft.count); break;
      case 'ovadd': {
        var od = A.ovDraft;
        // 深夜帯（22:00〜翌9:00）のワンオペは禁止
        if (St.nightOneop({ from: od.from, to: od.to, count: od.kind === 'oneop' ? 1 : od.count })) { ui.toast = t('oneopNightBan'); break; }
        var item = { id: 'ov' + S.nextId, locationId: od.loc, date: od.date, from: od.from, to: od.to, count: od.kind === 'oneop' ? 1 : od.kind === 'closed' ? 0 : od.count, kind: od.kind };
        commit(function (s) { s.nextId++; s.overrides.push(item); },
          { type: 'hOverride', detail: locName(od.loc) + ' ' + fmtDate(od.date) + ' ' + rangeText(od.from, od.to) + ' ' + (item.count === 1 ? t('oneop') : t('ovCount', item.count)) });
        ui.toast = t('applied');
        break;
      }
      case 'ovdel': {
        var oid = el.getAttribute('data-id');
        var ovx = S.overrides.filter(function (o) { return o.id === oid; })[0];
        commit(function (s) { s.overrides = s.overrides.filter(function (o) { return o.id !== oid; }); }, { type: 'hOverride', detail: '− ' + locName(ovx.locationId) + ' ' + fmtDate(ovx.date) + ' ' + rangeText(ovx.from, ovx.to) });
        break;
      }

      // ---- スタッフ ----
      case 'stafffilter': A.staffLoc = v; break;
      case 'staffstore': A.staffLoc = v || null; A.staffOpen = null; if (v && v !== 'inactive') A.loc = v; break;
      case 'staffopen': A.staffOpen = A.staffOpen === v ? null : v; break;
      case 'staffsup': {
        var su = userById(el.getAttribute('data-uid'));
        var sd = A.staffDraft[su.id] = A.staffDraft[su.id] || { home: su.homeLocationId, support: su.supportLocationIds.slice() };
        var ix = sd.support.indexOf(v);
        if (ix >= 0) sd.support.splice(ix, 1); else sd.support.push(v);
        break;
      }
      case 'staffrevert': A.staffDraft = {}; break;
      case 'staffapply': {
        var drafts = A.staffDraft;
        var moved = [];
        commit(function (s) {
          s.users.forEach(function (u) {
            var dd = drafts[u.id];
            if (!dd) return;
            if (dd.home !== u.homeLocationId) moved.push(u.name + ' ' + locName(u.homeLocationId) + '→' + locName(dd.home));
            u.homeLocationId = dd.home;
            u.supportLocationIds = dd.support.filter(function (l) { return l !== dd.home; });
          });
        }, { type: 'hStaff', detail: Object.keys(drafts).length + '名' });
        A.staffDraft = {};
        ui.toast = t('applied');
        break;
      }

      // ---- 未提出者へのメッセージ ----
      case 'subperiod': A.subPeriod = E.shiftPeriod(A.subPeriod, Number(v)); break;
      case 'remindpick': {
        var rid2 = el.getAttribute('data-uid');
        var ids = A.remindPick.ids;
        var at = ids.indexOf(rid2);
        if (el.checked && at < 0) ids.push(rid2); else if (!el.checked && at >= 0) ids.splice(at, 1);
        break;
      }
      case 'remindall': {
        var sp2 = A.subPeriod;
        A.remindPick.ids = S.users.filter(function (u) { var x = St.submissionFor(S, u.id, sp2); return u.role === 'employee' && u.homeLocationId === A.loc && !(x && x.submittedAt); }).map(function (u) { return u.id; });
        break;
      }
      case 'remindnone': A.remindPick.ids = []; break;
      case 'remindsend': {
        var text = (A.remindText || '').trim();
        if (!text) { ui.toast = t('remindEmpty'); break; }
        // 保存側でクールタイムを判定して送る（二重タップ・別の端末からの再送も止まる）
        // 締切を過ぎていれば再回収として送り、受けた人が再回収の締切まで出せるようにする（最初の画面の「提出のお願いを送る」と同じ）
        var rk = St.inRecollect(S, A.loc, A.subPeriod) ? 'recollect' : 'remind';
        var rr = St.send(S, { type: rk, loc: A.loc, caseKey: A.subPeriod.id, to: A.remindPick.ids.slice(), text: text, fromName: me.name, until: rk === 'recollect' ? St.collectionOf(S, A.subPeriod).recollectDeadline : null }, { type: 'hMessage', loc: A.loc, actor: me.name, detail: t('ntype_' + rk) + ' ' + locName(A.loc) + ' ' + periodLabel(A.subPeriod) });
        S = rr.state;
        ui.toast = rr.ok ? (rk === 'recollect' ? t('recollectSentN', rr.sent.length) : t('remindSentAt', rr.sent.length, fmtDT(new Date(St.now() + St.cooldownMs(S, 'remind')).toISOString()))) + (rr.bot && rr.bot.submitted ? ' ' + t('botSubmitted', rr.bot.submitted) : '') : rr.stale ? t('staleBanner') : rr.nextAt ? t('cooldownAll', fmtDT(new Date(rr.nextAt).toISOString())) : t('gmChaseWaiting');
        break;
      }
      case 'broadcastsend': {
        var bt = (A.broadcastText || '').trim();
        if (!bt) break;
        var to2 = S.users.filter(function (u) { return u.role === 'employee' && u.homeLocationId === A.loc; }).map(function (u) { return u.id; });
        var br = St.send(S, { type: 'broadcast', loc: A.loc, caseKey: 'b:' + textKey(bt), to: to2, text: bt, fromName: me.name }, { type: 'hMessage', loc: A.loc, actor: me.name, detail: t('ntype_broadcast') + ' ' + locName(A.loc) });
        S = br.state;
        ui.toast = br.ok ? t('broadcastSent', br.sent.length) : br.stale ? t('staleBanner') : t('cooldownAll', fmtDT(new Date(br.nextAt).toISOString()));
        if (br.ok) A.broadcastText = '';
        break;
      }
      // ---- 期限（日時）の変更・延長・期限後の提出 ----
      case 'dlopen': A.dlOpen = !A.dlOpen; break;
      case 'dtpick': setDt(el.getAttribute('data-k'), el.getAttribute('data-part'), Number(v)); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); return;
      case 'dlsave':
      case 'dlext':
      case 'dlreset': {
        var dp = A.subPeriod;
        var key2 = A.loc + '|' + dp.id;
        var cur = St.deadlineOf(S, A.loc, dp);
        var nextIso = act === 'dlsave' ? dtIso('dl:' + A.loc + dp.id) : act === 'dlext' ? new Date(E.jstMs(cur) + Number(v) * 3600000).toISOString() : null;
        // ISO は日本時間の表記にそろえて保存する
        if (nextIso) { var jp = E.jstParts(nextIso); nextIso = E.jstAt(jp.date, jp.minutes); }
        commit(function (st) { if (nextIso) st.periodDeadlines[key2] = nextIso; else delete st.periodDeadlines[key2]; },
          { type: 'hDeadline', loc: A.loc, detail: locName(A.loc) + ' ' + periodLabel(dp) + ' ' + fmtDL(cur, true) + ' → ' + (nextIso ? fmtDL(nextIso, true) : t('dlReset')) });
        ui.dt = {};
        ui.toast = t('dlSaved', fmtDL(St.deadlineOf(S, A.loc, dp), true));
        break;
      }
      case 'lateall':
      case 'lateone': {
        var lp = A.subPeriod;
        var lk = A.loc + '|' + lp.id;
        var luid = el.getAttribute('data-uid');
        commit(function (st) {
          var cur = st.lateAllow[lk] = Object.assign({ all: false, uids: [] }, st.lateAllow[lk] || {});
          if (act === 'lateall') cur.all = !cur.all;
          else { var li = cur.uids.indexOf(luid); if (li >= 0) cur.uids.splice(li, 1); else cur.uids.push(luid); }
        }, { type: 'hDeadline', loc: A.loc, detail: locName(A.loc) + ' ' + periodLabel(lp) + ' ' + t('lateAllow') + (luid ? ' ' + userById(luid).name : '') });
        break;
      }
      case 'onlyactive': A.onlyActive = el.checked; break;
      case 'cell': {
        var uid = el.getAttribute('data-uid');
        var cd = el.getAttribute('data-d');
        A.cell = A.cell && A.cell.uid === uid && A.cell.date === cd ? null : { uid: uid, date: cd };
        if (A.cell) {
          var rec = availRec(uid, cd);
          var rr = rec && rec.status !== 'unavailable' && rec.ranges && rec.ranges[0];
          A.cellRange = rr ? { from: rr.from, to: Math.min(rr.to, rr.from + 540) } : { from: 540, to: 840 };
          scrollTo = 'cellpanel';
        }
        break;
      }
      case 'cellclose': A.cell = null; break;
      case 'qassign':
        if (addAssignment(el.getAttribute('data-uid'), A.loc, A.cell.date, Number(el.getAttribute('data-f')), Number(el.getAttribute('data-t')))) ui.toast = t('assignedToast');
        scrollTo = 'cellpanel';
        break;
      case 'autobreak': { var ab = byId(el.getAttribute('data-id')); commit(function (s) { s.assignments.forEach(function (x) { if (x.id === ab.id) { x.breaks = E.defaultBreaks(x.from, x.to); x.status = 'draft'; } }); }, { type: 'hEdit', detail: detail(ab) }); break; }
      case 'oweek': A.overviewWeek = E.addDays(A.overviewWeek, Number(v) * 7); break;
      case 'onlyshort': A.onlyShort = el.checked; break;
      case 'open': A.loc = el.getAttribute('data-loc'); A.date = el.getAttribute('data-d'); A.tab = 'shifts'; A.view = 'day'; A.gap = null; break;
      case 'gap': {
        var f = Number(el.getAttribute('data-f'));
        var to = Number(el.getAttribute('data-t'));
        var key = f + '-' + to;
        A.replacing = null;
        A.gap = A.gap && A.gap.key === key ? null : { key: key, from: f, to: to };
        if (A.gap) scrollTo = 'cand';
        break;
      }
      case 'gapclose': A.gap = null; A.replacing = null; break;
      case 'assign':
        if (addAssignment(el.getAttribute('data-uid'), A.loc, A.date, A.gap.from, A.gap.to, A.replacing)) { A.gap = null; A.replacing = null; }
        break;
      case 'unassign': {
        var ua = byId(el.getAttribute('data-id'));
        // ヘルプで入れた勤務を外したら、ヘルプ依頼の人数も戻す
        if (ua) commit(function (s) {
          s.assignments = s.assignments.filter(function (x) { return x.id !== ua.id; });
          (s.helpRequests || []).forEach(function (r) { r.helpers = (r.helpers || []).filter(function (h) { return h.assignmentId !== ua.id; }); });
        }, { type: 'hRemove', detail: detail(ua) });
        break;
      }
      case 'replace': { var ra = byId(el.getAttribute('data-id')); A.replacing = ra.id; A.gap = { key: 'r' + ra.id, from: ra.from, to: ra.to }; scrollTo = 'cand'; break; }
      case 'edit': {
        var ea = byId(el.getAttribute('data-id'));
        var b0 = (ea.breaks || [])[0];
        A.editing = ea.id;
        A.editDraft = { from: ea.from, to: ea.to, bfrom: b0 ? b0.from : Math.round((ea.from + ea.to) / 2 / 30) * 30, blen: b0 ? b0.to - b0.from : 0 };
        break;
      }
      case 'editcancel': A.editing = null; break;
      case 'editsave': {
        var cur2 = byId(el.getAttribute('data-id'));
        var ed = A.editDraft;
        var nd = { id: cur2.id, userId: cur2.userId, locationId: cur2.locationId, date: cur2.date, from: ed.from, to: ed.to, breaks: ed.blen ? [{ from: ed.bfrom, to: ed.bfrom + ed.blen }] : [] };
        if (nd.to <= nd.from) { ui.toast = t('errRange'); break; }
        if (E.conflictsFor(S.assignments, nd).length) { ui.toast = t('errConflict'); break; }
        commit(function (s) { s.assignments.forEach(function (x) { if (x.id === nd.id) { x.from = nd.from; x.to = nd.to; x.breaks = nd.breaks; x.status = 'draft'; } }); }, { type: 'hEdit', detail: detail(nd) });
        A.editing = null;
        var bc = E.breakCheck(nd);
        if (!bc.ok) ui.toast = t('breakWarn_' + bc.reason);
        break;
      }
      case 'auto': autoFillDates([A.date]); break;
      case 'autoweek': autoFillDates(E.weekDates(A.date)); break;
      case 'copyweek': doCopyWeek(); break;
      case 'publish': doPublish(v); break;

      // ---- 雛形 ----
      case 'tpltarget':
        if (v !== 'hq' && me.locationIds.indexOf(v) >= 0) A.loc = v;
        if (ui.adm.tplDraft && JSON.stringify(A.tplDraft.days) !== JSON.stringify(S.templates[A.tplDraft.target].days) && !window.confirm(t('tplDiscard'))) return;
        A.tplTarget = v; A.tplDraft = null; A.tplApply = {};
        break;
      case 'tplday': A.tplDay = Number(v); break;
      case 'tplband': {
        var c = A.tplDraft.days[A.tplDay];
        c.bands = c.bands || {};
        c.bands[el.getAttribute('data-id')] = Math.max(0, (c.bands[el.getAttribute('data-id')] || 0) + Number(v));
        break;
      }
      case 'tplxadd': (A.tplDraft.days[A.tplDay].extra = A.tplDraft.days[A.tplDay].extra || []).push({ from: 660, to: 840, count: 1 }); break;
      case 'tplxdel': A.tplDraft.days[A.tplDay].extra.splice(Number(el.getAttribute('data-i')), 1); break;
      case 'tplxc': { var x = A.tplDraft.days[A.tplDay].extra[Number(el.getAttribute('data-i'))]; x.count = Math.max(1, x.count + Number(v)); break; }
      case 'tplcopyday': {
        var src = A.tplDraft.days[A.tplDay];
        WEEK_ORDER.forEach(function (w) {
          var we = w === 0 || w === 6;
          if (v === 'all' || (v === 'weekdays' && !we) || (v === 'weekends' && we)) A.tplDraft.days[w] = St.clone(src);
        });
        ui.toast = t('tplCopiedDay');
        break;
      }
      case 'tplcopy': A.tplDraft.days = St.clone(S.templates[v].days); A.tplDraft.copiedFrom = v; ui.toast = t('tplCopiedToast', locName(v)); break;
      case 'tplrevert': A.tplDraft = null; break;
      case 'tplsave': {
        var dr = A.tplDraft;
        if (WEEK_ORDER.some(function (w) { return (dr.days[w].extra || []).some(function (r) { return r.to <= r.from; }); })) { ui.toast = t('errRange'); break; }
        commit(function (s) {
          s.templates[dr.target].days = St.clone(dr.days);
          if (dr.copiedFrom) s.templates[dr.target].copiedFrom = dr.copiedFrom;
          if (dr.window) s.locations.forEach(function (l) { if (l.id === dr.target) l.window = St.clone(dr.window); });
        }, { type: 'hReq', detail: locName(dr.target) });
        A.tplDraft = null;
        ui.toast = t('reqSaved');
        break;
      }
      case 'tplapplypick': A.tplApply[v] = !A.tplApply[v]; break;
      case 'tplapply': {
        var srcId = A.tplTarget;
        var picked = Object.keys(A.tplApply).filter(function (k) { return A.tplApply[k] && k !== srcId; });
        if (!window.confirm(t('tplApplyConfirm', locName(srcId), picked.map(locName).join('、')))) return;
        commit(function (s) { picked.forEach(function (k) { s.templates[k] = { copiedFrom: srcId, days: St.clone(s.templates[srcId].days) }; }); },
          { type: 'hReq', detail: locName(srcId) + ' → ' + picked.map(locName).join('、') });
        A.tplApply = {};
        ui.toast = t('tplApplied', picked.length);
        break;
      }

      // ---- スタンプ設定 ----
      case 'stpon': A.stampsDraft[Number(el.getAttribute('data-i'))].enabled = el.checked; break;
      case 'stprevert': A.stampsDraft = null; break;
      case 'stpcolor': A.stampsDraft[Number(el.getAttribute('data-i'))].color = v; break;
      case 'allcolor': A.stampsExtra.all = v; break;
      case 'pcolor': A.stampsExtra.personal = v; break;
      case 'stpsave': {
        var sd = A.stampsDraft;
        var sx = A.stampsExtra;
        commit(function (s) { s.settings.stamps = St.clone(sd); s.settings.allColor = sx.all; s.settings.personalColor = sx.personal; s.settings.stampsVersion = (s.settings.stampsVersion || 1) + 1; }, { type: 'hStamps', loc: '*', detail: sd.map(function (x) { return x.name.ja; }).join('・') });
        A.stampsDraft = null;
        ui.toast = t('saved');
        break;
      }
      case 'reqdone': { var rid = el.getAttribute('data-id'); commit(function (s) { s.requests.forEach(function (r) { if (r.id === rid) r.done = true; }); }); break; }
      default: return;
    }
    render();
    if (scrollTo) { var target = document.getElementById(scrollTo); if (target) target.scrollIntoView({ block: 'start' }); }
  }

  function onChange(ev) {
    var el = ev.target;
    var act = el.getAttribute('data-act');
    if (!act || (el.type === 'checkbox' && ['onlyactive', 'onlyshort', 'stpon', 'mkclear', 'remindpick', 'showwish'].indexOf(act) >= 0)) return;
    var me = currentUser();
    var n = Number(el.value);
    var i = Number(el.getAttribute('data-i'));
    var A = ui.adm;
    var M = ui.emp;
    ui.toast = '';
    switch (act) {
      case 'lang': I.lang = el.value; prefSet(Object.assign(prefGet(), { lang: I.lang })); break;
      case 'rng': editRanges(me, function (r) { r[i][el.getAttribute('data-k')] = n; }); break;
      // 文字の入力欄は、保存しても描き直さない（次に押したボタンが消えないように）
      case 'reason': changeAvail(me, [M.day], function (_, rec) { return Object.assign({}, rec, { reason: el.value }); }); return;
      case 'prof': {
        // 希望の働き方（月・週）。入力欄なので描き直さない
        var key = el.getAttribute('data-k');
        commit(function (s) {
          s.profiles[me.id] = Object.assign({}, s.profiles[me.id] || {});
          s.profiles[me.id][key] = el.value === '' ? null : Math.max(0, n);
        });
        ui.toast = t('saved');
        var tt = root.querySelector('.toast');
        if (tt) tt.innerHTML = '<span>' + esc(t('saved')) + '</span>';
        return;
      }
      case 'cust': M.custom[i][el.getAttribute('data-k')] = n; break;
      case 'pfrom': M.stampDraft.from = n; break;
      case 'pto': M.stampDraft.to = n; break;
      case 'sloc': M.storeLoc = el.value; break;
      case 'loc':
        // どの画面で切り替えても、店舗を使う画面（シフト・提出・スタッフ・雛形）はすべてこの店舗にそろえる
        A.loc = el.value; A.gap = null; A.cell = null; A.subPeriod = null; A.makePeriod = null;
        if (A.tab === 'staff') { A.staffLoc = el.value; A.staffOpen = null; }
        if (A.tplTarget && A.tplTarget !== 'hq') { A.tplTarget = el.value; A.tplDraft = null; A.tplApply = {}; }
        ui.toast = t('storeSwitched', locName(el.value));
        break;
      case 'cellf': A.cellRange.from = n; break;
      case 'cellt': A.cellRange.to = n; break;
      case 'gapf': A.gap.from = n; break;
      case 'gapt': A.gap.to = n; break;
      case 'editf': A.editDraft.from = n; break;
      case 'editt': A.editDraft.to = n; break;
      case 'editbf': A.editDraft.bfrom = n; break;
      case 'editbl': A.editDraft.blen = n; break;
      case 'tplwf': A.tplDraft.window.from = n; break;
      case 'tplwt': A.tplDraft.window.to = n; break;
      case 'tplxf': A.tplDraft.days[A.tplDay].extra[i].from = n; break;
      case 'tplxt': A.tplDraft.days[A.tplDay].extra[i].to = n; break;
      case 'stpf': A.stampsDraft[i].from = n; break;
      case 'stpt': A.stampsDraft[i].to = n; break;
      case 'lead': A.unitDraft.lead = n; break;
      case 'ovf': A.ovDraft.from = n; break;
      case 'ovt': A.ovDraft.to = n; break;
      case 'ovdate': if (el.value) A.ovDraft.date = el.value; break;
      case 'ovcount': A.ovDraft.count = Math.max(2, Math.min(20, n || 2)); break;
      case 'staffhome': {
        var su = userById(el.getAttribute('data-uid'));
        var sd = A.staffDraft[su.id] = A.staffDraft[su.id] || { home: su.homeLocationId, support: su.supportLocationIds.slice() };
        sd.home = el.value;
        sd.support = sd.support.filter(function (l) { return l !== el.value; });
        break;
      }
      case 'hloc': A.helpDraft.loc = el.value; break;
      case 'collweeks': ui.adm.collDraft.weeksBefore = Number(el.value); break;
      case 'collday': ui.adm.collDraft[el.getAttribute('data-k')].day = Number(el.value); break;
      case 'collmin': ui.adm.collDraft[el.getAttribute('data-k')].min = Number(el.value); break;
      case 'dtdate': if (el.value && ui.dt[el.getAttribute('data-k')]) { ui.dt[el.getAttribute('data-k')].date = el.value; setDt(el.getAttribute('data-k'), 'h', ui.dt[el.getAttribute('data-k')].h); } return;
      case 'fxf': A.fixedEdit.from = n; break;
      case 'fxt': A.fixedEdit.to = n; break;
      case 'fqf': M.fixedDraft.from = n; break;
      case 'tpltargetsel':
        if (A.tplDraft && JSON.stringify(A.tplDraft.days) !== JSON.stringify(S.templates[A.tplDraft.target].days) && !window.confirm(t('tplDiscard'))) { render(); return; }
        A.tplTarget = el.value; A.tplDraft = null; A.tplApply = {};
        break;
      case 'tplcopysel':
        if (!el.value) return;
        A.tplDraft.days = St.clone(S.templates[el.value].days); A.tplDraft.copiedFrom = el.value; ui.toast = t('tplCopiedToast', locName(el.value));
        break;
      case 'exdate': if (el.value) M.exDraft.date = el.value; break;
      case 'fqt': M.fixedDraft.to = n; break;
      case 'hmax': commit(function (s) { s.profiles[me.id].helpMax = n; }); ui.toast = t('saved'); break;
      case 'hdate': if (el.value) A.helpDraft.date = el.value; break;
      case 'hf': A.helpDraft.from = n; break;
      case 'ht': A.helpDraft.to = n; break;
      default: return;
    }
    render();
  }

  // 別のタブ・ウィンドウで保存されたら読み直す（同時編集の上書き対策）
  window.addEventListener('storage', function (e) {
    if (e.key !== St.KEY) return;
    S = St.load();
    ui.banner = t('staleBanner');
    ui.adm.tplDraft = null;
    ui.adm.stampsDraft = null;
    render();
  });
  root.addEventListener('click', onClick);
  // 折りたたみの開閉を覚える（toggle は伝わらないイベントなので、捕まえる段で受ける）
  root.addEventListener('toggle', function (ev) {
    var key = ev.target.getAttribute && ev.target.getAttribute('data-keep');
    if (!key) return;
    ui.adm.open = ui.adm.open || {};
    ui.adm.open[key] = ev.target.open;
  }, true);
  root.addEventListener('change', onChange);
  // 名前などの文字入力は、打つたびに下書きへ入れる（描き直さない）
  root.addEventListener('input', function (ev) {
    var el = ev.target;
    var act = el.getAttribute('data-act');
    var i = Number(el.getAttribute('data-i'));
    if (act === 'pname' && ui.emp.stampDraft) ui.emp.stampDraft.name = el.value;
    else if (act === 'stpname' && ui.adm.stampsDraft) ui.adm.stampsDraft[i].name.ja = el.value;
    else if (act === 'stpshort' && ui.adm.stampsDraft) ui.adm.stampsDraft[i].short.ja = el.value;
    else if (act === 'remindtext') ui.adm.remindText = el.value;
    else if (act === 'broadcasttext') { ui.adm.broadcastText = el.value; clearTimeout(window.__bcT); window.__bcT = setTimeout(function () { var pos = el.selectionStart; render(); var ta = root.querySelector('[data-act="broadcasttext"]'); if (ta) { ta.focus(); ta.selectionStart = ta.selectionEnd = pos; } }, 600); }
    else if (act === 'hnote' && ui.adm.helpDraft) ui.adm.helpDraft.note = el.value;
    else if (act === 'fqnote' && ui.emp.fixedDraft) ui.emp.fixedDraft.note = el.value;
    else if (act === 'stname' && ui.adm.storeDraft) ui.adm.storeDraft[i].name.ja = el.value;
    else if (act === 'stblock' && ui.adm.storeDraft) ui.adm.storeDraft[i].block = el.value;
    else if (act === 'rmname' && ui.adm.roleDraft) ui.adm.roleDraft.managers[i].name = el.value;
  });
  render();
  // 1分ごとに、時刻が来た回収を送る（入力中の画面は描き直さない）
  setInterval(function () {
    var r = St.tick(S);
    if (!r.ok) return;
    S = r.state;
    var a = document.activeElement;
    if (!a || !/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) render();
  }, 60000);
})();
