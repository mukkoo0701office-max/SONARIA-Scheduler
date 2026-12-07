// テストシミュレーション（架空テスター（クルー＋GM・AM）で、指示書の13項目を保存側の処理で確かめる）
// 画面の確認（月・週・日の表示、スタンプ非表示の見た目など）はブラウザで行い、docs/TEST_SIMULATION_RESULTS.md に記録する
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadStore } = require('./helpers/load-store');

const plain = (x) => JSON.parse(JSON.stringify(x));
const HOUR = 3600000;
const NOW = Date.parse('2026-12-08T10:00:00+09:00');

function setup(extra) {
  const env = loadStore(extra);
  env.Store.setNow(NOW);
  const s = env.Store.load();
  const crews = s.users.filter((u) => u.role === 'employee');
  return Object.assign(env, { s, crews });
}

test('1. 全クルー分の希望シフトを提出できる（指示書の50人以上）', () => {
  const { Store, s, crews } = setup();
  let st = s;
  crews.forEach((u) => {
    const p = Store.openPeriod(st, u.homeLocationId);
    const r = Store.commit(st, (x) => { x.submissions[u.id + '|' + p.id] = { submittedAt: Store.nowIso() }; });
    assert.ok(r.ok);
    st = r.state;
  });
  const done = crews.filter((u) => Store.submissionStatus(st, u, Store.openPeriod(st, u.homeLocationId)) === 'submitted');
  assert.ok(crews.length >= 50);
  assert.equal(done.length, crews.length);
});

test('2. 未提出者を自動で抽出できる（「希望未提出」「期限超過」パターンの人）', () => {
  const { Store, s, crews } = setup();
  const missing = crews.filter((u) => Store.submissionStatus(s, u, Store.openPeriod(s, u.homeLocationId)) !== 'submitted');
  assert.ok(missing.length > 0);
  assert.ok(missing.every((u) => ['unsubmitted', 'late'].includes(u.pattern)));
  const expected = crews.filter((u) => u.pattern === 'unsubmitted' || u.pattern === 'late');
  assert.deepEqual(missing.map((u) => u.id).sort(), expected.map((u) => u.id).sort());
});

test('3. 提出期限を過ぎると通常の提出はできず、管理者が許可すれば期限後も提出できる（24:00 の扱い）', () => {
  const { Store, E, s, crews } = setup();
  const u = crews.find((x) => x.pattern === 'unsubmitted');
  const p = Store.openPeriod(s, u.homeLocationId);
  const dl = Store.deadlineOf(s, u.homeLocationId, p);
  const parts = E.deadlineParts(dl);
  assert.ok(['24:00', '18:00'].includes(parts.text)); // 店舗の締切時刻（初期は 24:00、1店舗だけ 18:00）
  Store.setNow(E.jstMs(dl) - 60000); // 締切の1分前
  assert.equal(Store.canSubmit(s, u, p), true);
  Store.setNow(E.jstMs(dl)); // 締切ちょうど
  assert.equal(Store.canSubmit(s, u, p), false);
  assert.equal(Store.submissionStatus(s, u, p), 'late');
  const r = Store.commit(s, (x) => { x.lateAllow[u.homeLocationId + '|' + p.id] = { all: false, uids: [u.id] }; });
  assert.equal(Store.canSubmit(r.state, u, p), true);
  // 「京急蒲田駅前店」は締切後〜開始前の期間があり、期限超過の人がいる
  Store.setNow(NOW);
  const s3crews = crews.filter((x) => x.homeLocationId === 's3');
  const open = Store.openPeriod(s, 's3');
  const closed = E.shiftPeriod(open, -1);
  assert.ok(Store.isClosed(s, 's3', closed));
  assert.ok(s3crews.some((x) => Store.submissionStatus(s, x, closed) === 'late'));
});

test('4. 同じ催促は24時間連投できない（画面を開き直しても・別の端末でも）', () => {
  const { Store, s, crews, mem } = setup();
  const loc = 's11';
  const p = Store.openPeriod(s, loc);
  const targets = crews.filter((u) => u.homeLocationId === loc).map((u) => u.id);
  const req = { type: 'remind', loc, caseKey: p.id, to: targets, text: '提出してください', fromName: 'GM' };
  let r = Store.send(s, req);
  assert.ok(r.ok);
  assert.equal(r.sent.length, targets.length);
  r = Store.send(r.state, req); // 二重タップ・すぐの再送
  assert.equal(r.ok, false);
  assert.equal(r.nextAt, NOW + 24 * HOUR);
  // 別の端末（同じ保存先を読み込み直す）
  const other = loadStore(Object.assign({}, mem));
  other.Store.setNow(NOW + HOUR);
  const s2 = other.Store.load();
  assert.equal(other.Store.send(s2, req).ok, false);
  // 対象を広げても、送信済みの人には送らない
  const extra = crews.find((u) => u.homeLocationId !== loc).id;
  const r2 = other.Store.send(s2, Object.assign({}, req, { to: targets.concat([extra]) }));
  assert.deepEqual(plain(r2.sent), [extra]);
  // 24時間たてば送れる
  other.Store.setNow(NOW + 24 * HOUR);
  assert.ok(other.Store.send(other.Store.load(), req).ok);
});

