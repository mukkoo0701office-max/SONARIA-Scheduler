/*
 * SONARIA Scheduler — 画面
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
  var pref = prefGet();
  I.lang = pref.lang || ((navigator.language || 'ja').slice(0, 2) === 'en' ? 'en' : 'ja');
  var ui = { userId: pref.userId || null, banner: '', toast: '', emp: null, adm: null };
  function resetEmp() {
    ui.emp = {
      tab: 'wish', month: null, stamp: 'morning', pref: false, day: null,
      custom: [{ from: 600, to: 1080 }], undo: [], editStamp: null, stampDraft: null,
      mineMonth: null, mineDay: null, storeLoc: null, storeMode: 'week', storeDate: null
    };
  }
  function resetAdm() {
    ui.adm = {
      tab: 'shifts', view: 'week', loc: null, date: null, gap: null, replacing: null, editing: null, editDraft: null,
      cell: null, cellRange: null, onlyActive: true, onlyShort: false, overviewWeek: null,
      tplTarget: null, tplDay: 1, tplDraft: null, tplApply: {}, stampsDraft: null, subMonth: null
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
  function locName(id) {
    if (id === 'hq') return S.templates.hq.name[I.lang] || S.templates.hq.name.ja;
    var l = St.locationById(S, id);
    return l ? (l.name[I.lang] || l.name.ja) : id;
  }
  function stampName(s) { return s.name[I.lang] || s.name.ja; }
  function stampShort(s) { return s.short[I.lang] || s.short.ja; }
  function userById(id) { return S.users.filter(function (u) { return u.id === id; })[0]; }
  function currentUser() { return ui.userId ? userById(ui.userId) : null; }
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
    if (audit) { var me = currentUser(); audit.actor = me ? me.name : ''; }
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
      '<footer class="foot"><button type="button" class="link" data-act="reset">' + esc(t('resetData')) + '</button></footer>';
  }
  function header(me) {
    var langs = I.languages.map(function (l) {
      return '<option value="' + l.code + '"' + (l.code === I.lang ? ' selected' : '') + '>' + esc(l.label) + '</option>';
    }).join('');
    return '<header class="top"><div class="top-in">' +
      '<p class="brand">SONARIA <span>Scheduler</span></p>' +
      '<span class="badge-demo">' + esc(t('demoBadge')) + '</span>' +
      '<div class="top-right">' +
      '<label class="sr-only" for="lang">' + esc(t('language')) + '</label>' +
      '<select id="lang" class="sel sel-sm" data-act="lang">' + langs + '</select>' +
      (me ? '<span class="who">' + esc(me.name) + '</span><button type="button" class="btn btn-sm btn-ghost" data-act="logout">' + esc(t('logout')) + '</button>' : '') +
      '</div></div></header>';
  }

  // ---------- ログイン（テスト用） ----------
  function loginView() {
    var admins = S.users.filter(function (u) { return u.role !== 'employee'; });
    var testers = S.users.filter(function (u) { return u.role === 'employee'; });
    function opt(u) {
      var role = u.role === 'corp' ? t('roleCorpAdmin') : u.role === 'store' ? t('roleStoreManager') : locName(u.homeLocationId);
      return '<option value="' + u.id + '">' + esc(u.name + '（' + role + '）') + '</option>';
    }
    return '<section class="card narrow">' +
      '<h1 class="h1">' + esc(t('loginTitle')) + '</h1>' +
      '<p class="muted">' + esc(t('loginHelp')) + '</p>' +
      '<label class="lbl" for="acct">' + esc(t('account')) + '</label>' +
      '<select id="acct" class="sel">' +
      '<optgroup label="' + esc(t('groupAdmins')) + '">' + admins.map(opt).join('') + '</optgroup>' +
      '<optgroup label="' + esc(t('groupTesters')) + '">' + testers.map(opt).join('') + '</optgroup>' +
      '</select>' +
      '<button type="button" class="btn btn-primary btn-block" data-act="login">' + esc(t('enter')) + '</button>' +
      '</section>';
  }

  // =====================================================================
  // 従業員（テスター）
  // =====================================================================
  function periodMonth() { return St.shiftMonth(S.currentMonth, 1); }
  function canEdit(ym) { var p = S.periods[ym]; return !!p && S.today <= p.deadline; }
  function availRec(uid, d) { return S.availability[uid + '|' + d]; }
  function myAssignments(uid, ym, includeDraft) {
    return S.assignments.filter(function (a) {
      return a.userId === uid && a.date.slice(0, 7) === ym && (includeDraft || a.status === 'published');
    }).sort(function (a, b) { return a.date.localeCompare(b.date) || a.from - b.from; });
  }

  function employeeView(me) {
    var tabs = [['wish', 'tabWish'], ['mine', 'tabMine'], ['store', 'tabStore']];
    var html = '<nav class="seg seg-3" aria-label="' + esc(t('menu')) + '">' + tabs.map(function (x) {
      var on = ui.emp.tab === x[0];
      return '<button type="button" class="seg-btn' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-act="etab" data-v="' + x[0] + '">' + esc(t(x[1])) + '</button>';
    }).join('') + '</nav>';
    if (ui.emp.tab === 'wish') html += wishView(me);
    else if (ui.emp.tab === 'mine') html += mineView(me);
    else html += staffStoreView(me);
    return html;
  }

  // ---------- スタンプ ----------
  // 押すスタンプの中身（時間帯・希望度）
  function stampDef(me, key) {
    var stamps = St.enabledStamps(S);
    var admin = stamps.filter(function (s) { return s.id === key; })[0];
    if (admin) return { kind: 'time', label: stampName(admin), ranges: [{ from: admin.from, to: admin.to }] };
    if (key === 'all') {
      var w = St.locationById(S, me.homeLocationId).window;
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

  // カレンダーの日付に出す短い印（朝・昼・夜・深・全、どれにも当てはまらない時間は開始時刻）
  function dayMarks(me, rec) {
    if (!rec) return '';
    if (rec.status === 'unavailable') return '×';
    var ranges = rec.ranges && rec.ranges.length ? rec.ranges : [{ from: 0, to: DAY }];
    var w = St.locationById(S, me.homeLocationId).window;
    if (E.covers(ranges, [w])) return t('stampAllShort');
    var matched = [];
    var out = '';
    St.enabledStamps(S).forEach(function (s) {
      if (E.covers(ranges, [{ from: s.from, to: s.to }])) { out += stampShort(s); matched.push({ from: s.from, to: s.to }); }
    });
    var rest = E.subtract(ranges, matched);
    // 帯に当てはまらない時間は、帯があれば「＋」だけ、無ければ開始時刻（セルに収まるように）
    if (rest.length) out += out ? '+' : E.splitTime(rest[0].from).text.replace(/^0/, '');
    return out;
  }
  function recPref(rec) { return !!rec && rec.status !== 'unavailable' && (rec.status === 'preferred' || (rec.ranges || []).some(function (r) { return r.pref; })); }

  function wishView(me) {
    var ym = ui.emp.month || periodMonth();
    ui.emp.month = ym;
    var editable = canEdit(ym);
    var sub = S.submissions[me.id + '|' + ym];
    var period = S.periods[ym];
    var html = '<section class="card"><div class="row-between"><h1 class="h1">' + esc(t('myPeriod', ymLabel(ym))) + '</h1>';
    if (period) {
      var state = sub && sub.submittedAt ? (sub.dirty ? 'dirty' : 'done') : 'none';
      html += '<span class="pill ' + (state === 'done' ? 'pill-ok' : 'pill-warn') + '">' + esc(state === 'done' ? t('submitted') : state === 'dirty' ? t('draftChanged') : t('notSubmitted')) + '</span>';
    }
    html += '</div>';
    if (period) html += '<p class="muted">' + esc(t('deadline', fmtDate(period.deadline))) + (sub && sub.submittedAt ? '・' + esc(t('submittedAt', fmtDate(sub.submittedAt))) : '') + '</p>';
    if (!editable) html += '<p class="note">' + esc(period && S.today > period.deadline && ym !== S.currentMonth ? t('afterDeadline') : t('readOnlyMonth')) + '</p>';
    if (editable) html += palette(me);
    html += wishCalendar(me, ym, editable);
    if (editable) html += bulkTools(me);
    html += '</section>';

    if (ui.emp.day && ui.emp.day.slice(0, 7) === ym) html += dayEditor(me, ui.emp.day, editable);
    if (period && editable) html += submitCard(me, ym, sub);
    else if (period && ym !== S.currentMonth) {
      html += '<section class="card"><label class="lbl" for="reqtext">' + esc(t('afterDeadline')) + '</label>' +
        '<textarea id="reqtext" class="inp" rows="3" placeholder="' + esc(t('requestPlaceholder')) + '"></textarea>' +
        '<button type="button" class="btn btn-primary btn-block" data-act="request">' + esc(t('sendRequest')) + '</button></section>';
    }
    return html;
  }

  function palette(me) {
    var cur = ui.emp.stamp;
    function stampBtn(key, name, time, cls) {
      var on = cur === key;
      return '<button type="button" class="stamp' + (cls ? ' ' + cls : '') + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-act="stamp" data-v="' + key + '">' +
        '<span class="stamp-name">' + esc(name) + '</span>' + (time ? '<span class="stamp-time">' + esc(time) + '</span>' : '') + '</button>';
    }
    var html = '<div class="palette" role="group" aria-label="' + esc(t('stampPalette')) + '">';
    html += '<p class="lbl">' + esc(t('stampsAdmin')) + '</p><div class="stamps">';
    St.enabledStamps(S).forEach(function (s) { html += stampBtn(s.id, stampName(s), rangeText(s.from, s.to)); });
    var w = St.locationById(S, me.homeLocationId).window;
    html += stampBtn('all', t('stampAll'), rangeText(w.from, w.to));
    html += '</div><p class="lbl">' + esc(t('stampsMine')) + '</p><div class="stamps">';
    (S.personalStamps[me.id] || []).forEach(function (p, i) {
      if (p) html += stampBtn('p' + i, p.name, rangeText(p.from, p.to) + (p.pref ? ' ◎' : ''), 'stamp-mine');
      else html += '<button type="button" class="stamp stamp-empty" data-act="pedit" data-i="' + i + '"><span class="stamp-name">' + esc(t('stampEmpty')) + '</span><span class="stamp-time">' + esc(t('stampAdd')) + '</span></button>';
    });
    html += '</div><div class="stamps stamps-tools">' +
      stampBtn('custom', t('stampCustom'), t('stampCustomHelp'), 'stamp-tool') +
      stampBtn('unavailable', '× ' + t('stUnavailable'), '', 'stamp-tool stamp-ng') +
      stampBtn('clear', t('stClear'), '', 'stamp-tool') + '</div>';
    var prefOn = ui.emp.pref;
    html += '<button type="button" class="chip chip-pref' + (prefOn ? ' on' : '') + '" aria-pressed="' + prefOn + '" data-act="pref">◎ ' + esc(t('prefToggle')) + '</button>';

    // 本人用スタンプの編集
    if (cur.charAt(0) === 'p' && ui.emp.editStamp === null) {
      html += '<div class="btn-row"><button type="button" class="btn btn-sm" data-act="pedit" data-i="' + cur.slice(1) + '">' + esc(t('stampEdit')) + '</button></div>';
    }
    if (ui.emp.editStamp !== null) html += personalEditor();
    // カスタム時間
    if (cur === 'custom') {
      html += '<div class="sub-panel"><p class="small muted">' + esc(t('customHelp')) + '</p>';
      ui.emp.custom.forEach(function (r, i) {
        html += '<div class="range-row">' + sel('', 'aria-label="' + esc(t('from')) + '" data-act="cust" data-i="' + i + '" data-k="from"', timeOptions(r.from, 0, FROM_MAX)) + '〜' +
          sel('', 'aria-label="' + esc(t('to')) + '" data-act="cust" data-i="' + i + '" data-k="to"', timeOptions(r.to, 30, TO_MAX)) +
          (ui.emp.custom.length > 1 ? '<button type="button" class="btn btn-sm btn-ghost" data-act="custdel" data-i="' + i + '">' + esc(t('removeRange')) + '</button>' : '') + '</div>';
      });
      if (ui.emp.custom.some(function (r) { return r.to <= r.from; })) html += '<p class="err">' + esc(t('errRange')) + '</p>';
      html += '<div class="btn-row"><button type="button" class="btn btn-sm" data-act="custadd">' + esc(t('addRange')) + '</button>' +
        '<button type="button" class="btn btn-sm" data-act="custsave">' + esc(t('customSave')) + '</button></div></div>';
    }
    html += '<p class="muted small">' + esc(t('calendarHelp')) + '</p></div>';
    return html;
  }

  function personalEditor() {
    var d = ui.emp.stampDraft;
    // 保存先の枠を選べる（3つ埋まっているときに上書きする枠を選ぶ）
    var slots = (S.personalStamps[currentUser().id] || []);
    return '<div class="sub-panel"><p class="lbl">' + esc(t('stampSlot')) + '</p><div class="chips">' + [0, 1, 2].map(function (i) {
      var cur = slots[i];
      return chip(ui.emp.editStamp === i, 'pslot', i, esc(t('stampEditTitle', i + 1) + '：' + (cur ? cur.name : t('stampEmpty'))));
    }).join('') + '</div>' +
      '<label class="lbl">' + esc(t('stampNameLabel')) + '<input class="inp" maxlength="12" data-act="pname" value="' + esc(d.name) + '"></label>' +
      '<div class="range-row">' + sel('', 'aria-label="' + esc(t('from')) + '" data-act="pfrom"', timeOptions(d.from, 0, FROM_MAX)) + '〜' +
      sel('', 'aria-label="' + esc(t('to')) + '" data-act="pto"', timeOptions(d.to, 30, TO_MAX)) + '</div>' +
      '<label class="check"><input type="checkbox" data-act="ppref"' + (d.pref ? ' checked' : '') + '> ◎ ' + esc(t('prefLabel')) + '</label>' +
      (d.to <= d.from ? '<p class="err">' + esc(t('errRange')) + '</p>' : '') +
      '<div class="btn-row"><button type="button" class="btn btn-sm btn-primary" data-act="psave"' + (d.to <= d.from ? ' disabled' : '') + '>' + esc(t('save')) + '</button>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-act="pcancel">' + esc(t('cancel')) + '</button>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-act="pclear">' + esc(t('stampDelete')) + '</button></div></div>';
  }

  function monthGrid(ym, cellFn, nav) {
    var dates = E.monthDates(ym);
    var lead = (E.weekday(dates[0]) + 6) % 7;
    var html = '<div class="cal">';
    if (nav) {
      html += '<div class="cal-head">' +
        '<button type="button" class="round" data-act="' + nav.act + '" data-v="-1" aria-label="' + esc(t('prevMonth')) + '"' + (nav.canPrev ? '' : ' disabled') + '>‹</button>' +
        '<p class="cal-title">' + esc(ymLabel(ym)) + '</p>' +
        '<button type="button" class="round" data-act="' + nav.act + '" data-v="1" aria-label="' + esc(t('nextMonth')) + '"' + (nav.canNext ? '' : ' disabled') + '>›</button></div>';
    }
    html += '<div class="cal-grid cal-wd" aria-hidden="true">' + t('weekdaysShort').map(function (w) { return '<span>' + esc(w) + '</span>'; }).join('') + '</div><div class="cal-grid">';
    for (var i = 0; i < lead; i++) html += '<span></span>';
    dates.forEach(function (d) { html += cellFn(d); });
    return html + '</div></div>';
  }

  function wishCalendar(me, ym, editable) {
    var fixed = {};
    myAssignments(me.id, ym, false).forEach(function (a) { fixed[a.date] = true; });
    return monthGrid(ym, function (d) {
      var rec = availRec(me.id, d);
      var st = !rec ? 'none' : rec.status === 'unavailable' ? 'unavailable' : recPref(rec) ? 'preferred' : 'available';
      var marks = dayMarks(me, rec);
      var label = fmtDate(d) + '：' + (rec ? (rec.status === 'unavailable' ? t('stUnavailable') : (rec.ranges || []).map(function (r) { return rangeText(r.from, r.to); }).join('、')) : t('stUnanswered')) + (fixed[d] ? '／' + t('fixed') : '');
      return '<button type="button" class="day st-' + st + (ui.emp.day === d ? ' sel' : '') + (d === S.today ? ' today' : '') + '" data-act="day" data-d="' + d + '" aria-label="' + esc(label) + '">' +
        '<span class="dn">' + Number(d.slice(8)) + '</span>' +
        '<span class="mk" aria-hidden="true">' + esc(marks) + '</span>' +
        (fixed[d] ? '<span class="fxdot" aria-hidden="true"></span>' : '') + '</button>';
    }, { act: 'month', canPrev: ym > S.currentMonth, canNext: ym < periodMonth() });
  }

  function bulkTools(me) {
    var html = '<details class="bulk"><summary>' + esc(t('bulkTitle', stampDef(me, ui.emp.stamp).label)) + '</summary>' +
      '<p class="small muted">' + esc(t('bulkHelp')) + '</p><div class="chips">';
    WEEK_ORDER.forEach(function (w) { html += '<button type="button" class="chip" data-act="bulkwd" data-v="' + w + '">' + esc(t('everyWd', wdName(w))) + '</button>'; });
    html += '</div><div class="btn-row">' +
      '<button type="button" class="btn btn-sm" data-act="bulk" data-v="weekdays">' + esc(t('bulkWeekdays')) + '</button>' +
      '<button type="button" class="btn btn-sm" data-act="bulk" data-v="weekends">' + esc(t('bulkWeekends')) + '</button>' +
      '<button type="button" class="btn btn-sm" data-act="bulk" data-v="prevweek"' + (ui.emp.day ? '' : ' disabled') + '>' + esc(t('bulkPrevWeek')) + '</button>' +
      '<button type="button" class="btn btn-sm" data-act="bulk" data-v="copy">' + esc(t('bulkCopyPrev')) + '</button>' +
      '<button type="button" class="btn btn-sm" data-act="bulk" data-v="clear">' + esc(t('bulkClearAll')) + '</button></div></details>' +
      '<div class="btn-row"><button type="button" class="btn btn-sm" data-act="undo"' + (ui.emp.undo.length ? '' : ' disabled') + '>↶ ' + esc(t('undo')) + '</button></div>';
    return html;
  }

  function dayEditor(me, d, editable) {
    var rec = availRec(me.id, d);
    var html = '<section class="card"><h2 class="h2">' + esc(t('dayEditor', fmtDate(d))) + '</h2>';
    myAssignments(me.id, d.slice(0, 7), false).filter(function (a) { return a.date === d; }).forEach(function (a) {
      html += '<p class="fixed-line"><span class="tag tag-fixed">' + esc(t('fixed')) + '</span> ' + esc(locName(a.locationId) + ' ' + rangeText(a.from, a.to)) + '</p>';
    });
    if (!rec) return html + '<p>' + esc(t('stUnanswered')) + '</p></section>';
    if (rec.status === 'unavailable') {
      html += '<p><span class="tag">' + esc(t('wish')) + '</span> ' + esc(t('stUnavailable')) + '</p>' +
        '<label class="lbl" for="reason">' + esc(t('reason')) + '</label>' +
        '<textarea id="reason" class="inp" rows="2" data-act="reason" placeholder="' + esc(t('reasonPlaceholder')) + '"' + (editable ? '' : ' disabled') + '>' + esc(rec.reason || '') + '</textarea>';
      return html + '</section>';
    }
    html += '<p class="muted small">' + esc(t('dayEditorHelp')) + '</p>';
    (rec.ranges || []).forEach(function (r, i) {
      html += '<div class="range-row">' +
        sel('', 'aria-label="' + esc(t('from')) + '" data-act="rng" data-i="' + i + '" data-k="from"' + (editable ? '' : ' disabled'), timeOptions(r.from, 0, FROM_MAX)) + '〜' +
        sel('', 'aria-label="' + esc(t('to')) + '" data-act="rng" data-i="' + i + '" data-k="to"' + (editable ? '' : ' disabled'), timeOptions(r.to, 30, TO_MAX)) +
        (editable ? '<button type="button" class="chip chip-sm' + (r.pref ? ' on' : '') + '" aria-pressed="' + !!r.pref + '" data-act="rngpref" data-i="' + i + '">◎</button>' +
          '<button type="button" class="btn btn-sm btn-ghost" data-act="rngdel" data-i="' + i + '">' + esc(t('removeRange')) + '</button>' : (r.pref ? ' ◎' : '')) +
        '</div>';
    });
    if ((rec.ranges || []).some(function (r) { return r.to <= r.from; })) html += '<p class="err">' + esc(t('errRange')) + '</p>';
    if (editable) html += '<div class="btn-row"><button type="button" class="btn btn-sm" data-act="rngadd">' + esc(t('addRange')) + '</button></div>';
    return html + '</section>';
  }

  function submitCard(me, ym, sub) {
    var dates = E.monthDates(ym);
    var avail = 0, ng = 0, none = 0;
    dates.forEach(function (d) {
      var r = availRec(me.id, d);
      if (!r) none++; else if (r.status === 'unavailable') ng++; else avail++;
    });
    return '<section class="card"><h2 class="h2">' + esc(t('review')) + '</h2>' +
      '<p class="review"><span>' + esc(t('reviewAvail', avail)) + '</span><span>' + esc(t('reviewNg', ng)) + '</span><span class="' + (none ? 'warn' : '') + '">' + esc(t('reviewNone', none)) + '</span></p>' +
      (none ? '<p class="muted small">' + esc(t('reviewNoneHelp')) + '</p>' : '') +
      '<h3 class="h3">' + esc(t('targets')) + '</h3><div class="grid2">' +
      '<label class="lbl">' + esc(t('targetDays')) + '<input class="inp" type="number" min="0" max="31" inputmode="numeric" data-act="target" data-k="targetDays" value="' + esc(sub && sub.targetDays != null ? sub.targetDays : '') + '"></label>' +
      '<label class="lbl">' + esc(t('targetHours')) + '<input class="inp" type="number" min="0" max="80" inputmode="numeric" data-act="target" data-k="targetHours" value="' + esc(sub && sub.targetHours != null ? sub.targetHours : '') + '"></label>' +
      '</div><p class="muted small">' + esc(t('targetHelp')) + '</p>' +
      '<button type="button" class="btn btn-primary btn-block" data-act="submit">' + esc(sub && sub.submittedAt ? t('resubmit') : t('submit')) + '</button></section>';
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
    var hours = '';
    for (var hh = 0; hh <= 24; hh += 3) hours += '<span style="left:' + (hh / 24 * 100) + '%">' + hh + '</span>';
    return '<div class="scroll-x"><div class="tl"><div class="tl-hours" aria-hidden="true">' + hours + '</div>' + rows.map(function (a) {
      var ax = E.onDayAxis(a, d);
      var u = userById(a.userId);
      return '<div class="tl-row"><span class="tl-bar' + (a.status === 'draft' ? ' draft' : '') + (a.userId === highlight ? ' me' : '') + '" style="left:' + (ax.from / DAY * 100) + '%;width:' + ((ax.to - ax.from) / DAY * 100) + '%">' +
        esc(u.name + ' ' + rangeText(a.from, a.to)) + '</span></div>';
    }).join('') + '</div></div>';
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
      users = St.usersForLocation(S, loc).filter(function (u) {
        if (!ui.adm.onlyActive || people[u.id]) return true;
        return dates.some(function (d) { var r = availRec(u.id, d); return r && r.status !== 'unavailable'; });
      });
    }
    users.sort(function (a, b) { return (people[b.id] ? 1 : 0) - (people[a.id] ? 1 : 0) || a.order - b.order; });
    var html = '<div class="scroll-x"><table class="wk"><thead><tr><th scope="col" class="wk-name">' + esc(t('staff')) + '</th>' +
      dates.map(function (d) { return '<th scope="col"' + (d === S.today ? ' class="is-today"' : '') + '>' + esc(fmtDate(d)) + '</th>'; }).join('') + '</tr>';
    if (!opts.readOnly) {
      // 帯ごとの不足（色だけに頼らず数字で）
      var stamps = St.enabledStamps(S);
      var all = S.assignments.filter(function (a) { return a.locationId === loc; });
      var covs = {};
      dates.concat([E.addDays(dates[6], 1)]).forEach(function (d) { covs[d] = E.coverage(St.requirementsFor(S, loc, d), all, d); });
      stamps.forEach(function (s) {
        html += '<tr class="wk-band"><th scope="row" class="wk-name">' + esc(stampName(s)) + '</th>' + dates.map(function (d) {
          var r = E.bandShortage(covs[d], covs[E.addDays(d, 1)], s);
          if (!r.need) return '<td class="b-none">—</td>';
          return '<td class="' + (r.short > 0 ? 'b-short' : 'b-ok') + '">' + (r.short > 0 ? '−' + r.short : '✓') + '</td>';
        }).join('') + '</tr>';
      });
    }
    html += '</thead><tbody>';
    if (!users.length) html += '<tr><td colspan="8" class="muted">' + esc(t('noAssignments')) + '</td></tr>';
    users.forEach(function (u) {
      var mine = opts.me === u.id;
      html += '<tr' + (mine ? ' class="wk-me"' : '') + '><th scope="row" class="wk-name">' + esc(u.name) + (u.homeLocationId !== loc ? ' <span class="tag">' + esc(t('support')) + '</span>' : '') + '</th>';
      dates.forEach(function (d) {
        var items = list.filter(function (a) { return a.userId === u.id && a.date === d; });
        var inner = items.map(function (a) {
          var bc = E.breakCheck(a);
          return '<span class="wk-shift' + (a.status === 'draft' ? ' draft' : '') + '">' + esc(rangeText(a.from, a.to)) + (!bc.ok && !opts.readOnly ? ' ⚠' : '') + '</span>';
        }).join('');
        if (!opts.readOnly) {
          var rec = availRec(u.id, d);
          var marks = rec ? dayMarks(u, rec) : '';
          inner += '<span class="wk-wish' + (rec && rec.status === 'unavailable' ? ' ng' : '') + (recPref(rec) ? ' pref' : '') + '">' + esc(marks || (rec ? '' : '·')) + '</span>';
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
  function myLocations(me) { return S.locations.filter(function (l) { return me.locationIds.indexOf(l.id) >= 0; }); }
  function adminView(me) {
    var locs = myLocations(me);
    if (!ui.adm.loc || me.locationIds.indexOf(ui.adm.loc) < 0) ui.adm.loc = locs[0].id;
    if (!ui.adm.date) ui.adm.date = S.today;
    var tabs = [['shifts', 'tabShifts'], ['overview', 'tabOverview'], ['tpl', 'tabTemplates']];
    if (me.role === 'corp') tabs.push(['stamps', 'tabStamps']);
    tabs.push(['subs', 'tabSubmissions'], ['hist', 'tabHistory']);
    var html = '<nav class="tabs" aria-label="' + esc(t('menu')) + '">' + tabs.map(function (x) {
      var on = ui.adm.tab === x[0];
      return '<button type="button" class="tab' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-act="tab" data-v="' + x[0] + '">' + esc(t(x[1])) + '</button>';
    }).join('') + '</nav>';
    if (ui.adm.tab === 'shifts') html += shiftsView(me, locs);
    else if (ui.adm.tab === 'overview') html += overview(locs);
    else if (ui.adm.tab === 'tpl') html += tplEditor(me, locs);
    else if (ui.adm.tab === 'stamps') html += stampSettings();
    else if (ui.adm.tab === 'subs') html += submissions(me);
    else html += history();
    return html;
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
      sel('', 'data-act="loc" aria-label="' + esc(t('store')) + '"', locs.map(function (l) { return '<option value="' + l.id + '"' + (l.id === ui.adm.loc ? ' selected' : '') + '>' + esc(locName(l.id)) + '</option>'; }).join('')) +
      '<button type="button" class="btn btn-sm btn-ghost" data-act="today">' + esc(t('todayBtn')) + '</button>' +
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
    var shortDays = 0;
    var grid = monthGrid(ym, function (d) {
      var gaps = E.shortages(St.requirementsFor(S, loc, d), all, d);
      var missing = gaps.reduce(function (s, g) { return s + g.count * (g.to - g.from); }, 0) / 60;
      if (gaps.length) shortDays++;
      var people = {};
      all.forEach(function (a) { if (a.date === d) people[a.userId] = true; });
      var drafts = all.filter(function (a) { return a.date === d && a.status === 'draft'; }).length;
      var wishes = staff.filter(function (u) { var r = availRec(u.id, d); return r && r.status !== 'unavailable'; }).length;
      return '<button type="button" class="day mday ' + (gaps.length ? 'm-short' : 'm-ok') + (d === S.today ? ' today' : '') + '" data-act="openday" data-d="' + d + '" aria-label="' + esc(fmtDate(d) + '：' + (gaps.length ? t('shortHours', Math.round(missing * 10) / 10) : t('ok'))) + '">' +
        '<span class="dn">' + Number(d.slice(8)) + '</span>' +
        '<span class="m1">' + esc(gaps.length ? '−' + Math.round(missing * 10) / 10 + 'h' : '✓') + '</span>' +
        '<span class="m2">' + esc(t('peopleShort', Object.keys(people).length)) + '</span>' +
        '<span class="m3">' + esc(t('wishShort', wishes)) + '</span>' +
        (drafts ? '<span class="m4">' + esc(t('unpublished')) + '</span>' : '') + '</button>';
    });
    return '<section class="card">' + grid +
      '<p class="legend small">' + esc(t('monthLegend')) + '</p>' +
      '<p class="' + (shortDays ? 'warn' : 'ok-line') + '">' + esc(shortDays ? t('monthShortDays', shortDays) : t('monthAllOk')) + '</p>' +
      '<div class="btn-row"><button type="button" class="btn btn-primary" data-act="publish" data-v="month">' + esc(t('publishMonth', ymLabel(ym))) + '</button></div></section>';
  }

  function weekView() {
    var loc = ui.adm.loc;
    var dates = E.weekDates(ui.adm.date);
    var html = '<section class="card"><div class="row-between"><h2 class="h2">' + esc(t('weekTitle')) + '</h2>' +
      '<label class="check"><input type="checkbox" data-act="onlyactive"' + (ui.adm.onlyActive ? ' checked' : '') + '> ' + esc(t('onlyActive')) + '</label></div>' +
      '<p class="small muted">' + esc(t('weekHelp')) + '</p>' +
      weekTable(loc, dates, locAssign(loc), { readOnly: false }) +
      '<p class="legend small">' + esc(t('weekLegend')) + '</p>' +
      '<div class="btn-row"><button type="button" class="btn" data-act="autoweek">' + esc(t('autoFillWeek')) + '</button>' +
      '<button type="button" class="btn btn-primary" data-act="publish" data-v="week">' + esc(t('publishWeek')) + '</button></div></section>';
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
      '<p><span class="tag">' + esc(t('wish')) + '</span> ' + esc(!rec ? t('stUnanswered') : rec.status === 'unavailable' ? t('stUnavailable') + (rec.reason ? '（' + rec.reason + '）' : '') :
        rec.ranges.map(function (r) { return rangeText(r.from, r.to) + (r.pref ? ' ◎' : ''); }).join('、')) + '</p>';
    items.forEach(function (a) {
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
    var st = E.availabilityFor(S.availability, u.id, date, from, to);
    var blocked = conflict || st === 'unavailable';
    var note = conflict ? t('exConflict') : st === 'unavailable' ? t('exUnavailable') : st === 'outside' ? t('warnOutside') : st === 'unanswered' ? t('warnUnanswered') : statusLabel(st);
    return '<button type="button" class="stamp' + (blocked ? ' is-blocked' : st === 'outside' || st === 'unanswered' ? ' is-warn' : ' is-fit') + '" data-act="qassign" data-uid="' + u.id + '" data-f="' + from + '" data-t="' + to + '"' + (blocked ? ' disabled' : '') + '>' +
      '<span class="stamp-name">' + esc(label) + '</span><span class="stamp-time">' + esc(rangeText(from, to)) + '</span><span class="stamp-time">' + esc(note) + '</span></button>';
  }

  function dayView() {
    var loc = ui.adm.loc;
    var d = ui.adm.date;
    var req = St.requirementsFor(S, loc, d);
    var all = locAssign(loc);
    var slots = E.coverage(req, all, d);
    var gaps = E.shortages(req, all, d);
    var overs = E.overages(req, all, d);
    var dayList = all.filter(function (a) { return E.onDayAxis(a, d); })
      .sort(function (a, b) { return (a.date === d ? 1 : 0) - (b.date === d ? 1 : 0) || a.from - b.from; });

    var html = '<section class="card">' + timeline(slots, dayList, d) +
      '<div class="btn-row">' +
      '<button type="button" class="btn" data-act="auto">' + esc(t('autoFill')) + '</button>' +
      '<button type="button" class="btn" data-act="copyweek">' + esc(t('copyLastWeek')) + '</button>' +
      '<button type="button" class="btn btn-primary" data-act="publish" data-v="day">' + esc(t('publishDay')) + '</button></div></section>';

    html += '<section class="card"><h2 class="h2">' + esc(t('shortages')) + '</h2>';
    if (!gaps.length) html += '<p class="ok-line">' + esc(t('noShortage')) + '</p>';
    else {
      html += '<ul class="list">' + gaps.map(function (g) {
        var on = ui.adm.gap && !ui.adm.replacing && ui.adm.gap.key === g.from + '-' + g.to;
        return '<li class="gap"><span class="gap-time tnum">' + esc(rangeText(g.from, g.to)) + '</span><span class="gap-n">' + esc(t('shortLabel', g.count)) + '</span>' +
          '<button type="button" class="btn btn-sm' + (on ? ' btn-primary' : '') + '" aria-expanded="' + !!on + '" data-act="gap" data-f="' + g.from + '" data-t="' + g.to + '">' + esc(t('showCandidates')) + '</button></li>';
      }).join('') + '</ul>';
    }
    if (overs.length) {
      html += '<h3 class="h3">' + esc(t('overages')) + '</h3><ul class="list">' + overs.map(function (o) {
        return '<li><span class="tnum">' + esc(rangeText(o.from, o.to)) + '</span><span class="over-n">' + esc(t('overLabel', o.count)) + '</span></li>';
      }).join('') + '</ul>';
    }
    html += '</section>';
    if (ui.adm.gap) html += candidatePanel(loc, d);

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
      html += '<div class="shift-card' + (a.status === 'draft' ? ' draft' : '') + '"><div class="row-between"><strong>' + esc(u.name) + (u.homeLocationId !== loc ? ' <span class="tag">' + esc(t('support')) + '</span>' : '') + '</strong>' +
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

  function timeline(slots, list, d) {
    var cells = slots.map(function (s) {
      var cls = s.need === 0 && s.have === 0 ? 'c-none' : s.have < s.need ? 'c-short' : s.have > s.need ? 'c-over' : 'c-ok';
      return '<span class="tl-c ' + cls + '" title="' + esc(rangeText(s.from, s.to) + ' ' + t('need') + s.need + ' / ' + t('have') + s.have) + '"></span>';
    }).join('');
    var hours = '';
    for (var hh = 0; hh <= 24; hh += 3) hours += '<span style="left:' + (hh / 24 * 100) + '%">' + hh + '</span>';
    var bars = list.map(function (a) {
      var ax = E.onDayAxis(a, d);
      var u = userById(a.userId);
      var brk = (a.breaks || []).map(function (b) {
        var bx = E.onDayAxis({ date: a.date, from: b.from, to: b.to }, d);
        if (!bx) return '';
        return '<span class="tl-break" style="left:' + ((bx.from - ax.from) / (ax.to - ax.from) * 100) + '%;width:' + ((bx.to - bx.from) / (ax.to - ax.from) * 100) + '%"></span>';
      }).join('');
      return '<div class="tl-row"><span class="tl-bar' + (a.status === 'draft' ? ' draft' : '') + '" style="left:' + (ax.from / DAY * 100) + '%;width:' + ((ax.to - ax.from) / DAY * 100) + '%">' +
        brk + '<span class="tl-label">' + esc(u.name) + (a.to > DAY && a.date === d ? ' →' : '') + '</span></span></div>';
    }).join('');
    var nums = '';
    for (var h1 = 0; h1 < 24; h1++) {
      var worst = 0;
      for (var k = h1 * 4; k < h1 * 4 + 4; k++) worst = Math.max(worst, slots[k].need - slots[k].have);
      nums += '<span class="tl-n' + (worst > 0 ? ' short' : '') + '">' + (worst > 0 ? '−' + worst : '') + '</span>';
    }
    return '<div class="scroll-x"><div class="tl">' +
      '<div class="tl-hours" aria-hidden="true">' + hours + '</div>' +
      '<div class="tl-strip" aria-hidden="true">' + cells + '</div>' +
      '<div class="tl-nums" aria-hidden="true">' + nums + '</div>' + bars + '</div></div>' +
      '<p class="legend small" aria-hidden="true"><span class="lg c-short"></span>' + esc(t('shortages')) + ' <span class="lg c-ok"></span>' + esc(t('ok')) + ' <span class="lg c-over"></span>' + esc(t('overages')) + ' <span class="lg lg-break"></span>' + esc(t('breakPlanned')) + '</p>';
  }

  function candidatePanel(loc, d) {
    var g = ui.adm.gap;
    var others = S.assignments.filter(function (a) { return a.id !== ui.adm.replacing; });
    var ctx = { users: St.usersForLocation(S, loc), availability: S.availability, assignments: others };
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
        ' <span class="muted small">' + esc(t(r.user.position === 'hall' ? 'posHall' : 'posKitchen')) + '</span></span>' +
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
    var html = '<section class="card"><div class="row-between"><h1 class="h1">' + esc(t('tabOverview')) + '</h1>' +
      '<label class="check"><input type="checkbox" data-act="onlyshort"' + (ui.adm.onlyShort ? ' checked' : '') + '> ' + esc(t('onlyShort')) + '</label></div>' +
      navRow('oweek', weekLabel(start)) +
      '<div class="scroll-x"><table class="tbl"><thead><tr><th scope="col">' + esc(t('store')) + '</th>' +
      dates.map(function (d) { return '<th scope="col">' + esc(fmtDate(d)) + '</th>'; }).join('') + '</tr></thead><tbody>';
    locs.forEach(function (l) {
      html += '<tr><th scope="row">' + esc(locName(l.id)) + '</th>';
      dates.forEach(function (d) {
        var gaps = E.shortages(St.requirementsFor(S, l.id, d), locAssign(l.id), d);
        var drafts = S.assignments.filter(function (a) { return a.locationId === l.id && a.date === d && a.status === 'draft'; }).length;
        if (ui.adm.onlyShort && !gaps.length) { html += '<td class="cell-dim">—</td>'; return; }
        var missing = gaps.reduce(function (s, g) { return s + g.count * (g.to - g.from); }, 0) / 60;
        html += '<td><button type="button" class="cellbtn ' + (gaps.length ? 'is-short' : 'is-ok') + '" data-act="open" data-loc="' + l.id + '" data-d="' + d + '">' +
          '<span>' + esc(gaps.length ? t('shortCount', gaps.length) : t('ok')) + '</span>' +
          (gaps.length ? '<span class="small">' + esc(Math.round(missing * 10) / 10 + t('hours')) + '</span>' : '') +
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
    var winChanged = draft.window && JSON.stringify(draft.window) !== JSON.stringify(St.locationById(S, target).window);

    var html = '<section class="card"><h1 class="h1">' + esc(t('tplTitle')) + '</h1><p class="muted small">' + esc(t('tplHelp')) + '</p>' +
      '<div class="chips" role="group" aria-label="' + esc(t('tplTarget')) + '">' + targets.map(function (x) { return chip(x === target, 'tpltarget', x, esc(locName(x))); }).join('') + '</div>';
    if (target !== 'hq') {
      var src = S.templates[target].copiedFrom;
      html += '<p class="muted small">' + esc(src ? t('tplCopiedFrom', locName(src)) : '') + '</p>' +
        '<div class="btn-row">' + (S.templates.hq ? '<button type="button" class="btn btn-sm" data-act="tplcopy" data-v="hq">' + esc(t('tplCopyHq')) + '</button>' : '') +
        locs.filter(function (l) { return l.id !== target; }).map(function (l) { return '<button type="button" class="btn btn-sm btn-ghost" data-act="tplcopy" data-v="' + l.id + '">' + esc(t('tplCopyFrom', locName(l.id))) + '</button>'; }).join('') + '</div>' +
        '<div class="range-row"><span class="lbl-inline">' + esc(t('tplWindow')) + '</span>' +
        sel('', 'data-act="tplwf" aria-label="' + esc(t('from')) + '"', timeOptions(draft.window.from, 0, FROM_MAX)) + '〜' +
        sel('', 'data-act="tplwt" aria-label="' + esc(t('to')) + '"', timeOptions(draft.window.to, 30, DAY + 720)) + '</div>' +
        '<p class="muted small">' + esc(t('tplWindowHelp')) + '</p>';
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
      '<div class="btn-row"><button type="button" class="btn btn-primary" data-act="tplsave"' + (dirty ? '' : ' disabled') + '>' + esc(t('save')) + '</button>' +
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
    return html + '</section>';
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
    if (!ui.adm.stampsDraft) ui.adm.stampsDraft = St.clone(S.settings.stamps);
    var list = ui.adm.stampsDraft;
    var html = '<section class="card"><h1 class="h1">' + esc(t('tabStamps')) + '</h1><p class="muted small">' + esc(t('stampsHelp')) + '</p>';
    var invalid = false;
    list.forEach(function (s, i) {
      if (s.to <= s.from || !s.name.ja.trim()) invalid = true;
      html += '<div class="sub-panel"><label class="check"><input type="checkbox" data-act="stpon" data-i="' + i + '"' + (s.enabled ? ' checked' : '') + '> ' + esc(t('stampEnabled')) + '</label>' +
        '<div class="grid2"><label class="lbl">' + esc(t('stampNameLabel')) + '<input class="inp" maxlength="10" data-act="stpname" data-i="' + i + '" value="' + esc(s.name.ja) + '"></label>' +
        '<label class="lbl">' + esc(t('stampShortLabel')) + '<input class="inp" maxlength="2" data-act="stpshort" data-i="' + i + '" value="' + esc(s.short.ja) + '"></label></div>' +
        '<div class="range-row">' + sel('', 'data-act="stpf" data-i="' + i + '" aria-label="' + esc(t('from')) + '"', timeOptions(s.from, 0, FROM_MAX)) + '〜' +
        sel('', 'data-act="stpt" data-i="' + i + '" aria-label="' + esc(t('to')) + '"', timeOptions(s.to, 30, TO_MAX)) + '</div></div>';
    });
    if (invalid) html += '<p class="err">' + esc(t('errRange')) + '</p>';
    return html + '<div class="btn-row"><button type="button" class="btn btn-primary" data-act="stpsave"' + (invalid ? ' disabled' : '') + '>' + esc(t('save')) + '</button>' +
      '<button type="button" class="btn btn-ghost" data-act="stprevert">' + esc(t('tplRevert')) + '</button></div></section>';
  }

  // ---------- 提出状況・履歴 ----------
  function submissions(me) {
    var ym = ui.adm.subMonth || periodMonth();
    ui.adm.subMonth = ym;
    var staff = S.users.filter(function (u) { return u.role === 'employee' && me.locationIds.indexOf(u.homeLocationId) >= 0; });
    var done = staff.filter(function (u) { var s = S.submissions[u.id + '|' + ym]; return s && s.submittedAt; });
    var missing = staff.filter(function (u) { return done.indexOf(u) < 0; });
    var months = [S.currentMonth, periodMonth()];
    var html = '<section class="card"><div class="row-between"><h1 class="h1">' + esc(t('tabSubmissions')) + '</h1>' +
      sel('', 'data-act="submonth" aria-label="' + esc(t('period')) + '"', months.map(function (m) { return '<option value="' + m + '"' + (m === ym ? ' selected' : '') + '>' + esc(ymLabel(m)) + '</option>'; }).join('')) + '</div>' +
      '<p class="big">' + esc(t('submittedCount', done.length, staff.length)) + '</p>' +
      (S.periods[ym] ? '<p class="muted">' + esc(t('deadline', fmtDate(S.periods[ym].deadline))) + '</p>' : '') +
      '<h2 class="h2">' + esc(t('notSubmittedList')) + '</h2>';
    if (!missing.length) html += '<p class="ok-line">' + esc(t('everyoneSubmitted')) + '</p>';
    else html += '<ul class="list">' + missing.map(function (u) { return '<li><span class="li-name">' + esc(u.name) + '</span><span class="muted">' + esc(locName(u.homeLocationId)) + '</span></li>'; }).join('') + '</ul>';
    html += '</section>';
    var reqs = S.requests.filter(function (r) { var u = userById(r.userId); return u && me.locationIds.indexOf(u.homeLocationId) >= 0; });
    html += '<section class="card"><h2 class="h2">' + esc(t('requests')) + '</h2>';
    if (!reqs.length) html += '<p class="muted">' + esc(t('noRequests')) + '</p>';
    else html += '<ul class="list">' + reqs.map(function (r) {
      return '<li class="req"><span class="li-name">' + esc(userById(r.userId).name) + '</span><span class="muted small">' + esc(ymLabel(r.month)) + '</span>' +
        '<p class="req-text">' + esc(r.text) + '</p>' +
        (r.done ? '<span class="tag tag-fixed">' + esc(t('done')) + '</span>' : '<button type="button" class="btn btn-sm" data-act="reqdone" data-id="' + r.id + '">' + esc(t('markDone')) + '</button>') + '</li>';
    }).join('') + '</ul>';
    return html + '</section>';
  }
  function history() {
    var html = '<section class="card"><h1 class="h1">' + esc(t('tabHistory')) + '</h1>';
    if (!S.audit.length) return html + '<p class="muted">' + esc(t('historyEmpty')) + '</p></section>';
    return html + '<ul class="list">' + S.audit.slice(0, 200).map(function (h) {
      var when = new Intl.DateTimeFormat(I.locale(), { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(h.at));
      return '<li><span class="muted small tnum">' + esc(when) + '</span><span>' + esc(h.actor) + '</span><span class="tag">' + esc(t(h.type)) + '</span><span class="small">' + esc(h.detail || '') + '</span></li>';
    }).join('') + '</ul></section>';
  }

  // =====================================================================
  // 操作
  // =====================================================================
  function detail(a) { var u = userById(a.userId); return locName(a.locationId) + ' ' + fmtDate(a.date) + ' ' + rangeText(a.from, a.to) + ' ' + (u ? u.name : ''); }

  // 配置する（重複・勤務不可はハード制約として保存の直前にも確かめる）
  function addAssignment(uid, loc, date, from, to, replacing) {
    if (to <= from) { ui.toast = t('errRange'); return false; }
    var a = { userId: uid, locationId: loc, date: date, from: from, to: to, status: 'draft', breaks: E.defaultBreaks(from, to) };
    var others = S.assignments.filter(function (x) { return x.id !== replacing; });
    if (E.conflictsFor(others, a).length) { ui.toast = t('errConflict'); return false; }
    if (E.availabilityFor(S.availability, uid, date, from, to) === 'unavailable') { ui.toast = t('exUnavailable'); return false; }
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
    dates.forEach(function (d) {
      var ctx = { users: St.usersForLocation(S, loc), availability: S.availability, assignments: work };
      E.autoFill(ctx, loc, d, St.requirementsFor(S, loc, d)).forEach(function (a) { work.push(a); added.push(a); total++; });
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
      if (E.availabilityFor(S.availability, a.userId, d, a.from, a.to) === 'unavailable') return;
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
    commit(function (s) {
      s.assignments.forEach(function (a) {
        if (a.locationId !== loc) return;
        if ((scope === 'day' && a.date === d) || (scope === 'week' && week.indexOf(a.date) >= 0) || (scope === 'month' && a.date.slice(0, 7) === d.slice(0, 7))) a.status = 'published';
      });
    }, { type: 'hPublish', detail: locName(loc) + ' ' + (scope === 'day' ? fmtDate(d) : scope === 'week' ? weekLabel(d) : ymLabel(d.slice(0, 7))) });
    ui.toast = t('publishedDone');
  }

  // ---- 従業員の希望 ----
  // 変える前の状態を取り消し用に積む（この画面の中だけ）
  function changeAvail(me, dates, fn) {
    var ym = ui.emp.month;
    var before = dates.map(function (d) { var r = availRec(me.id, d); return { key: me.id + '|' + d, rec: r ? St.clone(r) : null }; });
    var ok = commit(function (s) {
      dates.forEach(function (d) {
        var key = me.id + '|' + d;
        var next = fn(d, s.availability[key] ? St.clone(s.availability[key]) : null);
        if (next) s.availability[key] = next; else delete s.availability[key];
      });
      var sub = s.submissions[me.id + '|' + ym];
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
    // 本人用スタンプを選んだときは、そのスタンプの希望度が ui.emp.pref に入っている
    var ranges = E.applyStamp(base, def.ranges, ui.emp.pref);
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
    var ym = ui.emp.month;
    var dates = E.monthDates(ym);
    if (kind === 'clear') { changeAvail(me, dates, function () { return null; }); return; }
    if (kind === 'copy') {
      // 前月の同じ曜日（4週前、なければ5週前）
      changeAvail(me, dates, function (d) {
        var src = E.addDays(d, -28);
        if (src.slice(0, 7) === ym) src = E.addDays(d, -35);
        var r = availRec(me.id, src);
        return r ? St.clone(r) : null;
      });
      return;
    }
    if (kind === 'prevweek') {
      var week = E.weekDates(ui.emp.day).filter(function (d) { return d.slice(0, 7) === ym; });
      changeAvail(me, week, function (d) { var r = availRec(me.id, E.addDays(d, -7)); return r ? St.clone(r) : null; });
      return;
    }
    var target = dates.filter(function (d) {
      var w = E.weekday(d);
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
    var scrollTo = null;
    function byId(id) { return S.assignments.filter(function (x) { return x.id === id; })[0]; }

    switch (act) {
      case 'login':
        ui.userId = document.getElementById('acct').value;
        resetEmp(); resetAdm();
        prefSet({ userId: ui.userId, lang: I.lang });
        break;
      case 'logout': ui.userId = null; prefSet({ lang: I.lang }); break;
      case 'reset':
        if (!window.confirm(t('resetConfirm'))) return;
        S = St.reset(); resetEmp(); resetAdm();
        break;

      // ---- 従業員 ----
      case 'etab': M.tab = v; break;
      case 'stamp': M.stamp = v; M.editStamp = null; { var pd = stampDef(me, v); if (v.charAt(0) === 'p' && pd) M.pref = !!pd.pref; } break;
      case 'pref': M.pref = !M.pref; break;
      case 'month': M.month = St.shiftMonth(M.month, Number(v)); M.day = null; break;
      case 'day': {
        var d = el.getAttribute('data-d');
        if (canEdit(d.slice(0, 7))) {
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
      case 'rngpref': editRanges(me, function (r) { var x = r[Number(el.getAttribute('data-i'))]; x.pref = !x.pref; }); break;
      case 'custadd': { var lc = M.custom[M.custom.length - 1]; M.custom.push({ from: Math.min(lc.to, FROM_MAX), to: Math.min(lc.to + 180, TO_MAX) }); break; }
      case 'custdel': M.custom.splice(Number(el.getAttribute('data-i')), 1); break;
      case 'custsave': {
        // 空いている本人用スタンプの枠に保存（埋まっていれば編集画面で上書き先を選ぶ）
        var list = S.personalStamps[me.id] || [];
        var free = list.indexOf(null);
        if (free < 0 && list.length < 3) free = list.length;
        var r0 = M.custom[0];
        M.editStamp = free >= 0 ? free : 0;
        M.stampDraft = { name: t('customDefaultName'), from: r0.from, to: r0.to, pref: M.pref };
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
      case 'pslot': M.editStamp = Number(v); break;
      case 'pcancel': M.editStamp = null; break;
      case 'psave':
      case 'pclear': {
        var idx = M.editStamp;
        if (act === 'psave' && !M.stampDraft.name.trim()) { ui.toast = t('stampNameRequired'); break; }
        var val = act === 'psave' ? { name: M.stampDraft.name.trim(), from: M.stampDraft.from, to: M.stampDraft.to, pref: !!M.stampDraft.pref } : null;
        commit(function (s) {
          var l = s.personalStamps[me.id] = s.personalStamps[me.id] || [null, null, null];
          while (l.length < 3) l.push(null);
          l[idx] = val;
        });
        M.editStamp = null;
        M.stamp = val ? 'p' + idx : 'morning';
        ui.toast = t('saved');
        break;
      }
      case 'submit': {
        var ym = M.month;
        commit(function (s) {
          var k = me.id + '|' + ym;
          s.submissions[k] = Object.assign({}, s.submissions[k] || {}, { submittedAt: S.today, dirty: false });
        }, { type: 'hSubmit', detail: me.name + ' ' + ymLabel(ym) });
        ui.toast = t('submittedToast');
        break;
      }
      case 'request': {
        var text = (document.getElementById('reqtext').value || '').trim();
        if (!text) return;
        commit(function (s) { s.requests.unshift({ id: 'rq' + s.nextId++, userId: me.id, month: M.month, text: text, at: S.today, done: false }); }, { type: 'hRequest', detail: me.name });
        ui.toast = t('requestSent');
        break;
      }
      case 'minemonth': M.mineMonth = St.shiftMonth(M.mineMonth, Number(v)); M.mineDay = null; break;
      case 'mineday': { var md = el.getAttribute('data-d'); M.mineDay = M.mineDay === md ? null : md; break; }
      case 'smode': M.storeMode = v; break;
      case 'snav': M.storeDate = E.addDays(M.storeDate, Number(v) * (M.storeMode === 'week' ? 7 : 1)); break;

      // ---- 管理者 ----
      case 'tab': A.tab = v; A.gap = null; A.editing = null; break;
      case 'view': A.view = v; A.gap = null; A.editing = null; break;
      case 'today': A.date = S.today; break;
      case 'anav': {
        var n = Number(v);
        if (A.view === 'month') { var nm = St.shiftMonth(A.date.slice(0, 7), n) + '-01'; A.date = nm; }
        else A.date = E.addDays(A.date, n * (A.view === 'week' ? 7 : 1));
        A.gap = null; A.editing = null; A.cell = null;
        break;
      }
      case 'openday': A.date = el.getAttribute('data-d'); A.view = 'day'; A.gap = null; A.cell = null; break;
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
        if (ua) commit(function (s) { s.assignments = s.assignments.filter(function (x) { return x.id !== ua.id; }); }, { type: 'hRemove', detail: detail(ua) });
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
      case 'stpsave': {
        var sd = A.stampsDraft;
        commit(function (s) { s.settings.stamps = St.clone(sd); s.settings.stampsVersion = (s.settings.stampsVersion || 1) + 1; }, { type: 'hStamps', detail: sd.map(function (x) { return x.name.ja; }).join('・') });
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
    if (!act || (el.type === 'checkbox' && ['onlyactive', 'onlyshort', 'stpon'].indexOf(act) >= 0)) return;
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
      case 'target': {
        var key = el.getAttribute('data-k');
        var ym = M.month;
        commit(function (s) {
          var kk = me.id + '|' + ym;
          s.submissions[kk] = Object.assign({}, s.submissions[kk] || {});
          s.submissions[kk][key] = el.value === '' ? null : n;
          if (s.submissions[kk].submittedAt) s.submissions[kk].dirty = true;
        });
        return;
      }
      case 'cust': M.custom[i][el.getAttribute('data-k')] = n; break;
      case 'pfrom': M.stampDraft.from = n; break;
      case 'pto': M.stampDraft.to = n; break;
      case 'ppref': M.stampDraft.pref = el.checked; break;
      case 'sloc': M.storeLoc = el.value; break;
      case 'loc': A.loc = el.value; A.gap = null; A.cell = null; break;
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
      case 'submonth': A.subMonth = el.value; break;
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
  root.addEventListener('change', onChange);
  // 名前などの文字入力は、打つたびに下書きへ入れる（描き直さない）
  root.addEventListener('input', function (ev) {
    var el = ev.target;
    var act = el.getAttribute('data-act');
    var i = Number(el.getAttribute('data-i'));
    if (act === 'pname' && ui.emp.stampDraft) ui.emp.stampDraft.name = el.value;
    else if (act === 'stpname' && ui.adm.stampsDraft) ui.adm.stampsDraft[i].name.ja = el.value;
    else if (act === 'stpshort' && ui.adm.stampsDraft) ui.adm.stampsDraft[i].short.ja = el.value;
  });
  render();
})();
