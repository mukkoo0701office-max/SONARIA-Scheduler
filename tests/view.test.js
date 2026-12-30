// 画面（js/app.js）を、最小限の下地で動かして確かめる。見た目ではなく「出している数字」と「壊れずに描けるか」を見る
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function boot(iso, lang, initial) {
  const mem = Object.assign({ 'sonaria-scheduler:session': JSON.stringify({ lang: lang || 'ja', userId: 'a_corp' }) }, initial || {});
  const handlers = {};
  const root = { innerHTML: '', addEventListener: (k, f) => { handlers[k] = f; }, querySelectorAll: () => [], querySelector: () => null };
  const document = { getElementById: (id) => (id === 'app' ? root : null), documentElement: {}, title: '', activeElement: null };
  const localStorage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  let offset = Date.parse(iso);
  class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(offset); } static now() { return offset; } }
  const window = { localStorage, addEventListener() {}, scrollTo() {} };
  window.self = window;
  const ctx = vm.createContext({ window, document, localStorage, navigator: { language: 'ja' }, Intl, Date: FakeDate, Math, JSON, Object, Array, String, Number, setInterval() {}, setTimeout: (f) => { f(); }, clearTimeout() {} });
  for (const f of ['engine.js', 'i18n.js', 'store.js', 'app.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8').replace("typeof self !== 'undefined' ? self : this", 'window'), ctx, { filename: f });
  // data-act のボタンを押す
  const press = (act, attrs) => {
    const a = Object.assign({ 'data-act': act }, attrs);
    const el = { tagName: 'BUTTON', disabled: false, checked: !!a.checked, getAttribute: (k) => (k in a ? String(a[k]) : null), closest: () => el };
    handlers.click({ target: el });
  };
  // 同じ画面を開いたまま時刻を進める
  const at = (iso2) => { offset = Date.parse(iso2); press('more'); press('more'); };
  return { root, press, mem, at, Store: window.SchedStore, E: window.SchedEngine, text: () => root.innerHTML.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '\n').replace(/\n\s*\n+/g, '\n') };
}
const NOW = '2026-12-26T06:00:00+09:00';
const num = (x) => Number(x.replace(/,/g, ''));
// 店舗の行（店名 → 時間）。「5%・15.75時間」か「埋まった」
function storeRows(html) {
  return [...html.matchAll(/class="frow" data-act="allopen" data-v="(\w+)">([\s\S]*?)<\/button>/g)].map((m) => {
    const g = m[2].match(/fs-gap tnum">([^<]+)</);
    return { id: m[1], label: g && g[1], hours: g ? num(g[1].match(/・([\d,.]+)時間/)[1]) : 0 };
  });
}

test('GM の画面: 組む前は「まだ組んでいません」とボタン、組んだ後は「◯%・◯時間ぶん」。店舗の行の時間を足すと、大きな数字にぴったり合う', () => {
  const v = boot(NOW);
  assert.match(v.text(), /1月4日\(月\)〜1月10日\(日\)のシフト/);
  assert.match(v.text(), /まだ組んでいません/);
  assert.ok(!v.root.innerHTML.includes('fill-nums'), '組む前に「◯% 埋まっていない」と出さない');
  v.press('allrun');
  const big = v.text().match(/まだ埋まっていない\n(\d+)\n%\n([\d,.]+)\n時間ぶん/);
  assert.ok(big, v.text().slice(0, 800));
  const rows = storeRows(v.root.innerHTML);
  assert.equal(rows.length, 5);
  assert.equal(rows.reduce((a, r) => a + r.hours, 0), num(big[2]));
  // 保存データから直接数えた数とも合う
  const s = v.Store.load();
  const sums = v.Store.activeLocations(s).map((l) => v.Store.shortOf(s, l.id, v.E.periodDates(v.Store.planPeriod(s, l.id))));
  const short = sums.reduce((a, x) => a + x.short, 0);
  const need = sums.reduce((a, x) => a + x.need, 0);
  assert.equal(num(big[2]), short / 4);
  assert.equal(Number(big[1]), Math.round(short / need * 100));
  assert.match(v.text(), new RegExp('埋まった分 ' + ((need - short) / 4).toLocaleString('ja-JP') + '時間（必要な時間は 1,555時間）'));
  // 似た数字・専門の言葉を並べない
  ['充足', '人時', '自店だけ', 'ヘルプ込み', '二次募集'].forEach((w) => assert.ok(!v.text().includes(w), w));
  // 募集のボタンを押すと、数字が減る
  v.press('second');
  const after = storeRows(v.root.innerHTML).reduce((a, r) => a + r.hours, 0);
  assert.ok(after < short / 4, '募集のあとも減っていない: ' + after);
  if (!after) assert.match(v.text(), /すべて埋まりました/);
  // 知らせた人数は、重ねて数えない（体験版のスタッフは100人）
  const asked = Number(v.text().match(/ほかの店の(\d+)名に知らせ/)[1]);
  assert.ok(asked > 0 && asked <= 100, '知らせた人数がスタッフの数を超えた: ' + asked);
});

test('店舗の画面: 日ごとの時間を足すと、店舗の大きな数字に合う。全体の画面の行とも同じ', () => {
  const v = boot(NOW);
  v.press('allrun');
  const rows = storeRows(v.root.innerHTML);
  rows.forEach((r) => {
    v.press('allopen', { 'data-v': r.id });
    const days = [...v.root.innerHTML.matchAll(/frow-day[\s\S]*?<\/button>/g)].map((m) => { const g = m[0].match(/・([\d,.]+)時間</); return g ? num(g[1]) : 0; });
    assert.equal(days.length, 7);
    assert.equal(days.reduce((a, b) => a + b, 0), r.hours, r.id);
    if (r.hours) assert.match(v.text(), new RegExp('\\n' + String(r.hours).replace('.', '\\.') + '\\n時間ぶん'));
    v.press('tab', { 'data-v': 'tasks' });
  });
});

test('シフト表: まだ組んでいない日は「空き」に数えない。組んだ日だけの数字が、店舗の画面の数字と合う', () => {
  const v = boot(NOW);
  v.press('allrun');
  const row = storeRows(v.root.innerHTML)[0];
  v.press('allopen', { 'data-v': row.id });
  v.press('openday', { 'data-d': '2027-01-09' });
  v.press('view', { 'data-v': 'month' });
  // 1月は、組んだ1/4〜1/10と、公開済みの1/1〜1/3だけを数える
  const cells = [...v.root.innerHTML.matchAll(/class="day mday (m-\w+)[^>]*data-d="([\d-]+)"/g)].map((m) => ({ cls: m[1], d: m[2] }));
  assert.equal(cells.length, 31);
  cells.forEach((c) => assert.equal(c.cls === 'm-none', c.d > '2027-01-10', c.d + ' ' + c.cls));
  const big = v.text().match(/まだ埋まっていない\n[\s\S]*?\n([\d,.]+)\n時間ぶん/);
  assert.ok(num(big[1]) < 60, '組んでいない日まで数えている: ' + big[1]);
  assert.match(v.text(), /組んだ日だけの数字です/);
  // 組んだ週は、店舗の画面と同じ数字
  v.press('view', { 'data-v': 'week' });
  assert.equal(num(v.text().match(/まだ埋まっていない\n[\s\S]*?\n([\d,.]+)\n時間ぶん/)[1]), row.hours);
  // 組んでいない週・日
  v.press('allopen', { 'data-v': row.id });
  v.press('openday', { 'data-d': '2027-01-20' });
  ['day', 'week'].forEach((w) => { v.press('view', { 'data-v': w }); assert.match(v.text(), /まだ組んでいません/, w); assert.ok(!/まだ埋まっていない/.test(v.text()), w); });
});

test('週の表・日の表: 赤い不足は、上の大きな数字に入っている分だけ。組んでいない翌週・今日の過ぎた時間は赤くしない', () => {
  const v = boot('2026-12-26T18:05:00+09:00');
  v.press('allrun');
  v.press('second');
  const s = v.Store.load();
  const week = v.E.weekDates('2027-01-04');
  storeRows(v.root.innerHTML).forEach((r) => {
    v.press('allopen', { 'data-v': r.id });
    v.press('openday', { 'data-d': '2027-01-04' });
    v.press('view', { 'data-v': 'week' });
    const red = (v.root.innerHTML.match(/class="b-short"/g) || []).length;
    const x = v.Store.shortOf(s, r.id, week);
    assert.equal(red > 0, x.short > 0, r.id + ' 赤' + red + ' 空き' + x.short);
    // まだ組んでいない次の週は、帯の行に数字を出さない
    v.press('anav', { 'data-v': 1 });
    assert.ok(!/class="b-(short|ok)"/.test(v.root.innerHTML), r.id);
    // 日: 赤いマスの数（15分ごと）は、空きのある時間と同じ
    ['2026-12-26', '2027-01-09', '2027-01-20'].forEach((d) => {
      v.press('openday', { 'data-d': d });
      const day = v.Store.shortOf(s, r.id, [d]).days[0];
      const slots = day.made ? day.gaps.reduce((a, g) => { for (let q = g.from; q < g.to; q += 15) a.add(q); return a; }, new Set()).size : 0;
      assert.equal((v.root.innerHTML.match(/class="tl-c c-short"/g) || []).length, slots, r.id + ' ' + d);
    });
    v.press('tab', { 'data-v': 'tasks' });
  });
});

test('週の表: 前後の週も組んであっても、赤い不足と上の大きな数字が食い違わない', () => {
  const v = boot(NOW);
  v.press('allrun');
  const ids = storeRows(v.root.innerHTML).map((r) => r.id);
  ids.forEach((id) => {
    v.press('allopen', { 'data-v': id });
    v.press('openday', { 'data-d': '2027-01-11' });
    v.press('view', { 'data-v': 'week' });
    v.press('autoweek');
  });
  const s = v.Store.load();
  let red = 0;
  ids.forEach((id) => ['2027-01-04', '2027-01-11'].forEach((d) => {
    v.press('allopen', { 'data-v': id });
    v.press('openday', { 'data-d': d });
    v.press('view', { 'data-v': 'week' });
    const cols = [0, 0, 0, 0, 0, 0, 0];
    [...v.root.innerHTML.matchAll(/<tr class="wk-band">([\s\S]*?)<\/tr>/g)].forEach((m) => [...m[1].matchAll(/<td class="b-(\w+)"/g)].forEach((c, i) => { if (c[1] === 'short') cols[i]++; }));
    const days = v.Store.shortOf(s, id, v.E.weekDates(d)).days;
    assert.ok(days.every((x) => x.made), id + ' ' + d);
    days.forEach((x, i) => { assert.equal(cols[i] > 0, x.short > 0, id + ' ' + x.date + ' 赤' + cols[i] + ' 空き' + x.short); red += cols[i]; });
  }));
  assert.ok(red > 0, '空きのある例を確かめられていない');
});

test('日の表: まだ組んでいない日は、赤い「不足」ではなく「これから入れる人数」として出す', () => {
  const v = boot(NOW);
  v.press('allopen', { 'data-v': 's3' });
  v.press('openday', { 'data-d': '2027-01-20' });
  assert.match(v.text(), /まだ組んでいません/);
  assert.match(v.text(), /これから入れる人数/);
  assert.match(v.text(), /あと\d名/);
  assert.ok(!/\d名不足|class="gap-n"/.test(v.root.innerHTML));
});

test('「未公開◯件」の「開く」を押すと、同じ件数の期間が開く（締切をまたいで受付中の週が変わっても）', () => {
  const opens = (v) => [...v.root.innerHTML.matchAll(/task-text">([^<]*未公開[^<]*)<\/span><button[^>]*data-act="gomake" data-v="(\w+)" data-d="([\d-]+)"/g)].map((m) => ({ n: Number(m[1].match(/(\d+)件/)[1]), v: m[2], d: m[3] }));
  const check = (v) => {
    const list = opens(v);
    assert.ok(list.length >= 1);
    list.forEach((x) => {
      v.press('gomake', { 'data-v': x.v, 'data-d': x.d });
      assert.ok(v.text().includes('未公開の勤務が ' + x.n + '件あります'), x.v + ' ' + x.d + ' ' + x.n);
      v.press('tab', { 'data-v': 'tasks' });
    });
    return list;
  };
  // 今日の空きを募集で埋めただけ（来週はまだ組んでいない）
  const a = boot(NOW);
  a.press('nearask', { 'data-v': 7 });
  check(a);
  // 組んで公開しないまま、締切を過ぎる
  const b = boot(NOW);
  b.press('allrun');
  const before = check(b);
  const c = boot('2026-12-27T01:30:00+09:00', 'ja', b.mem);
  assert.deepEqual(check(c).map((x) => x.d + x.n).sort(), before.map((x) => x.d + x.n).sort());
});

test('最初の画面の「希望の未提出」は、店舗の行・下のまとめ・「提出・連絡」で同じ人数（締切の前も後も）', () => {
  [NOW, '2026-12-27T01:30:00+09:00', '2026-12-29T10:00:00+09:00', '2026-12-31T10:00:00+09:00'].forEach((iso) => {
    const v = boot(iso, 'ja', boot(NOW).mem);
    const rows = nearRows(v.root.innerHTML, 'nearstore').map((r) => Number((r.html.match(/希望の未提出 (\d+)名/) || [0, 0])[1]));
    const total = v.text().match(/希望をまだ出していない人\n(\d+)名/);
    assert.equal(rows.reduce((p, q) => p + q, 0), total ? Number(total[1]) : 0, iso);
    // 上の「提出・連絡」を開いても同じ人数。まだ回収を始めていない週は「未提出」と言わない
    nearRows(v.root.innerHTML, 'nearstore').forEach((r, i) => {
      v.press('pickstore', { 'data-v': r.id });
      v.press('tab', { 'data-v': 'subs' });
      const m = v.text().match(/未提出の人（(\d+)）/);
      assert.equal(m ? Number(m[1]) : 0, rows[i], iso + ' ' + r.id);
      if (!m) assert.match(v.text(), /希望の回収は .+ から/);
      v.press('tab', { 'data-v': 'tasks' });
    });
  });
});

test('締切のあと「提出・連絡」から送るお願いは、最初の画面と同じ再回収になり、受けた人が提出できる', () => {
  const v = boot('2026-12-27T10:00:00+09:00', 'ja', boot(NOW).mem);
  const count = () => { const m = v.text().match(/未提出の人（(\d+)）/); return m ? Number(m[1]) : 0; };
  v.press('pickstore', { 'data-v': 's3' });
  v.press('tab', { 'data-v': 'subs' });
  const before = count();
  assert.ok(before > 0);
  assert.match(v.text(), /再回収の締切：2026年12月28日\(月\) 翌1:00まで/);
  const ta = v.root.innerHTML.match(/<textarea id="remindtext"[^>]*>([^<]*)</)[1];
  assert.ok(!/12月26日/.test(ta), '過ぎた期限を伝えている: ' + ta);
  assert.match(ta, /12月28日\(月\) 翌1:00まで/);
  v.press('remindsend');
  const s = v.Store.load();
  const log = s.notifyLog.filter((e) => e.loc === 's3' && e.caseKey === 'week:2027-01-04');
  assert.ok(log.some((e) => e.type === 'recollect') && !log.some((e) => e.type === 'remind'));
  assert.ok(count() < before, '送っても未提出が減らない');
  // 最初の画面の人数も同じだけ減る
  const left = count();
  v.press('tab', { 'data-v': 'tasks' });
  const row = nearRows(v.root.innerHTML, 'nearstore').find((r) => r.id === 's3');
  assert.equal(Number((row.html.match(/希望の未提出 (\d+)名/) || [0, 0])[1]), left);
  // 再回収の締切も過ぎたら、過ぎた期限のお願いは出さない
  const w = boot('2026-12-29T10:00:00+09:00', 'ja', boot(NOW).mem);
  w.press('pickstore', { 'data-v': 's3' });
  w.press('tab', { 'data-v': 'subs' });
  w.press('subperiod', { 'data-v': -1 });
  assert.match(w.text(), /再回収の締切も過ぎました/);
  assert.ok(!/remindtext|remindsend/.test(w.root.innerHTML));
});

test('「提出・連絡」を開いたまま時計を進めても、送る人数は一覧の「未提出の人」と同じ', () => {
  const nums = (v) => { const x = v.text(); const m = x.match(/未提出の人（(\d+)）/); const b = x.match(/(\d+)名にまとめて送る/); return { list: m ? Number(m[1]) : null, send: b ? Number(b[1]) : null }; };
  const open = (v, id) => { v.press('pickstore', { 'data-v': id }); v.press('tab', { 'data-v': 'subs' }); };
  ['s11', 's15'].forEach((id) => {
    // 送って1人だけ提出 → 開いたまま締切を過ぎる
    const v = boot(NOW);
    open(v, id);
    v.press('remindsend');
    v.at('2026-12-27T01:01:00+09:00');
    const n = nums(v);
    assert.ok(n.list > 0, id);
    assert.equal(n.send, n.list, id);
    v.press('remindsend');
    const s = v.Store.load();
    s.notifyLog.filter((e) => e.type === 'recollect' && e.loc === id).forEach((e) => { const x = v.Store.submissionFor(s, e.uid, v.E.periodOf('week', '2027-01-04')); assert.ok(!(x && x.submittedAt && Date.parse(x.submittedAt) < Date.parse('2026-12-27T01:00:00+09:00')), '提出した人に送っている'); });
  });
  // 回収前の週を開いたまま、回収が始まったあとまで進める
  const w = boot(NOW);
  open(w, 's3');
  w.press('subperiod', { 'data-v': 1 });
  assert.equal(nums(w).list, null);
  w.at('2026-12-31T09:30:00+09:00');
  const m = nums(w);
  assert.ok(m.list > 0);
  assert.equal(m.send, m.list);
});

test('募集で入る人に、その日に「勤務不可」を出した人がいない（送る・応募する・入れる、のどこでも）', () => {
  const v = boot(NOW);
  v.press('nearask', { 'data-v': 7 });
  v.press('allrun');
  v.press('second');
  const s = v.Store.load();
  const cant = (uid, d, f, to) => v.E.availabilityFor(s.availability, uid, d, f, to, (u, x) => v.E.isNgDay(s.profiles[u], x)) === 'unavailable';
  const helps = s.assignments.filter((x) => x.helpRequestId);
  assert.ok(helps.length > 0);
  helps.forEach((x) => assert.ok(!cant(x.userId, x.date, x.from, x.to), x.userId + ' ' + x.date + ' は勤務不可なのに入っている'));
  s.helpRequests.filter((r) => /募集（GM）/.test(r.note)).forEach((r) => s.messages.filter((m) => m.caseKey === r.id && m.type === 'help').forEach((m) => m.to.forEach((uid) => assert.ok(!cant(uid, r.date, r.from, r.to), uid + ' に ' + r.date + ' の募集を送っている'))));
});

test('公開する前の勤務は、説明のとおりスタッフの「今月のシフト」に「未確定」と出る', () => {
  const v = boot(NOW);
  assert.match(v.text(), /公開するまで、スタッフの画面には「未確定」と出ます/);
  v.press('allrun');
  const s = v.Store.load();
  const uid = s.assignments.find((x) => x.status === 'draft').userId;
  const w = boot(NOW, 'ja', Object.assign({}, v.mem, { 'sonaria-scheduler:session': JSON.stringify({ lang: 'ja', userId: uid }) }));
  w.press('etab', { 'data-v': 'mine' });
  w.press('minemonth', { 'data-v': 1 });
  assert.match(w.text(), /未確定/);
});

test('店舗の画面: 入れられる人がもういないときは、押しても何も起きないボタンを出さず、募集へ進むボタンにする', () => {
  const v = boot(NOW);
  v.press('allrun');
  storeRows(v.root.innerHTML).filter((r) => r.hours).forEach((r) => {
    v.press('allopen', { 'data-v': r.id });
    const fillBtn = v.root.innerHTML.includes('data-act="mkhelpfill"');
    if (fillBtn) { v.press('mkhelpfill'); assert.ok(!v.text().includes('希望が合う人がいませんでした'), r.id); }
    else assert.match(v.text(), /全店舗の画面で、ほかの店のスタッフに募集する/);
    v.press('tab', { 'data-v': 'tasks' });
  });
});

// 最初の画面の「直近の空き」の表。店舗 → [今日, 3日, 7日] の時間（埋まっていれば 0）
function nearRows(html, act) {
  return [...html.matchAll(new RegExp('class="near-row[^"]*" data-act="' + act + '" data-v="(\\w+)">([\\s\\S]*?)</button>', 'g'))].map((m) => ({
    id: m[1], h: [...m[2].matchAll(/near-cell[\s\S]*?<small>([^<]+)<\/small>/g)].map((x) => (/時間/.test(x[1]) ? num(x[1].replace('時間', '')) : 0)), html: m[2]
  }));
}

test('GM の最初の画面: 店舗ごとの今日・3日・7日の空きと残りの仕事が、急ぐ順に並ぶ。数は shortOf と同じ', () => {
  const v = boot(NOW);
  const s = v.Store.load();
  const rows = nearRows(v.root.innerHTML, 'nearstore');
  assert.equal(rows.length, 5);
  rows.forEach((r) => [1, 3, 7].forEach((n, i) => {
    const dates = Array.from({ length: n }, (_, k) => v.E.addDays('2026-12-26', k));
    assert.equal(r.h[i], v.Store.shortOf(s, r.id, dates).short / 4, r.id + ' ' + n + '日');
  }));
  rows.slice(1).forEach((r, i) => assert.ok(rows[i].h[0] >= r.h[0], '今日の空きが多い順になっていない'));
  rows.forEach((r) => assert.match(r.html, /残り：|残りの仕事はありません/));
  // 空きの一覧を足すと、その期間の数字に合う
  [1, 3, 7].forEach((n, i) => {
    v.press('neardays', { 'data-v': n });
    const sum = [...v.root.innerHTML.matchAll(/data-act="neargap"[^>]*data-f="(\d+)" data-t="(\d+)">[\s\S]*?gap-n">(\d+)人/g)].reduce((a, m) => a + (m[2] - m[1]) / 60 * m[3], 0);
    assert.equal(sum, rows.reduce((a, r) => a + r.h[i], 0), n + '日');
  });
  // 空きを押すと、その店・その日の、入れる人の一覧が開く
  const g = v.root.innerHTML.match(/data-act="neargap" data-loc="(\w+)" data-d="([\d-]+)" data-f="(\d+)" data-t="(\d+)"/);
  v.press('neargap', { 'data-loc': g[1], 'data-d': g[2], 'data-f': g[3], 'data-t': g[4] });
  assert.match(v.root.innerHTML, /id="cand"/);
});

test('ヘルプの募集・再募集は GM が押すだけで進む。空きが減り、すぐもう一度送れる', () => {
  const v = boot(NOW);
  const total = () => nearRows(v.root.innerHTML, 'nearstore').reduce((a, r) => a + r.h[2], 0);
  const before = total();
  assert.ok(before > 0);
  v.press('nearask', { 'data-v': 7 });
  assert.ok(total() < before, '募集しても減らない');
  assert.match(v.text(), /ほかの店の\d+名に知らせ/);
  if (total()) {
    const sent = v.Store.load().notifyLog.filter((e) => e.type === 'help').length;
    v.press('nearask', { 'data-v': 7 });
    assert.ok(v.Store.load().notifyLog.filter((e) => e.type === 'help').length > sent, '間をあける決まりに止められた');
  }
  assert.ok(!/許可|承認待ち|対応待ち/.test(v.text()));
  // 埋めた分は、同じ画面からまとめて公開できる
  const soon = (st) => v.Store.load().assignments.filter((a) => a.status === st && a.date >= '2026-12-26' && a.date <= '2027-01-01').length;
  const drafts = soon('draft');
  assert.ok(drafts > 0);
  v.press('nearpublish');
  assert.equal(soon('draft'), 0);
  assert.ok(!v.root.innerHTML.includes('data-act="nearpublish"'));
});

test('組んだ後の「もう一度募集する」: 続けて押しても、間をあける決まりで人が外れない', () => {
  const v = boot(NOW);
  v.press('allrun');
  const empty = JSON.stringify(v.Store.load()); // 組んだだけの状態。1回目の募集のあと、送った記録だけ残して空きを元に戻す
  v.press('second');
  const after = v.Store.load();
  const helps = after.notifyLog.filter((e) => e.type === 'help').length;
  assert.ok(helps > 0);
  after.assignments = JSON.parse(empty).assignments;
  after.helpRequests.forEach((r) => { r.helpers = []; r.volunteers = []; });
  const key = Object.keys(v.mem).find((k) => /sonaria-scheduler/.test(k) && /"assignments"/.test(v.mem[k]));
  const again = (opts) => { v.mem[key] = JSON.stringify(after); return v.Store.secondRecruit(v.Store.load(), '高橋 誠', opts); };
  const held = again({});
  const forced = again({ force: true });
  assert.ok(forced.ok && forced.sent > (held.sent || 0), '間をあける決まりに止められた');
  assert.equal(forced.sent, helps, '1回目と同じ人数に届いていない');
});

test('まだ組んでいない週に入ったら、「空きはありません」とは言わず、組む画面へ進める', () => {
  const v = boot('2027-01-05T09:00:00+09:00', 'ja', (() => { const o = boot(NOW); return o.mem; })());
  const rows = nearRows(v.root.innerHTML, 'nearstore');
  assert.equal(rows.length, 5);
  assert.ok(rows.every((r) => /未作成/.test(r.html)), '見本が組み直されていて、確かめられていない');
  assert.match(v.text(), /まだ組んでいない日があります/);
  assert.ok(!/空きはありません/.test(v.text()));
  const b = v.root.innerHTML.match(/data-act="nearblank" data-v="(\w+)" data-d="([\d-]+)"/);
  assert.equal(b[2], '2027-01-05');
  v.press('nearblank', { 'data-v': b[1], 'data-d': b[2] });
  assert.match(v.root.innerHTML, /data-act="mkauto"/);
  assert.match(v.text(), /1月4日/);
  v.press('mkauto');
  v.press('tab', { 'data-v': 'tasks' });
  assert.ok(!v.root.innerHTML.includes('data-act="nearblank" data-v="' + b[1] + '" data-d="2027-01-05"'));
});

test('最初の画面の店舗の行を押すと、いちばん近い空きのある日が開く', () => {
  const v = boot(NOW);
  const s = v.Store.load();
  nearRows(v.root.innerHTML, 'nearstore').forEach((r) => {
    const g = v.Store.nearTerm(s, r.id)[7].gaps[0];
    v.press('nearstore', { 'data-v': r.id });
    assert.match(v.root.innerHTML, /data-act="publish" data-v="day"/);
    assert.ok(v.text().includes('1' + (g.date.slice(5, 7) === '12' ? '2月' : '月') + Number(g.date.slice(8)) + '日'), r.id);
    v.press('tab', { 'data-v': 'tasks' });
  });
});

test('今日の空きは、いまの時刻から先だけを数える', () => {
  const at = (iso) => { const v = boot(iso); return { v, s: v.Store.load() }; };
  const { v, s } = at('2026-12-26T18:05:00+09:00');
  const x = v.Store.shortOf(s, 's11', ['2026-12-26'], []);
  // 誰もいなければ、18:15〜24:00 の必要な人数がそのまま空き
  const need = v.E.coverage(v.Store.requirementsFor(s, 's11', '2026-12-26'), [], '2026-12-26').filter((q) => q.from >= 1095).reduce((a, q) => a + q.need, 0);
  assert.equal(x.short, need);
  assert.ok(x.days[0].gaps.every((g) => g.from >= 1095));
});

test('上の「シフト」を押すと店舗の一覧が開き、押した店舗のシフトへ進む。もう一度押すと閉じる', () => {
  const v = boot(NOW);
  assert.ok(!v.root.innerHTML.includes('store-menu'));
  v.press('shiftmenu');
  assert.equal(nearRows(v.root.innerHTML, 'pickstore').length, 5);
  v.press('shiftmenu');
  assert.ok(!v.root.innerHTML.includes('store-menu'));
  // 開いたまま別のボタンを押したら閉じる
  v.press('shiftmenu');
  v.press('neardays', { 'data-v': 3 });
  assert.ok(!v.root.innerHTML.includes('store-menu'));
  v.press('shiftmenu');
  v.press('pickstore', { 'data-v': 's15' });
  assert.ok(!v.root.innerHTML.includes('store-menu'));
  assert.match(v.text(), /東口店のシフト/);
});

test('日のシフト: 目盛りは1時間ごと。名前と時間が、棒の外に省かず出る（スタッフ・店長とも）', () => {
  const staff = boot(NOW, 'ja', { 'sonaria-scheduler:session': JSON.stringify({ lang: 'ja', userId: 'c001' }) });
  staff.press('etab', { 'data-v': 'store' });
  staff.press('smode', { 'data-v': 'day' });
  const gm = boot(NOW);
  gm.press('open', { 'data-loc': 's11', 'data-d': '2026-12-26' });
  [staff, gm].forEach((v) => {
    const h = v.root.innerHTML.match(/tl-hours[^>]*>([\s\S]*?)<\/div>/)[1];
    assert.equal([...h.matchAll(/>(\d+)</g)].map((m) => m[1]).join(), Array.from({ length: 24 }, (_, i) => i).join());
    const who = [...v.root.innerHTML.matchAll(/tl-who"><strong>([^<]+)<\/strong><span class="tnum">([^<]+)</g)];
    assert.ok(who.length > 5);
    who.forEach((m) => assert.match(m[2], /^(前日)?\d{2}:\d{2}〜(翌)?\d{2}:\d{2}$/));
  });
});

test('どの画面も、日英・店長・担当者・スタッフで壊れずに描ける。外した店舗の名前が出ない', () => {
  const gone = /キッチン|ホール|エリアマネ|\bAM\b|Kitchen|中央店|本町|駅前通り|川沿い|港町|緑町|桜通り|東町|Honmachi|Riverside|Harbor|Midori|Sakura|Station Street|10店|undefined|NaN|\[object/;
  ['ja', 'en'].forEach((lang) => {
    const v = boot(NOW, lang);
    const look = (name) => { const m = v.text().match(gone); assert.ok(!m, lang + ' ' + name + ': ' + (m && m[0])); };
    look('組む前');
    v.press('allrun'); look('組んだ後');
    ['tasks', 'make', 'shifts', 'subs', 'help', 'gmset', 'overview', 'stores', 'tpl', 'staff', 'collect', 'stamps', 'notify', 'testdata', 'metrics', 'hist'].forEach((tab) => { v.press('tab', { 'data-v': tab }); look(tab); });
    v.press('tab', { 'data-v': 'shifts' });
    ['month', 'week', 'day'].forEach((w) => { v.press('view', { 'data-v': w }); look(w); });
    // 希望を集める単位を、GM の個人設定で月ごとに変える
    v.press('tab', { 'data-v': 'gmset' });
    v.press('unit', { 'data-v': 'month' }); v.press('unitapply'); look('月ごと');
    assert.ok(v.Store.load().locations.every((l) => l.wishUnit === 'month'), '全店舗に効いていない');
    v.press('allopen', { 'data-v': 's11' });
    v.press('mkauto'); look('月ごとで組む');
    v.press('tab', { 'data-v': 'tasks' }); look('月ごとの最初の画面');
  });
  ['c011'].forEach((id) => { const v = boot(NOW, 'ja', { 'sonaria-scheduler:session': JSON.stringify({ lang: 'ja', userId: id }) }); assert.ok(!gone.test(v.text()), id); });
  // 前に AM で入っていた人は、入口の画面から始める
  const am = boot(NOW, 'ja', { 'sonaria-scheduler:session': JSON.stringify({ lang: 'ja', userId: 'a_am1' }) });
  assert.match(am.text(), /店長（GM）として試す/);
  // 前に試した人の番号が無くなっていても、入口の画面から始められる
  const v = boot(NOW, 'ja', { 'sonaria-scheduler:session': JSON.stringify({ lang: 'ja', userId: 'c185' }), 'sonaria-scheduler:v6': '{"version":6}' });
  assert.match(v.text(), /店長（GM）として試す/);
});