test('5・6. ヘルプ募集を送れる。同じ募集は3時間送れず、別の募集・別の日は止めない', () => {
  const { Store, s, crews } = setup();
  const hr = s.helpRequests[0];
  const targets = crews.filter((u) => u.homeLocationId !== hr.fromLoc).slice(0, 6).map((u) => u.id);
  const req = { type: 'help', loc: hr.fromLoc, caseKey: hr.id, to: targets, text: 'ヘルプ募集', fromName: 'GM' };
  let r = Store.send(s, req);
  assert.ok(r.ok);
  r = Store.send(r.state, req);
  assert.equal(r.ok, false);
  assert.equal(r.nextAt, NOW + 3 * HOUR);
  assert.ok(Store.send(r.state, Object.assign({}, req, { caseKey: 'help-other' })).ok);
  Store.setNow(NOW + 3 * HOUR);
  assert.ok(Store.send(Store.load(), req).ok);
});

test('確定通知: 同じ確定版には1回だけ。内容を変えたら新しい通知として送れる', () => {
  const { Store, E, s } = setup();
  const loc = 's11';
  const asg = s.assignments.filter((a) => a.locationId === loc && a.status === 'published');
  const to = [...new Set(asg.map((a) => a.userId))];
  const v1 = E.publishVersion(asg);
  const req = { type: 'publish', loc, caseKey: 'p', version: v1, to, text: '確定しました', fromName: 'GM' };
  let r = Store.send(s, req);
  assert.ok(r.ok);
  r = Store.send(r.state, req);
  assert.equal(r.ok, false);
  const v2 = E.publishVersion(asg.slice(1));
  assert.ok(Store.send(r.state, Object.assign({}, req, { version: v2 })).ok);
});

test('7. 他店舗への応援勤務（ヘルプ）がある。重複配置は防ぐ', () => {
  const { E, s } = setup();
  const help = s.assignments.find((a) => a.help);
  assert.ok(help);
  const home = s.users.find((u) => u.id === help.userId).homeLocationId;
  assert.notEqual(home, help.locationId);
  // 同じ人を同じ時間に別の店舗へ入れようとすると重なりを検出する
  assert.equal(E.conflictsFor(s.assignments, { id: 'x', userId: help.userId, locationId: home, date: help.date, from: help.from + 60, to: help.to }).length, 1);
});

test('8. 勤務不可曜日と希望が重なったら勤務不可を優先し、例外日は勤務可能にする', () => {
  const { Store, E, s, crews } = setup();
  const u = crews.find((x) => x.pattern === 'exception');
  const prof = s.profiles[u.id];
  const okDay = Object.keys(prof.dayExceptions).find((d) => prof.dayExceptions[d] === 'ok');
  assert.equal(E.weekday(okDay), 2); // 火曜（毎週の勤務不可曜日）
  assert.equal(E.isNgDay(prof, okDay), false);
  assert.equal(E.isNgDay(prof, E.addDays(okDay, 7)), true);
  // 勤務不可曜日に希望を入れても、判定は勤務不可
  const ngDay = E.addDays(okDay, 7);
  const av = Object.assign({}, s.availability, { [u.id + '|' + ngDay]: { status: 'available', ranges: [{ from: 0, to: 1440 }] } });
  assert.equal(E.availabilityFor(av, u.id, ngDay, 1080, 1320, Store.ngFnFor(s)), 'unavailable');
  // 翌月以降にも自動で効く（曜日の設定）
  assert.equal(E.isNgDay(prof, E.addDays(okDay, 35)), true);
});

