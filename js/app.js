/*
 * SONARIA Scheduler — 画面
 * 状態を持つのは S（保存されるデータ）と ui（画面の状態）だけ。操作のたびに全体を描き直す
 * 操作は data-act 属性で受け取る（イベントの委譲）
 */
(function () {
  'use strict';
  var E = window.SchedEngine;
  var St = window.SchedStore;
  var I = window.I18N;
  var t = I.t;
  var root = document.getElementById('app');
  var DAY = E.DAY;

  var SESSION_KEY = 'sonaria-scheduler:session';
  function prefGet() { try { return JSON.parse(localStorage.getItem(SESSION_KEY) || '{}'); } catch (e) { return {}; } }
  function prefSet(p) { try { localStorage.setItem(SESSION_KEY, JSON.stringify(p)); } catch (e) { /* 保存できなくても続ける */ } }

  var S = St.load();
  var pref = prefGet();
  I.lang = pref.lang || ((navigator.language || 'ja').slice(0, 2) === 'en' ? 'en' : 'ja');
  var ui = {
    userId: pref.userId || null,
    banner: '',
    toast: '',
    emp: { month: null, mode: 'available', day: null, lastRanges: [] },
    adm: { tab: 'overview', loc: null, date: null, week: null, gap: null, replacing: null, editing: null, onlyShort: false, reqLoc: null, reqDraft: null, subMonth: null }
  };

  // ---------- 小さな道具 ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function tm(min) { var p = E.splitTime(min); return (p.next ? t('next') : '') + p.text; }
  function rangeText(from, to) { return tm(from) + '〜' + tm(to); }
  function fmtDate(d, opts) {
    return new Intl.DateTimeFormat(I.locale(), Object.assign({ timeZone: 'UTC', month: 'short', day: 'numeric', weekday: 'short' }, opts || {})).format(new Date(d + 'T00:00:00Z'));
  }
  function ymLabel(ym) {
    return new Intl.DateTimeFormat(I.locale(), { timeZone: 'UTC', year: 'numeric', month: 'long' }).format(new Date(ym + '-01T00:00:00Z'));
  }
  function locName(id) {
    var l = S.locations.filter(function (x) { return x.id === id; })[0];
    return l ? (l.name[I.lang] || l.name.ja) : id;
  }
  function userById(id) { return S.users.filter(function (u) { return u.id === id; })[0]; }
  function currentUser() { return ui.userId ? userById(ui.userId) : null; }
  function timeOptions(selected, min, max) {
    var step = S.settings.step || 30;
    var out = '';
    for (var m = min; m <= max; m += step) out += '<option value="' + m + '"' + (m === selected ? ' selected' : '') + '>' + esc(tm(m)) + '</option>';
    // 選択中の値が刻みに合わないときも表示できるように
    if ((selected - min) % step !== 0 && selected >= min && selected <= max) out += '<option value="' + selected + '" selected>' + esc(tm(selected)) + '</option>';
    return out;
  }
  function statusLabel(st) {
    return t({ available: 'stAvailable', preferred: 'stPreferred', unavailable: 'stUnavailable', outside: 'warnOutside', unanswered: 'stUnanswered' }[st] || 'stUnanswered');
  }
  function statusMark(st) { return { available: '○', preferred: '◎', unavailable: '×' }[st] || ''; }

  // 保存。別の画面が先に保存していたら、最新を読み直してお知らせを出す
  function commit(mutate, audit) {
    if (audit) { var me = currentUser(); audit.actor = me ? me.name : ''; }
    var r = St.commit(S, mutate, audit);
    if (!r.ok) {
      S = r.state;
      ui.banner = t('staleBanner');
      return false;
    }
    S = r.state;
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

  // ---------- 従業員: 勤務希望 ----------
  function periodMonth() { return St.shiftMonth(S.currentMonth, 1); }
  function canEdit(ym) {
    var p = S.periods[ym];
    return !!p && S.today <= p.deadline;
  }
  function availRec(uid, d) { return S.availability[uid + '|' + d]; }

  function employeeView(me) {
    var ym = ui.emp.month || periodMonth();
    ui.emp.month = ym;
    var editable = canEdit(ym);
    var sub = S.submissions[me.id + '|' + ym];
    var period = S.periods[ym];
    var html = '';

    // 提出の状態
    html += '<section class="card"><div class="row-between"><h1 class="h1">' + esc(t('myPeriod', ymLabel(ym))) + '</h1>';
    if (period) {
      var state = sub && sub.submittedAt ? (sub.dirty ? 'dirty' : 'done') : 'none';
      html += '<span class="pill ' + (state === 'done' ? 'pill-ok' : 'pill-warn') + '">' + esc(state === 'done' ? t('submitted') : state === 'dirty' ? t('draftChanged') : t('notSubmitted')) + '</span>';
    }
    html += '</div>';
    if (period) html += '<p class="muted">' + esc(t('deadline', fmtDate(period.deadline))) + (sub && sub.submittedAt ? '・' + esc(t('submittedAt', fmtDate(sub.submittedAt))) : '') + '</p>';
    if (!editable) html += '<p class="note">' + esc(period && S.today > period.deadline && ym !== S.currentMonth ? t('afterDeadline') : t('readOnlyMonth')) + '</p>';

    // 印の選択
    if (editable) {
      html += '<p class="lbl">' + esc(t('mode')) + '</p><div class="chips" role="group" aria-label="' + esc(t('mode')) + '">';
      [['available', 'stAvailable', '○'], ['preferred', 'stPreferred', '◎'], ['unavailable', 'stUnavailable', '×'], ['clear', 'stClear', '']].forEach(function (m) {
        var on = ui.emp.mode === m[0];
        html += '<button type="button" class="chip chip-' + m[0] + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-act="mode" data-v="' + m[0] + '">' + (m[2] ? '<span aria-hidden="true">' + m[2] + '</span> ' : '') + esc(t(m[1])) + '</button>';
      });
      html += '</div><p class="muted small">' + esc(t('calendarHelp')) + '</p>';
    }

    html += calendar(me, ym, editable);

    if (editable) {
      html += '<details class="bulk"><summary>' + esc(t('bulkTitle')) + '</summary><div class="btn-row">' +
        '<button type="button" class="btn btn-sm" data-act="bulk" data-v="weekdays">' + esc(t('bulkWeekdays')) + '</button>' +
        '<button type="button" class="btn btn-sm" data-act="bulk" data-v="weekends">' + esc(t('bulkWeekends')) + '</button>' +
        '<button type="button" class="btn btn-sm" data-act="bulk" data-v="copy">' + esc(t('bulkCopyPrev')) + '</button>' +
        '<button type="button" class="btn btn-sm" data-act="bulk" data-v="clear">' + esc(t('bulkClearAll')) + '</button>' +
        '</div></details>';
    }
    html += '</section>';

    if (ui.emp.day && ui.emp.day.slice(0, 7) === ym) html += dayEditor(me, ui.emp.day, editable);

    if (period && editable) {
      html += '<section class="card"><h2 class="h2">' + esc(t('targets')) + '</h2><div class="grid2">' +
        '<label class="lbl">' + esc(t('targetDays')) + '<input class="inp" type="number" min="0" max="31" inputmode="numeric" data-act="target" data-k="targetDays" value="' + esc(sub && sub.targetDays != null ? sub.targetDays : '') + '"></label>' +
        '<label class="lbl">' + esc(t('targetHours')) + '<input class="inp" type="number" min="0" max="80" inputmode="numeric" data-act="target" data-k="targetHours" value="' + esc(sub && sub.targetHours != null ? sub.targetHours : '') + '"></label>' +
        '</div><p class="muted small">' + esc(t('targetHelp')) + '</p>' +
        '<button type="button" class="btn btn-primary btn-block" data-act="submit">' + esc(sub && sub.submittedAt ? t('resubmit') : t('submit')) + '</button></section>';
    } else if (period && ym !== S.currentMonth) {
      html += '<section class="card"><label class="lbl" for="reqtext">' + esc(t('afterDeadline')) + '</label>' +
        '<textarea id="reqtext" class="inp" rows="3" placeholder="' + esc(t('requestPlaceholder')) + '"></textarea>' +
        '<button type="button" class="btn btn-primary btn-block" data-act="request">' + esc(t('sendRequest')) + '</button></section>';
    }

    html += myShifts(me, ym);
    return html;
  }

  function publishedFor(uid, ym) {
    return S.assignments.filter(function (a) { return a.userId === uid && a.status === 'published' && a.date.slice(0, 7) === ym; })
      .sort(function (a, b) { return a.date.localeCompare(b.date) || a.from - b.from; });
  }

  function calendar(me, ym, editable) {
    var dates = E.monthDates(ym);
    var lead = (E.weekday(dates[0]) + 6) % 7;
    var shifts = {};
    publishedFor(me.id, ym).forEach(function (a) { (shifts[a.date] = shifts[a.date] || []).push(a); });
    var canPrev = ym > S.currentMonth;
    var canNext = ym < periodMonth();
    var html = '<div class="cal"><div class="cal-head">' +
      '<button type="button" class="round" data-act="month" data-v="-1" aria-label="' + esc(t('prevMonth')) + '"' + (canPrev ? '' : ' disabled') + '>‹</button>' +
      '<p class="cal-title">' + esc(ymLabel(ym)) + '</p>' +
      '<button type="button" class="round" data-act="month" data-v="1" aria-label="' + esc(t('nextMonth')) + '"' + (canNext ? '' : ' disabled') + '>›</button></div>' +
      '<div class="cal-grid cal-wd" aria-hidden="true">' + t('weekdaysShort').map(function (w) { return '<span>' + esc(w) + '</span>'; }).join('') + '</div><div class="cal-grid">';
    for (var i = 0; i < lead; i++) html += '<span></span>';
    dates.forEach(function (d) {
      var rec = availRec(me.id, d);
      var st = rec ? rec.status : 'none';
      var sel = ui.emp.day === d;
      var label = fmtDate(d) + '：' + (rec ? statusLabel(st) : t('stUnanswered')) + (shifts[d] ? '／' + t('fixed') + ' ' + shifts[d].map(function (a) { return rangeText(a.from, a.to); }).join(', ') : '');
      html += '<button type="button" class="day st-' + st + (sel ? ' sel' : '') + (d === S.today ? ' today' : '') + '" data-act="day" data-d="' + d + '" aria-label="' + esc(label) + '"' + (editable ? ' aria-pressed="' + (!!rec) + '"' : '') + '>' +
        '<span class="dn">' + Number(d.slice(8)) + '</span>' +
        '<span class="mk" aria-hidden="true">' + statusMark(st) + '</span>' +
        (shifts[d] ? '<span class="fx" aria-hidden="true">' + esc(tm(shifts[d][0].from)) + '</span>' : '') +
        '</button>';
    });
    html += '</div></div>';
    return html;
  }

  function dayEditor(me, d, editable) {
    var rec = availRec(me.id, d);
    var html = '<section class="card"><h2 class="h2">' + esc(t('dayEditor', fmtDate(d))) + '</h2>';
    var fixed = publishedFor(me.id, d.slice(0, 7)).filter(function (a) { return a.date === d; });
    if (fixed.length) {
      html += '<p class="fixed-line"><span class="tag tag-fixed">' + esc(t('fixed')) + '</span> ' + fixed.map(function (a) { return esc(locName(a.locationId) + ' ' + rangeText(a.from, a.to)); }).join('、') + '</p>';
    }
    html += '<p><span class="tag">' + esc(t('wish')) + '</span> ' + esc(rec ? statusLabel(rec.status) : t('stUnanswered')) + '</p>';
    if (!rec) return html + '</section>';
    if (rec.status === 'unavailable') {
      html += '<label class="lbl" for="reason">' + esc(t('reason')) + '</label>' +
        '<textarea id="reason" class="inp" rows="2" data-act="reason" placeholder="' + esc(t('reasonPlaceholder')) + '"' + (editable ? '' : ' disabled') + '>' + esc(rec.reason || '') + '</textarea>';
      return html + '</section>';
    }
    html += '<p class="muted small">' + esc(t('dayEditorHelp')) + '</p>';
    if (!rec.ranges.length) html += '<p><strong>' + esc(t('allDay')) + '</strong></p>';
    rec.ranges.forEach(function (r, i) {
      html += '<div class="range-row">' +
        '<label class="lbl-inline">' + esc(t('from')) + '<select class="sel" data-act="rng" data-i="' + i + '" data-k="from"' + (editable ? '' : ' disabled') + '>' + timeOptions(r.from, 0, DAY - 15) + '</select></label>' +
        '<span aria-hidden="true">〜</span>' +
        '<label class="lbl-inline">' + esc(t('to')) + '<select class="sel" data-act="rng" data-i="' + i + '" data-k="to"' + (editable ? '' : ' disabled') + '>' + timeOptions(r.to, 30, DAY + 360) + '</select></label>' +
        (editable ? '<button type="button" class="btn btn-sm btn-ghost" data-act="rngdel" data-i="' + i + '">' + esc(t('removeRange')) + '</button>' : '') +
        '</div>';
    });
    if (rec.ranges.some(function (r) { return r.to <= r.from; })) html += '<p class="err">' + esc(t('errRange')) + '</p>';
    if (editable) {
      html += '<div class="btn-row"><button type="button" class="btn btn-sm" data-act="rngadd">' + esc(t('addRange')) + '</button>' +
        (rec.ranges.length ? '<button type="button" class="btn btn-sm" data-act="allday">' + esc(t('allDay')) + '</button>' : '') + '</div>';
    }
    return html + '</section>';
  }

  function myShifts(me, ym) {
    var list = publishedFor(me.id, ym);
    var html = '<section class="card"><h2 class="h2">' + esc(t('myShifts')) + '（' + esc(ymLabel(ym)) + '）</h2>';
    if (!list.length) return html + '<p class="muted">' + esc(t('noShifts')) + '</p></section>';
    html += '<ul class="list">';
    list.forEach(function (a) {
      html += '<li><span class="li-date">' + esc(fmtDate(a.date)) + '</span><span class="tnum">' + esc(rangeText(a.from, a.to)) + '</span><span class="muted">' + esc(locName(a.locationId)) + '</span></li>';
    });
    return html + '</ul></section>';
  }

  // 従業員の希望を変える（未提出の変更として記録）
  function setAvail(me, d, rec) {
    var ym = d.slice(0, 7);
    commit(function (s) {
      if (rec) s.availability[me.id + '|' + d] = rec;
      else delete s.availability[me.id + '|' + d];
      var sub = s.submissions[me.id + '|' + ym];
      if (sub && sub.submittedAt) sub.dirty = true;
    });
  }
  function paint(me, d) {
    var mode = ui.emp.mode;
    var cur = availRec(me.id, d);
    if (mode === 'clear' || (cur && cur.status === mode)) {
      setAvail(me, d, null);
      if (ui.emp.day === d) ui.emp.day = null;
      return;
    }
    var rec = { status: mode, ranges: mode === 'unavailable' ? [] : ui.emp.lastRanges.map(function (r) { return { from: r.from, to: r.to }; }) };
    setAvail(me, d, rec);
    ui.emp.day = d;
  }

  // ---------- 管理者 ----------
  function myLocations(me) {
    return S.locations.filter(function (l) { return me.locationIds.indexOf(l.id) >= 0; });
  }
  function adminView(me) {
    var locs = myLocations(me);
    if (!ui.adm.loc || me.locationIds.indexOf(ui.adm.loc) < 0) ui.adm.loc = locs[0].id;
    if (!ui.adm.date) ui.adm.date = S.today;
    var tabs = [['overview', 'tabOverview'], ['day', 'tabDay'], ['req', 'tabRequirements'], ['subs', 'tabSubmissions'], ['hist', 'tabHistory']];
    var html = '<nav class="tabs" aria-label="menu">' + tabs.map(function (x) {
      var on = ui.adm.tab === x[0];
      return '<button type="button" class="tab' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-act="tab" data-v="' + x[0] + '">' + esc(t(x[1])) + '</button>';
    }).join('') + '</nav>';
    if (ui.adm.tab === 'overview') html += overview(me, locs);
    else if (ui.adm.tab === 'day') html += dayRoster(me, locs);
    else if (ui.adm.tab === 'req') html += reqEditor(me, locs);
    else if (ui.adm.tab === 'subs') html += submissions(me, locs);
    else html += history();
    return html;
  }

  function locAssign(locId) { return S.assignments.filter(function (a) { return a.locationId === locId; }); }
  function gapsFor(locId, d) { return E.shortages(St.requirementsFor(S, locId, d), locAssign(locId), d); }

  function overview(me, locs) {
    var start = ui.adm.week || E.weekDates(S.today)[0];
    ui.adm.week = start;
    var dates = E.weekDates(start);
    var html = '<section class="card"><div class="row-between"><h1 class="h1">' + esc(t('tabOverview')) + '</h1>' +
      '<label class="check"><input type="checkbox" data-act="onlyshort"' + (ui.adm.onlyShort ? ' checked' : '') + '> ' + esc(t('onlyShort')) + '</label></div>' +
      '<div class="cal-head"><button type="button" class="round" data-act="week" data-v="-7" aria-label="prev">‹</button>' +
      '<p class="cal-title">' + esc(fmtDate(dates[0]) + ' 〜 ' + fmtDate(dates[6])) + '</p>' +
      '<button type="button" class="round" data-act="week" data-v="7" aria-label="next">›</button></div>' +
      '<div class="scroll-x"><table class="tbl"><thead><tr><th scope="col">' + esc(t('store')) + '</th>' +
      dates.map(function (d) { return '<th scope="col">' + esc(fmtDate(d)) + '</th>'; }).join('') + '</tr></thead><tbody>';
    locs.forEach(function (l) {
      html += '<tr><th scope="row">' + esc(locName(l.id)) + '</th>';
      dates.forEach(function (d) {
        var gaps = gapsFor(l.id, d);
        var drafts = S.assignments.filter(function (a) { return a.locationId === l.id && a.date === d && a.status === 'draft'; }).length;
        if (ui.adm.onlyShort && !gaps.length) { html += '<td class="cell-dim">—</td>'; return; }
        var missing = gaps.reduce(function (s, g) { return s + g.count * (g.to - g.from); }, 0) / 60;
        html += '<td><button type="button" class="cellbtn ' + (gaps.length ? 'is-short' : 'is-ok') + '" data-act="open" data-loc="' + l.id + '" data-d="' + d + '">' +
          '<span>' + esc(gaps.length ? t('shortCount', gaps.length) : t('ok')) + '</span>' +
          (gaps.length ? '<span class="small">' + esc(Math.round(missing * 10) / 10 + t('hours')) + '</span>' : '') +
          (drafts ? '<span class="small tag-draft">' + esc(t('unpublished')) + ' ' + drafts + '</span>' : '') +
          '</button></td>';
      });
      html += '</tr>';
    });
    html += '</tbody></table></div></section>';
    return html;
  }

  function dayRoster(me, locs) {
    var loc = ui.adm.loc;
    var d = ui.adm.date;
    var req = St.requirementsFor(S, loc, d);
    var all = locAssign(loc);
    var slots = E.coverage(req, all, d);
    var gaps = E.shortages(req, all, d);
    var overs = E.overages(req, all, d);
    var dayList = all.filter(function (a) { return E.onDayAxis(a, d); })
      .sort(function (a, b) { return (a.date === d ? 1 : 0) - (b.date === d ? 1 : 0) || a.from - b.from; });

    var html = '<section class="card"><div class="grid2">' +
      '<label class="lbl">' + esc(t('store')) + '<select class="sel" data-act="loc">' + locs.map(function (l) {
        return '<option value="' + l.id + '"' + (l.id === loc ? ' selected' : '') + '>' + esc(locName(l.id)) + '</option>';
      }).join('') + '</select></label>' +
      '<div class="cal-head"><button type="button" class="round" data-act="date" data-v="-1" aria-label="' + esc(t('prevDay')) + '">‹</button>' +
      '<p class="cal-title">' + esc(fmtDate(d, { year: 'numeric' })) + '</p>' +
      '<button type="button" class="round" data-act="date" data-v="1" aria-label="' + esc(t('nextDay')) + '">›</button></div></div>';

    // タイムライン（15分ごとの 必要−配置）
    html += timeline(slots, dayList, d);

    html += '<div class="btn-row">' +
      '<button type="button" class="btn" data-act="auto">' + esc(t('autoFill')) + '</button>' +
      '<button type="button" class="btn" data-act="copyweek">' + esc(t('copyLastWeek')) + '</button>' +
      '<button type="button" class="btn btn-primary" data-act="publish" data-v="day">' + esc(t('publishDay')) + '</button>' +
      '<button type="button" class="btn btn-ghost" data-act="publish" data-v="month">' + esc(t('publishMonth', ymLabel(d.slice(0, 7)))) + '</button>' +
      '</div></section>';

    // 不足
    html += '<section class="card"><h2 class="h2">' + esc(t('shortages')) + '</h2>';
    if (!gaps.length) html += '<p class="ok-line">' + esc(t('noShortage')) + '</p>';
    else {
      html += '<ul class="list">';
      gaps.forEach(function (g) {
        var on = ui.adm.gap && !ui.adm.replacing && ui.adm.gap.key === g.from + '-' + g.to;
        html += '<li class="gap"><span class="gap-time tnum">' + esc(rangeText(g.from, g.to)) + '</span><span class="gap-n">' + esc(t('shortLabel', g.count)) + '</span>' +
          '<button type="button" class="btn btn-sm' + (on ? ' btn-primary' : '') + '" aria-expanded="' + !!on + '" data-act="gap" data-f="' + g.from + '" data-t="' + g.to + '">' + esc(t('showCandidates')) + '</button></li>';
      });
      html += '</ul>';
    }
    if (overs.length) {
      html += '<h3 class="h3">' + esc(t('overages')) + '</h3><ul class="list">' + overs.map(function (o) {
        return '<li><span class="tnum">' + esc(rangeText(o.from, o.to)) + '</span><span class="over-n">' + esc(t('overLabel', o.count)) + '</span></li>';
      }).join('') + '</ul>';
    }
    html += '</section>';

    if (ui.adm.gap) html += candidatePanel(loc, d);

    // この日の勤務
    html += '<section class="card"><h2 class="h2">' + esc(t('assignments')) + '</h2>';
    if (!dayList.length) html += '<p class="muted">' + esc(t('noAssignments')) + '</p>';
    else {
      html += '<ul class="list">';
      dayList.forEach(function (a) {
        var u = userById(a.userId);
        var fromPrev = a.date !== d;
        if (ui.adm.editing === a.id) {
          html += '<li class="edit-row"><span class="li-name">' + esc(u.name) + '</span>' +
            '<select class="sel sel-sm" data-act="editf">' + timeOptions(ui.adm.editDraft.from, 0, DAY - 15) + '</select>〜' +
            '<select class="sel sel-sm" data-act="editt">' + timeOptions(ui.adm.editDraft.to, 30, DAY + 360) + '</select>' +
            '<button type="button" class="btn btn-sm btn-primary" data-act="editsave" data-id="' + a.id + '">' + esc(t('save')) + '</button>' +
            '<button type="button" class="btn btn-sm btn-ghost" data-act="editcancel">' + esc(t('cancel')) + '</button></li>';
          return;
        }
        html += '<li><span class="li-name">' + esc(u.name) + (u.homeLocationId !== loc ? ' <span class="tag">' + esc(t('support')) + '</span>' : '') + '</span>' +
          '<span class="tnum">' + esc((fromPrev ? fmtDate(a.date) + ' ' : '') + rangeText(a.from, a.to)) + '</span>' +
          (a.status === 'draft' ? '<span class="tag tag-draft">' + esc(t('unpublished')) + '</span>' : '<span class="tag tag-fixed">' + esc(t('fixed')) + '</span>') +
          (fromPrev ? '' : '<span class="btn-row tight">' +
            '<button type="button" class="btn btn-sm btn-ghost" data-act="edit" data-id="' + a.id + '">' + esc(t('edit')) + '</button>' +
            '<button type="button" class="btn btn-sm btn-ghost" data-act="replace" data-id="' + a.id + '">' + esc(t('replace')) + '</button>' +
            '<button type="button" class="btn btn-sm btn-ghost" data-act="unassign" data-id="' + a.id + '">' + esc(t('remove')) + '</button></span>') +
          '</li>';
      });
      html += '</ul>';
    }
    html += '</section>';
    return html;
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
      return '<div class="tl-row"><span class="tl-bar' + (a.status === 'draft' ? ' draft' : '') + '" style="left:' + (ax.from / DAY * 100) + '%;width:' + ((ax.to - ax.from) / DAY * 100) + '%">' +
        esc(u.name) + (a.to > DAY && a.date === d ? ' →' : '') + '</span></div>';
    }).join('');
    // 不足の数（1時間ごとの最大）を数字でも出す（色だけに頼らない）
    var nums = '';
    for (var h1 = 0; h1 < 24; h1++) {
      var worst = 0;
      for (var k = h1 * 4; k < h1 * 4 + 4; k++) worst = Math.max(worst, slots[k].need - slots[k].have);
      nums += '<span class="tl-n' + (worst > 0 ? ' short' : '') + '">' + (worst > 0 ? '−' + worst : '') + '</span>';
    }
    return '<div class="scroll-x"><div class="tl">' +
      '<div class="tl-hours" aria-hidden="true">' + hours + '</div>' +
      '<div class="tl-strip" aria-hidden="true">' + cells + '</div>' +
      '<div class="tl-nums" aria-hidden="true">' + nums + '</div>' +
      bars + '</div></div>' +
      '<p class="legend small" aria-hidden="true"><span class="lg c-short"></span>' + esc(t('shortages')) + ' <span class="lg c-ok"></span>' + esc(t('ok')) + ' <span class="lg c-over"></span>' + esc(t('overages')) + '</p>';
  }

  function candidatePanel(loc, d) {
    var g = ui.adm.gap;
    var others = S.assignments.filter(function (a) { return a.id !== ui.adm.replacing; });
    var ctx = { users: St.usersForLocation(S, loc), availability: S.availability, assignments: others };
    var res = E.candidates(ctx, loc, d, g.from, g.to);
    var html = '<section class="card cand" id="cand"><h2 class="h2">' + esc(t('candidatesTitle', rangeText(g.from, g.to))) + '</h2>' +
      '<div class="range-row"><span class="lbl-inline">' + esc(t('assignRange')) + '</span>' +
      '<select class="sel sel-sm" data-act="gapf" aria-label="' + esc(t('from')) + '">' + timeOptions(g.from, 0, DAY - 15) + '</select>〜' +
      '<select class="sel sel-sm" data-act="gapt" aria-label="' + esc(t('to')) + '">' + timeOptions(g.to, 30, DAY + 360) + '</select>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-act="gapclose">' + esc(t('cancel')) + '</button></div>';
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
    // 希望に合う人を先に。時間外・未回答の人は折りたたむ（確認したうえで配置はできる＝ソフト制約）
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

  function reqEditor(me, locs) {
    var loc = ui.adm.reqLoc && me.locationIds.indexOf(ui.adm.reqLoc) >= 0 ? ui.adm.reqLoc : locs[0].id;
    ui.adm.reqLoc = loc;
    if (!ui.adm.reqDraft || ui.adm.reqDraft.loc !== loc) ui.adm.reqDraft = { loc: loc, tpl: JSON.parse(JSON.stringify(S.requirements[loc])) };
    var tpl = ui.adm.reqDraft.tpl;
    var html = '<section class="card"><h1 class="h1">' + esc(t('reqTitle')) + '</h1><p class="muted small">' + esc(t('reqHelp')) + '</p>' +
      '<label class="lbl">' + esc(t('store')) + '<select class="sel" data-act="reqloc">' + locs.map(function (l) {
        return '<option value="' + l.id + '"' + (l.id === loc ? ' selected' : '') + '>' + esc(locName(l.id)) + '</option>';
      }).join('') + '</select></label>';
    var invalid = false;
    ['weekday', 'weekend'].forEach(function (kind) {
      html += '<h2 class="h2">' + esc(t(kind === 'weekday' ? 'reqWeekday' : 'reqWeekend')) + '</h2>';
      tpl[kind].forEach(function (r, i) {
        if (r.to <= r.from) invalid = true;
        html += '<div class="range-row">' +
          '<select class="sel sel-sm" aria-label="' + esc(t('from')) + '" data-act="reqf" data-kind="' + kind + '" data-i="' + i + '">' + timeOptions(r.from, 0, DAY - 15) + '</select>〜' +
          '<select class="sel sel-sm" aria-label="' + esc(t('to')) + '" data-act="reqt" data-kind="' + kind + '" data-i="' + i + '">' + timeOptions(r.to, 30, DAY) + '</select>' +
          '<label class="lbl-inline">' + esc(t('count')) + '<input class="inp inp-num" type="number" min="0" max="50" inputmode="numeric" data-act="reqc" data-kind="' + kind + '" data-i="' + i + '" value="' + r.count + '"></label>' +
          '<button type="button" class="btn btn-sm btn-ghost" data-act="reqdel" data-kind="' + kind + '" data-i="' + i + '">' + esc(t('removeRange')) + '</button></div>';
      });
      html += '<button type="button" class="btn btn-sm" data-act="reqadd" data-kind="' + kind + '">' + esc(t('addRow')) + '</button>';
    });
    if (invalid) html += '<p class="err">' + esc(t('errRange')) + '</p>';
    html += '<button type="button" class="btn btn-primary btn-block" data-act="reqsave"' + (invalid ? ' disabled' : '') + '>' + esc(t('save')) + '</button></section>';
    return html;
  }

  function submissions(me, locs) {
    var ym = ui.adm.subMonth || periodMonth();
    ui.adm.subMonth = ym;
    var staff = S.users.filter(function (u) { return u.role === 'employee' && me.locationIds.indexOf(u.homeLocationId) >= 0; });
    var done = staff.filter(function (u) { var s = S.submissions[u.id + '|' + ym]; return s && s.submittedAt; });
    var missing = staff.filter(function (u) { return done.indexOf(u) < 0; });
    var months = [S.currentMonth, periodMonth()];
    var html = '<section class="card"><div class="row-between"><h1 class="h1">' + esc(t('tabSubmissions')) + '</h1>' +
      '<select class="sel sel-sm" data-act="submonth" aria-label="' + esc(t('period')) + '">' + months.map(function (m) {
        return '<option value="' + m + '"' + (m === ym ? ' selected' : '') + '>' + esc(ymLabel(m)) + '</option>';
      }).join('') + '</select></div>' +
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
    html += '<ul class="list">' + S.audit.slice(0, 200).map(function (h) {
      var when = new Intl.DateTimeFormat(I.locale(), { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(h.at));
      return '<li><span class="muted small tnum">' + esc(when) + '</span><span>' + esc(h.actor) + '</span><span class="tag">' + esc(t(h.type)) + '</span><span class="small">' + esc(h.detail || '') + '</span></li>';
    }).join('') + '</ul>';
    return html + '</section>';
  }

  // ---------- 管理者の操作 ----------
  function detail(a) { var u = userById(a.userId); return locName(a.locationId) + ' ' + fmtDate(a.date) + ' ' + rangeText(a.from, a.to) + ' ' + (u ? u.name : ''); }

  function doAssign(uid) {
    var g = ui.adm.gap;
    if (g.to <= g.from) { ui.toast = t('errRange'); return; }
    var a = { userId: uid, locationId: ui.adm.loc, date: ui.adm.date, from: g.from, to: g.to, status: 'draft' };
    var others = S.assignments.filter(function (x) { return x.id !== ui.adm.replacing; });
    // 重複はハード制約: 保存の直前にもう一度確かめる
    if (E.conflictsFor(others, a).length) { ui.toast = t('errConflict'); return; }
    var replacing = ui.adm.replacing;
    commit(function (s) {
      if (replacing) s.assignments = s.assignments.filter(function (x) { return x.id !== replacing; });
      a.id = St.newId(s);
      s.assignments.push(a);
    }, { type: replacing ? 'hEdit' : 'hAssign', detail: detail(a) });
    ui.adm.gap = null;
    ui.adm.replacing = null;
  }

  function doAuto() {
    var loc = ui.adm.loc;
    var d = ui.adm.date;
    var ctx = { users: St.usersForLocation(S, loc), availability: S.availability, assignments: S.assignments };
    var added = E.autoFill(ctx, loc, d, St.requirementsFor(S, loc, d));
    if (!added.length) { ui.toast = t('autoFillNone'); return; }
    commit(function (s) { added.forEach(function (a) { a.id = St.newId(s); s.assignments.push(a); }); },
      { type: 'hAuto', detail: locName(loc) + ' ' + fmtDate(d) + ' +' + added.length });
    ui.toast = t('autoFillDone', added.length);
  }

  function doCopyWeek() {
    var loc = ui.adm.loc;
    var d = ui.adm.date;
    var src = S.assignments.filter(function (a) { return a.locationId === loc && a.date === E.addDays(d, -7); });
    var work = S.assignments.slice();
    var add = [];
    src.forEach(function (a) {
      var c = { userId: a.userId, locationId: loc, date: d, from: a.from, to: a.to, status: 'draft' };
      if (E.conflictsFor(work, c).length) return;
      if (E.availabilityFor(S.availability, a.userId, d, a.from, a.to) === 'unavailable') return;
      work.push(c);
      add.push(c);
    });
    commit(function (s) { add.forEach(function (a) { a.id = St.newId(s); s.assignments.push(a); }); },
      { type: 'hCopy', detail: locName(loc) + ' ' + fmtDate(d) + ' +' + add.length });
    ui.toast = t('copyDone', add.length);
  }

  function doPublish(scope) {
    var loc = ui.adm.loc;
    var d = ui.adm.date;
    commit(function (s) {
      s.assignments.forEach(function (a) {
        if (a.locationId === loc && (scope === 'day' ? a.date === d : a.date.slice(0, 7) === d.slice(0, 7))) a.status = 'published';
      });
    }, { type: 'hPublish', detail: locName(loc) + ' ' + (scope === 'day' ? fmtDate(d) : ymLabel(d.slice(0, 7))) });
    ui.toast = t('publishedDone');
  }

  // ---------- イベント ----------
  function onClick(ev) {
    var el = ev.target.closest('[data-act]');
    if (!el || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && el.type !== 'checkbox') || el.tagName === 'TEXTAREA') return;
    var act = el.getAttribute('data-act');
    var v = el.getAttribute('data-v');
    var me = currentUser();
    ui.toast = '';
    ui.banner = '';
    var scrollTo = null;

    switch (act) {
      case 'login':
        ui.userId = document.getElementById('acct').value;
        ui.emp = { month: null, mode: 'available', day: null, lastRanges: [] };
        ui.adm.tab = 'overview';
        prefSet({ userId: ui.userId, lang: I.lang });
        break;
      case 'logout':
        ui.userId = null;
        prefSet({ lang: I.lang });
        break;
      case 'reset':
        if (!window.confirm(t('resetConfirm'))) return;
        S = St.reset();
        ui.adm.reqDraft = null;
        break;
      // 従業員
      case 'mode': ui.emp.mode = v; break;
      case 'month':
        ui.emp.month = St.shiftMonth(ui.emp.month, Number(v));
        ui.emp.day = null;
        break;
      case 'day': {
        var d = el.getAttribute('data-d');
        if (canEdit(d.slice(0, 7))) paint(me, d);
        else ui.emp.day = ui.emp.day === d ? null : d;
        break;
      }
      case 'bulk': bulk(me, v); break;
      case 'rngadd': editRanges(me, function (r) { var last = r[r.length - 1]; r.push(last ? { from: Math.min(last.to, DAY - 60), to: Math.min(last.to + 240, DAY + 360) } : { from: 600, to: 1080 }); }); break;
      case 'rngdel': editRanges(me, function (r) { r.splice(Number(el.getAttribute('data-i')), 1); }); break;
      case 'allday': editRanges(me, function (r) { r.length = 0; }); break;
      case 'submit': {
        var ym = ui.emp.month;
        commit(function (s) {
          var k = me.id + '|' + ym;
          s.submissions[k] = Object.assign({}, s.submissions[k] || {}, { submittedAt: S.today, dirty: false });
        }, { type: 'hSubmit', detail: me.name + ' ' + ymLabel(ym) });
        ui.toast = t('saved');
        break;
      }
      case 'request': {
        var text = (document.getElementById('reqtext').value || '').trim();
        if (!text) return;
        commit(function (s) { s.requests.unshift({ id: 'rq' + s.nextId++, userId: me.id, month: ui.emp.month, text: text, at: S.today, done: false }); },
          { type: 'hRequest', detail: me.name });
        ui.toast = t('requestSent');
        break;
      }
      // 管理者
      case 'tab': ui.adm.tab = v; ui.adm.gap = null; ui.adm.editing = null; break;
      case 'week': ui.adm.week = E.addDays(ui.adm.week, Number(v)); break;
      case 'onlyshort': ui.adm.onlyShort = el.checked; break;
      case 'open':
        ui.adm.loc = el.getAttribute('data-loc');
        ui.adm.date = el.getAttribute('data-d');
        ui.adm.tab = 'day';
        ui.adm.gap = null;
        break;
      case 'date': ui.adm.date = E.addDays(ui.adm.date, Number(v)); ui.adm.gap = null; ui.adm.editing = null; break;
      case 'gap': {
        var f = Number(el.getAttribute('data-f'));
        var to = Number(el.getAttribute('data-t'));
        var key = f + '-' + to;
        ui.adm.replacing = null;
        ui.adm.gap = ui.adm.gap && ui.adm.gap.key === key ? null : { key: key, from: f, to: to };
        if (ui.adm.gap) scrollTo = 'cand';
        break;
      }
      case 'gapclose': ui.adm.gap = null; ui.adm.replacing = null; break;
      case 'assign': doAssign(el.getAttribute('data-uid')); break;
      case 'unassign': {
        var id = el.getAttribute('data-id');
        var a = S.assignments.filter(function (x) { return x.id === id; })[0];
        if (!a) break;
        commit(function (s) { s.assignments = s.assignments.filter(function (x) { return x.id !== id; }); }, { type: 'hRemove', detail: detail(a) });
        break;
      }
      case 'replace': {
        var ra = S.assignments.filter(function (x) { return x.id === el.getAttribute('data-id'); })[0];
        if (!ra) break;
        ui.adm.replacing = ra.id;
        ui.adm.gap = { key: 'r' + ra.id, from: ra.from, to: ra.to };
        scrollTo = 'cand';
        break;
      }
      case 'edit': {
        var ea = S.assignments.filter(function (x) { return x.id === el.getAttribute('data-id'); })[0];
        ui.adm.editing = ea.id;
        ui.adm.editDraft = { from: ea.from, to: ea.to };
        break;
      }
      case 'editcancel': ui.adm.editing = null; break;
      case 'editsave': {
        var sid = el.getAttribute('data-id');
        var cur = S.assignments.filter(function (x) { return x.id === sid; })[0];
        var nd = { id: sid, userId: cur.userId, locationId: cur.locationId, date: cur.date, from: ui.adm.editDraft.from, to: ui.adm.editDraft.to };
        if (nd.to <= nd.from) { ui.toast = t('errRange'); break; }
        if (E.conflictsFor(S.assignments, nd).length) { ui.toast = t('errConflict'); break; }
        commit(function (s) { s.assignments.forEach(function (x) { if (x.id === sid) { x.from = nd.from; x.to = nd.to; x.status = 'draft'; } }); }, { type: 'hEdit', detail: detail(nd) });
        ui.adm.editing = null;
        break;
      }
      case 'auto': doAuto(); break;
      case 'copyweek': doCopyWeek(); break;
      case 'publish': doPublish(v); break;
      case 'reqadd': ui.adm.reqDraft.tpl[el.getAttribute('data-kind')].push({ from: 600, to: 720, count: 1 }); break;
      case 'reqdel': ui.adm.reqDraft.tpl[el.getAttribute('data-kind')].splice(Number(el.getAttribute('data-i')), 1); break;
      case 'reqsave': {
        var draft = ui.adm.reqDraft;
        commit(function (s) { s.requirements[draft.loc] = JSON.parse(JSON.stringify(draft.tpl)); }, { type: 'hReq', detail: locName(draft.loc) });
        ui.adm.reqDraft = null;
        ui.toast = t('reqSaved');
        break;
      }
      case 'reqdone': {
        var rid = el.getAttribute('data-id');
        commit(function (s) { s.requests.forEach(function (r) { if (r.id === rid) r.done = true; }); });
        break;
      }
      default: return;
    }
    render();
    if (scrollTo) { var target = document.getElementById(scrollTo); if (target) target.scrollIntoView({ block: 'start' }); }
  }

  function onChange(ev) {
    var el = ev.target;
    var act = el.getAttribute('data-act');
    if (!act) return;
    var me = currentUser();
    var n = Number(el.value);
    ui.toast = '';
    switch (act) {
      case 'lang':
        I.lang = el.value;
        prefSet(Object.assign(prefGet(), { lang: I.lang }));
        break;
      case 'rng': {
        var i = Number(el.getAttribute('data-i'));
        var k = el.getAttribute('data-k');
        editRanges(me, function (r) { r[i][k] = n; });
        break;
      }
      case 'reason': {
        var d = ui.emp.day;
        var rec = Object.assign({}, availRec(me.id, d), { reason: el.value });
        setAvail(me, d, rec);
        break;
      }
      case 'target': {
        var key = el.getAttribute('data-k');
        var ym = ui.emp.month;
        commit(function (s) {
          var kk = me.id + '|' + ym;
          s.submissions[kk] = Object.assign({}, s.submissions[kk] || {});
          s.submissions[kk][key] = el.value === '' ? null : n;
          if (s.submissions[kk].submittedAt) s.submissions[kk].dirty = true;
        });
        break;
      }
      case 'loc': ui.adm.loc = el.value; ui.adm.gap = null; break;
      case 'gapf': ui.adm.gap.from = n; break;
      case 'gapt': ui.adm.gap.to = n; break;
      case 'editf': ui.adm.editDraft.from = n; break;
      case 'editt': ui.adm.editDraft.to = n; break;
      case 'reqloc': ui.adm.reqLoc = el.value; break;
      case 'reqf': ui.adm.reqDraft.tpl[el.getAttribute('data-kind')][Number(el.getAttribute('data-i'))].from = n; break;
      case 'reqt': ui.adm.reqDraft.tpl[el.getAttribute('data-kind')][Number(el.getAttribute('data-i'))].to = n; break;
      case 'reqc': ui.adm.reqDraft.tpl[el.getAttribute('data-kind')][Number(el.getAttribute('data-i'))].count = Math.max(0, n || 0); break;
      case 'submonth': ui.adm.subMonth = el.value; break;
      default: return;
    }
    render();
  }

  // 選んでいる日の時間帯を変える。変えた時間は次に押す日にも使う
  function editRanges(me, fn) {
    var d = ui.emp.day;
    var rec = availRec(me.id, d);
    if (!rec) return;
    var ranges = rec.ranges.map(function (r) { return { from: r.from, to: r.to }; });
    fn(ranges);
    ui.emp.lastRanges = ranges.filter(function (r) { return r.to > r.from; });
    setAvail(me, d, Object.assign({}, rec, { ranges: ranges }));
  }

  function bulk(me, kind) {
    var ym = ui.emp.month;
    var dates = E.monthDates(ym);
    var mode = ui.emp.mode;
    commit(function (s) {
      dates.forEach(function (d) {
        var key = me.id + '|' + d;
        var wd = E.weekday(d);
        var weekend = wd === 0 || wd === 6;
        if (kind === 'clear') { delete s.availability[key]; return; }
        if (kind === 'copy') {
          // 前月の同じ曜日（4週前、なければ5週前）
          var src = E.addDays(d, -28);
          if (src.slice(0, 7) === ym) src = E.addDays(d, -35);
          var r = s.availability[me.id + '|' + src];
          if (r) s.availability[key] = JSON.parse(JSON.stringify(r));
          else delete s.availability[key];
          return;
        }
        if ((kind === 'weekdays' && weekend) || (kind === 'weekends' && !weekend)) return;
        if (mode === 'clear') delete s.availability[key];
        else s.availability[key] = { status: mode, ranges: mode === 'unavailable' ? [] : ui.emp.lastRanges.slice() };
      });
      var sub = s.submissions[me.id + '|' + ym];
      if (sub && sub.submittedAt) sub.dirty = true;
    });
  }

  // 別のタブ・ウィンドウで保存されたら読み直す（同時編集の上書き対策）
  window.addEventListener('storage', function (e) {
    if (e.key !== St.KEY) return;
    S = St.load();
    ui.banner = t('staleBanner');
    ui.adm.reqDraft = null;
    render();
  });
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  render();
})();
