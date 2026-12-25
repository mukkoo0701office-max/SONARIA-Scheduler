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
  const offset = Date.parse(iso);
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
  return { root, press, Store: window.SchedStore, E: window.SchedEngine, text: () => root.innerHTML.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '\n').replace(/\n\s*\n+/g, '\n') };
}
const NOW = '2026-12-26T06:00:00+09:00';
const num = (x) => Number(x.replace(/,/g, ''));
// 店舗の行（店名 → 時間）。「5%・15.75時間」か「埋まった」
function storeRows(html) {
  return [...html.matchAll(/data-act="allopen" data-v="(\w+)">([\s\S]*?)<\/button>/g)].map((m) => {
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

test('どの画面も、日英・店長・担当者・スタッフで壊れずに描ける。外した店舗の名前が出ない', () => {
  const gone = /中央店|本町|駅前通り|川沿い|港町|緑町|桜通り|東町|Honmachi|Riverside|Harbor|Midori|Sakura|Station Street|10店|undefined|NaN|\[object/;
  ['ja', 'en'].forEach((lang) => {
    const v = boot(NOW, lang);
    const look = (name) => { const m = v.text().match(gone); assert.ok(!m, lang + ' ' + name + ': ' + (m && m[0])); };
    look('組む前');
    v.press('allrun'); look('組んだ後');
    ['tasks', 'make', 'shifts', 'subs', 'help', 'overview', 'stores', 'tpl', 'staff', 'roles', 'collect', 'stamps', 'notify', 'testdata', 'metrics', 'hist'].forEach((tab) => { v.press('tab', { 'data-v': tab }); look(tab); });
    v.press('tab', { 'data-v': 'shifts' });
    ['month', 'week', 'day'].forEach((w) => { v.press('view', { 'data-v': w }); look(w); });
    // 店舗を月ごとに変えても、行に期間を出して描ける
    v.press('allopen', { 'data-v': 's11' });
    v.press('unit', { 'data-v': 'month' }); v.press('unitapply'); look('月ごと');
    v.press('mkauto'); look('月ごとで組む');
    v.press('tab', { 'data-v': 'tasks' }); look('期間が混ざる');
  });
  ['a_am1', 'c011'].forEach((id) => { const v = boot(NOW, 'ja', { 'sonaria-scheduler:session': JSON.stringify({ lang: 'ja', userId: id }) }); assert.ok(!gone.test(v.text()), id); });
  // 前に試した人の番号が無くなっていても、入口の画面から始められる
  const v = boot(NOW, 'ja', { 'sonaria-scheduler:session': JSON.stringify({ lang: 'ja', userId: 'c185' }), 'sonaria-scheduler:v6': '{"version":6}' });
  assert.match(v.text(), /店長（GM）として試す/);
});