test('9. GM・AM の権限: GM はすべて、AM は担当店舗と設定された操作だけ', () => {
  const { Store, s } = setup();
  const gm = s.users.find((u) => u.title === 'GM');
  const am = s.users.find((u) => u.title === 'AM');
  assert.equal(gm.locationIds.length, 10);
  assert.equal(am.locationIds.length, 5);
  assert.equal(Store.can(s, gm, 'staffHome'), true);
  assert.equal(Store.can(s, am, 'staffHome'), false);
  assert.equal(Store.can(s, am, 'publish'), true);
  const r = Store.commit(s, (x) => { x.settings.amPerms.publish = false; });
  assert.equal(Store.can(r.state, am, 'publish'), false);
  assert.equal(Store.can(r.state, s.users.find((u) => u.role === 'employee'), 'publish'), false);
});

test('11. 日付跨ぎの勤務（22:00〜翌9:00・18:00〜翌2:00）が翌日の人数に数えられる', () => {
  const { E, s } = setup();
  const over = s.assignments.find((a) => a.to > 1440);
  assert.ok(over, '日付を跨ぐ勤務がテストデータにある');
  const next = E.addDays(over.date, 1);
  const cov = E.coverage([{ from: 0, to: 60, count: 1 }], [over], next);
  assert.equal(cov[0].have, 1);
});

test('12. スタンプの非表示はユーザーごとに保存され、登録内容は消えない', () => {
  const { Store, s, crews } = setup();
  const u = crews[0];
  const ps = plain(s.personalStamps[u.id]);
  const r = Store.commit(s, (x) => { x.profiles[u.id].hiddenStamps = ['p0', 'early']; });
  const again = plain(Store.load());
  assert.deepEqual(again.profiles[u.id].hiddenStamps, ['p0', 'early']);
  assert.deepEqual(again.personalStamps[u.id], ps);
  assert.ok(r.ok);
});

test('13. テストデータの一括削除・再生成（本番の利用者は残す。本番環境では使えない）', () => {
  const { Store, s } = setup();
  // 本番の利用者（isTester なし）を1人足しておく
  const r0 = Store.commit(s, (x) => { x.users.push({ id: 'real1', role: 'employee', name: '本番 太郎', homeLocationId: 's1', supportLocationIds: [] }); x.profiles.real1 = { ngDays: [] }; });
  let r = Store.deleteTestData(r0.state);
  assert.ok(r.ok);
  assert.deepEqual(plain(r.state.users.map((u) => u.id)), ['real1']);
  assert.equal(Object.keys(r.state.availability).length, 0);
  assert.equal(r.state.locations.length, 10); // マスターは残る
  r = Store.regenerateTestData(r.state);
  assert.equal(r.state.users.length, r0.state.users.length);
  assert.ok(r.state.users.some((u) => u.id === 'real1'));
  // 本番環境では作らない・消さない
});

test('13b. 本番環境（SONARIA_ENV=production）ではテスターを作らず、削除・再生成もできない', () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const mem = {};
  const window = { localStorage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } }, SONARIA_ENV: 'production' };
  window.self = window;
  const ctx = vm.createContext({ window, Intl, Date, Math, JSON, Object, Array, String, Number });
  for (const f of ['engine.js', 'store.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8').replace("typeof self !== 'undefined' ? self : this", 'window'), ctx);
  const s = window.SchedStore.load();
  assert.equal(s.users.length, 0);
  assert.equal(window.SchedStore.regenerateTestData(s).ok, false);
  assert.equal(window.SchedStore.deleteTestData(s).ok, false);
});

test('充足率: どの店舗も、シフト作成の仮配置案でテスターの希望から必要人数の 90〜95% を埋められる（2027年1月）', () => {
  const { Store, E, s } = setup();
  const next = Store.shiftMonth(s.currentMonth, 1);
  const dates = E.monthDates(next);
  const ng = Store.ngFnFor(s);
  Store.activeLocations(s).forEach((loc) => {
    // 画面の「仮配置案」と同じ: その店舗だけを、日付順に埋める
    const work = s.assignments.slice();
    dates.forEach((d) => {
      const ctx = { users: Store.usersForLocation(s, loc.id), availability: s.availability, assignments: work, ngFn: ng };
      E.autoFill(ctx, loc.id, d, Store.requirementsFor(s, loc.id, d), { capFor: Store.capFor(s) }).forEach((a) => work.push(a));
    });
    let need = 0;
    let have = 0;
    dates.forEach((d) => { const f = E.fill(Store.requirementsFor(s, loc.id, d), work.filter((a) => a.locationId === loc.id), d); need += f.need; have += f.have; });
    const rate = have / need;
    assert.ok(rate >= 0.9 && rate <= 0.95, loc.name.ja + ' ' + (rate * 100).toFixed(1) + '%');
    // 同じ人の重複配置は1件もない
    work.forEach((a) => assert.equal(E.conflictsFor(work, a).length, 0));
  });
});
