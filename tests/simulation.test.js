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
  // GM の回収スケジュール: 締切は（土）翌1:00 = 日曜 1:00
  assert.equal(parts.text, '01:00');
  assert.equal(E.weekday(parts.date), 0);
  Store.setNow(E.jstMs(dl) - 60000); // 締切の1分前
  assert.equal(Store.canSubmit(s, u, p), true);
  Store.setNow(E.jstMs(dl)); // 締切ちょうど
  assert.equal(Store.canSubmit(s, u, p), false);
  assert.equal(Store.submissionStatus(s, u, p), 'late');
  const r = Store.commit(s, (x) => { x.lateAllow[u.homeLocationId + '|' + p.id] = { all: false, uids: [u.id] }; });
  assert.equal(Store.canSubmit(r.state, u, p), true);
  // 1週間ごとなので、どの店舗にも締切後〜開始前の期間があり、期限超過の人がいる（中央口店で確かめる）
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
  // AM は、いったん外している（Store.USE_AM）。また使うときのために、権限の判定だけは残してある
  assert.equal(Store.USE_AM, false);
  const am = { id: 'a_am1', title: 'AM', role: 'store', locationIds: ['s11', 's12', 's15'] };
  assert.equal(gm.locationIds.length, 5);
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
  const r0 = Store.commit(s, (x) => { x.users.push({ id: 'real1', role: 'employee', name: '本番 太郎', homeLocationId: 's11', supportLocationIds: [] }); x.profiles.real1 = { ngDays: [] }; });
  let r = Store.deleteTestData(r0.state);
  assert.ok(r.ok);
  assert.deepEqual(plain(r.state.users.map((u) => u.id)), ['real1']);
  assert.equal(Object.keys(r.state.availability).length, 0);
  assert.equal(r.state.locations.length, 5); // マスターは残る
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

test('充足率（2段階）: どの店舗も自店のクルーだけで 90〜95%、残りをほかの店舗のヘルプで埋める（2027年1月・深夜2人体制）', () => {
  const { Store, E, s } = setup();
  // 雛形は深夜帯（22:00〜翌9:00）2名
  const req = Store.requirementsFor(s, 's11', '2027-01-06');
  const at = (m) => req.filter((r) => r.from <= m && r.to > m).reduce((n, r) => n + r.count, 0);
  assert.ok(at(23 * 60) >= 2, '深夜は2名以上');
  const plan = Store.planAll(s, { scope: 'month', month: '2027-01', clear: true, help: true });
  plan.stores.forEach((x) => {
    assert.ok(x.ownRate >= 0.9 && x.ownRate <= 0.95, '自店だけ ' + x.loc + ' ' + (x.ownRate * 100).toFixed(1) + '%');
    assert.ok(x.rate >= x.ownRate);
  });
  const all = s.assignments.concat(plan.add);
  plan.add.forEach((a) => assert.equal(E.conflictsFor(all, a).length, 0));
  const helps = plan.add.filter((a) => a.help);
  assert.ok(helps.length > 0);
  helps.forEach((a) => {
    assert.notEqual(a.helpFrom, a.locationId);
    assert.equal(s.users.find((u) => u.id === a.userId).homeLocationId, a.helpFrom);
    assert.notEqual(s.profiles[a.userId].helpPref, 'no'); // ヘルプを受けない人は入れない
  });
  // 1段目は自店のクルーだけ
  plan.add.filter((a) => !a.help).forEach((a) => assert.equal(s.users.find((u) => u.id === a.userId).homeLocationId, a.locationId));
});

test('テスターは各店舗に同じ人数・同じパターン構成。手で操作するのは5名で、ほかは自動で応答する', () => {
  const { Store, s, crews } = setup();
  const by = {};
  crews.forEach((u) => { (by[u.homeLocationId] = by[u.homeLocationId] || []).push(u.pattern); });
  const lists = Object.values(by).map((l) => l.slice().sort().join(','));
  assert.equal(new Set(lists).size, 1); // どの店舗も同じ構成
  assert.equal(Object.keys(by).length, 5);
  const manual = crews.filter((u) => u.manualNo);
  assert.deepEqual(plain(manual.map((u) => u.manualNo).sort()), [1, 2, 3, 4, 5]);
  assert.equal(new Set(manual.map((u) => u.homeLocationId)).size, 5);
  assert.ok(manual.every((u) => !Store.isBot(u)));
  assert.equal(crews.filter((u) => Store.isBot(u)).length, crews.length - 5);
});

test('自動応答: 催促を送ると、自動のテスターはすぐに提出し既読にする。手で操作するテスターは何もしない', () => {
  const { Store, s, crews } = setup();
  const loc = 's11';
  const p = Store.openPeriod(s, loc);
  const missing = crews.filter((u) => u.homeLocationId === loc && Store.submissionStatus(s, u, p) !== 'submitted');
  const manual = missing.find((u) => u.manualNo);
  assert.ok(manual, 'テスター1（未提出）がいる');
  assert.ok(missing.some((u) => Store.isBot(u)));
  const r = Store.send(s, { type: 'remind', loc, caseKey: p.id, to: missing.map((u) => u.id), text: 'テスト', fromName: 'GM' });
  assert.ok(r.ok);
  assert.equal(r.bot.submitted, missing.length - 1);
  missing.forEach((u) => {
    const st = Store.submissionStatus(r.state, u, p);
    if (u.manualNo) assert.notEqual(st, 'submitted');
    else {
      assert.equal(st, 'submitted');
      // 勤務不可曜日の日には希望を入れていない
      Object.keys(r.state.availability).filter((k) => k.startsWith(u.id + '|')).forEach((k) => assert.ok(!Store.ngFnFor(r.state)(u.id, k.split('|')[1]), k));
    }
  });
  const msg = r.state.messages[0];
  assert.ok(!msg.readBy[manual.id]);
  assert.equal(Object.keys(msg.readBy).length, missing.length - 1);
});

test('自動応答: 期限後の催促は、許可が無ければ既読だけ。許可すると提出する', () => {
  const { Store, E, s: s0, crews } = setup();
  // 中央口店の、締切後・開始前の期間に未提出の自動テスターを作る
  const u = crews.find((x) => Store.isBot(x) && x.homeLocationId === 's3');
  const p = E.shiftPeriod(Store.openPeriod(s0, 's3'), -1);
  assert.ok(p.start > s0.today && Store.isClosed(s0, 's3', p));
  const s = Store.commit(s0, (x) => { delete x.submissions[u.id + '|' + p.id]; }).state;
  assert.equal(Store.submissionStatus(s, u, p), 'late');
  let r = Store.send(s, { type: 'remind', loc: 's3', caseKey: p.id, to: [u.id], text: 'x', fromName: 'GM' });
  assert.equal(r.bot.submitted, 0);
  assert.equal(r.bot.read, 1);
  const r2 = Store.commit(r.state, (x) => { x.lateAllow['s3|' + p.id] = { all: true, uids: [] }; });
  Store.setNow(NOW + 25 * HOUR);
  r = Store.send(r2.state, { type: 'remind', loc: 's3', caseKey: p.id, to: [u.id], text: 'x', fromName: 'GM' });
  assert.equal(r.bot.submitted, 1);
  assert.equal(Store.submissionStatus(r.state, u, p), 'submitted');
  assert.equal(r.state.submissions[u.id + '|' + p.id].late, true);
});

test('自動応答: ヘルプ募集には、本人の設定で受けられる人のうち一部が応募する', () => {
  const { Store, s, crews } = setup();
  const req = s.helpRequests[0];
  const to = crews.filter((u) => Store.isBot(u) && u.homeLocationId !== req.fromLoc).map((u) => u.id);
  const r = Store.send(s, { type: 'help', loc: req.fromLoc, caseKey: req.id, to, text: 'ヘルプ', fromName: 'GM', meta: { helpId: req.id } });
  assert.ok(r.bot.volunteered > 0 && r.bot.volunteered < to.length);
  const vols = r.state.helpRequests[0].volunteers;
  assert.equal(vols.length, r.bot.volunteered);
  vols.forEach((v) => assert.equal(Store.helpBlocked(r.state, v.uid, req.date), null));
});

test('GM のコマンド: 全店舗の仮シフトをまとめて組む（下書きだけ・重複なし・勤務不可の日に入れない・90%以上）', () => {
  const { Store, E, s } = setup();
  const plan = Store.planAll(s, { scope: 'month', month: '2027-01', clear: true });
  assert.equal(plan.stores.length, 5);
  assert.ok(plan.add.length > 0);
  assert.ok(plan.add.every((a) => a.status === 'draft'));
  const all = s.assignments.concat(plan.add);
  plan.add.forEach((a) => assert.equal(E.conflictsFor(all, a).length, 0));
  const ng = Store.ngFnFor(s);
  plan.add.forEach((a) => assert.notEqual(E.availabilityFor(s.availability, a.userId, a.date, a.from, a.to, ng), 'unavailable'));
  plan.stores.forEach((x) => assert.ok(x.rate >= 0.9, x.loc + ' ' + x.rate));
  assert.ok(plan.add.every((a) => !a.help)); // help を指定しなければヘルプは入れない
  // state は変えない
  assert.equal(Store.load().assignments.length, s.assignments.length);
  // 受付中の期間でも組める。5店舗とも同じ1週間（店舗どうしの数字をそのまま比べられるように）
  const open = Store.planAll(s, { scope: 'open' });
  assert.equal(new Set(open.stores.map((x) => x.period.id)).size, 1);
  assert.equal(open.stores[0].period.unit, 'week');
});

test('効果測定: 提出率・自店だけ／ヘルプ込みの充足率・未充足人時・ヘルプが埋まるまでの時間・作成時間を出せる', () => {
  const { Store, s } = setup();
  const plan = Store.planAll(s, { scope: 'month', month: '2027-01', clear: true, help: true });
  const st = Store.commit(s, (x) => { plan.add.forEach((a, i) => { a.id = 'p' + i; x.assignments.push(a); }); }, { type: 'hAuto', loc: '*', detail: 't' }).state;
  Store.setNow(NOW + 2 * HOUR);
  const st2 = Store.commit(st, () => {}, { type: 'hPublish', loc: 's11', detail: 't' }).state;
  const p = { id: 'month:2027-01-01', unit: 'month', start: '2027-01-01', end: '2027-01-31' };
  const m = Store.metrics(st2, 's11', p);
  assert.ok(m.ownRate >= 0.9 && m.ownRate <= 0.95);
  assert.ok(m.rate >= m.ownRate);
  assert.ok(m.unfilledHours >= 0);
  // 提出は1週間ごとなので、提出率は受付中の週で見る
  const w = Store.metrics(st2, 's11', Store.openPeriod(st2, 's11'));
  assert.ok(w.submitRate > 0 && w.submitRate <= 1);
  assert.equal(Math.round(m.buildH), 2);
});

test('ヘルプで入れた勤務は、出ているヘルプ要請に結びつき、人数に達すると埋まる', () => {
  const { Store, s } = setup();
  const req = s.helpRequests[0];
  const st = Store.commit(s, (x) => {
    const a = { id: 'h1', userId: 'c001', locationId: req.fromLoc, date: req.date, from: req.from, to: req.to, status: 'draft', help: true, helpFrom: 's11' };
    x.assignments.push(a);
    assert.equal(Store.linkHelp(x, [a], 'gm'), 1);
  }).state;
  const r = st.helpRequests[0];
  assert.equal(r.helpers.length, 1);
  assert.equal(r.helpers[0].uid, 'c001');
  assert.ok(r.helpers.length >= r.count);
});

test('回収スケジュール: （木）9:00 回収 → （土）翌1:00 締切 → （月）9:00 再回収 → （月）翌1:00 再回収の締切（期間の開始の2週前の週）', () => {
  const { Store, E, s } = setup();
  const p = E.periodOf('week', '2026-12-21'); // 月曜はじまりの週
  const c = Store.collectionOf(s, p);
  assert.equal(c.collectAt, '2026-12-10T09:00:00+09:00'); // 木
  assert.equal(c.deadline, '2026-12-13T01:00:00+09:00'); // 土の翌1:00
  assert.equal(c.recollectAt, '2026-12-14T09:00:00+09:00'); // 月
  assert.equal(c.recollectDeadline, '2026-12-15T01:00:00+09:00'); // 月の翌1:00
  // 月ごとの期間（2027年1月は金曜はじまり）は、開始日を含む週の月曜（12/28）から数える
  assert.equal(Store.collectionOf(s, E.periodOf('month', '2027-01-01')).collectAt, '2026-12-17T09:00:00+09:00');
  // GM が変えると、すべての店舗の締切が変わる
  const st = Store.commit(s, (x) => { x.settings.collection.deadline = { day: 4, min: 1080 }; }).state;
  assert.equal(Store.deadlineOf(st, 's11', p), '2026-12-11T18:00:00+09:00');
});

test('回収・再回収: 時刻が来たら回収を1回だけ自動で送り、締切後は GM の1ボタンで全店舗の未提出者に再回収（再回収の締切まで提出できる）', () => {
  const { Store, E, s, crews } = setup();
  const p = E.periodOf('week', '2026-12-21');
  // 回収の時刻（12/10 9:00）の直後
  Store.setNow(Date.parse('2026-12-10T09:05:00+09:00'));
  let st = Store.load();
  let r = Store.tick(st);
  assert.ok(r.ok && r.sent > 0);
  assert.equal(Store.tick(r.state).ok, false); // 同じ期間には1回だけ
  st = r.state;
  const s3 = crews.filter((u) => u.homeLocationId === 's3');
  // 自動のテスターは回収で提出する（「希望未提出」「期限超過」パターンの人は出さない）
  const bots = s3.filter((u) => Store.isBot(u) && u.pattern !== 'unsubmitted' && u.pattern !== 'late');
  bots.forEach((u) => assert.equal(Store.submissionStatus(st, u, p), 'submitted', u.id));
  // 締切（12/13 1:00）の後
  Store.setNow(Date.parse('2026-12-13T10:00:00+09:00'));
  st = Store.load();
  const targets = Store.recollectTargets(st).filter((x) => x.period.id === p.id && x.loc === 's3');
  assert.equal(targets.length, 1);
  const late = targets[0].uids;
  assert.ok(late.length > 0);
  r = Store.recollectAll(st, 'GM');
  assert.ok(r.ok && r.stores > 0);
  st = r.state;
  // 自動のテスターは再回収で提出し、手で操作するテスターは再回収の締切まで提出できる
  late.forEach((uid) => {
    const u = st.users.find((x) => x.id === uid);
    if (Store.isBot(u)) assert.equal(Store.submissionStatus(st, u, p), 'submitted');
    else assert.equal(Store.canSubmit(st, u, p), true);
  });
  Store.setNow(Date.parse('2026-12-15T01:00:00+09:00')); // 再回収の締切
  const manual = late.map((id) => st.users.find((x) => x.id === id)).find((u) => !Store.isBot(u));
  if (manual) assert.equal(Store.canSubmit(st, manual, p), false);
  assert.equal(Store.recollectTargets(st).filter((x) => x.period.id === p.id).length, 0);
});

test('仮配置の優先順位: 固定シフト → 自店 → 希望しているヘルプ可能な人 → GM のヘルプ再募集（応募者で埋める）で充足率100%に近づける', () => {
  const { Store, s } = setup();
  const plan = Store.planAll(s, { scope: 'month', month: '2027-01', clear: true, help: true });
  let st = Store.commit(s, (x) => { plan.add.forEach((a) => { a.id = Store.newId(x); x.assignments.push(a); }); Store.linkHelp(x, plan.add, 'gm'); }).state;
  const periods = {};
  Store.activeLocations(st).forEach((l) => { periods[l.id] = { id: 'month:2027-01-01', unit: 'month', start: '2027-01-01', end: '2027-01-31' }; });
  const r = Store.helpReinfo(st, 'GM', { periods });
  assert.ok(r.ok && r.requests > 0 && r.volunteered > 0);
  const a = Store.acceptVolunteers(r.state, 'GM');
  assert.ok(a.ok && a.placed > 0);
  st = a.state;
  const E = require('../js/engine.js');
  const dates = E.monthDates('2027-01');
  plan.stores.forEach((x) => {
    const after = Store.rateOf(st, x.loc, dates, st.assignments);
    assert.ok(after >= x.rate, x.loc);
    assert.ok(after >= 0.97, x.loc + ' ' + (after * 100).toFixed(1));
  });
  st.assignments.forEach((x) => assert.equal(E.conflictsFor(st.assignments, x).length, 0));
});

test('深夜帯のワンオペは禁止: 22:00〜翌9:00 にかかるワンオペの例外は必要人数に効かない', () => {
  const { Store, s } = setup();
  const before = Store.requirementsFor(s, 's11', '2027-01-06');
  const st = Store.commit(s, (x) => { x.overrides.push({ id: 'ovn', locationId: 's11', date: '2027-01-06', from: 1380, to: 1680, count: 1, kind: 'oneop' }); }).state;
  assert.deepEqual(JSON.parse(JSON.stringify(Store.requirementsFor(st, 's11', '2027-01-06'))), JSON.parse(JSON.stringify(before)));
  assert.ok(Store.nightOneop({ from: 1380, to: 1680, count: 1 }));
  assert.ok(!Store.nightOneop({ from: 900, to: 1020, count: 1 }));
});

test('GM の1ボタン: 未提出は全店舗まとめて片づく（締切前は催促、締切後は再回収）', () => {
  const { Store, s } = setup();
  // 回収の時刻の後（12/10 9:05）: 締切前の期間 → 催促
  Store.setNow(Date.parse('2026-12-10T09:05:00+09:00'));
  let st = Store.load();
  st = Store.tick(st).state;
  let tg = Store.chaseTargets(st);
  assert.ok(tg.length && tg.every((x) => x.kind === 'remind'));
  let r = Store.chaseAll(st, 'GM');
  assert.ok(r.ok && r.sent > 0);
  st = r.state;
  // 自動のテスターは出し、残りは手で操作するテスターだけ。24時間はもう送らない
  tg = Store.chaseTargets(st);
  tg.forEach((x) => x.uids.forEach((uid) => assert.ok(!Store.isBot(st.users.find((u) => u.id === uid)))));
  assert.equal(Store.chaseAll(st, 'GM').ok, false);
  // 締切の後（12/13 10:00）: 再回収
  Store.setNow(Date.parse('2026-12-13T10:00:00+09:00'));
  st = Store.load();
  tg = Store.chaseTargets(st);
  assert.ok(tg.some((x) => x.kind === 'recollect'));
});

test('GM の1ボタン: 仮シフトを組んだあと、埋まらない枠の二次募集で応募者がそのまま入り、ほぼ100%になる', () => {
  const { Store, E, s } = setup();
  // 仮シフトを組む前は二次募集しない（公開済みの今月の欠員は数えない）
  assert.equal(Store.secondTargets(s).length, 0);
  const plan = Store.planAll(s, { scope: 'open', clear: true, help: true });
  let st = Store.commit(s, (x) => { plan.add.forEach((a) => { a.id = Store.newId(x); x.assignments.push(a); }); Store.linkHelp(x, plan.add, 'gm'); }).state;
  const before = Store.secondTargets(st);
  assert.ok(before.length > 0);
  const r = Store.secondRecruit(st, 'GM');
  assert.ok(r.ok && r.placed > 0);
  st = r.state;
  plan.stores.forEach((x) => {
    const rate = Store.rateOf(st, x.loc, E.periodDates(x.period).filter((d) => d >= st.today), st.assignments);
    assert.ok(rate >= 0.97, x.loc + ' ' + (rate * 100).toFixed(1));
  });
  st.assignments.forEach((a) => assert.equal(E.conflictsFor(st.assignments, a).length, 0));
});

test('二次募集の空き枠は、仮シフトの充足率と同じ期間（店舗ごとの次に組む期間1つ）で数える', () => {
  const { Store, E, s } = setup();
  const plan = Store.planAll(s, { scope: 'open', clear: true, help: true });
  let st = Store.commit(s, (x) => { plan.add.forEach((a) => { a.id = Store.newId(x); x.assignments.push(a); }); Store.linkHelp(x, plan.add, 'gm'); }).state;
  const check = (state) => {
    const targets = Store.secondTargets(state);
    // 1店舗に1期間だけ。期間は仮シフトと同じ
    assert.equal(new Set(targets.map((x) => x.loc)).size, targets.length);
    targets.forEach((x) => assert.equal(x.period.id, Store.planPeriod(state, x.loc).id, x.loc));
    plan.stores.forEach((x) => {
      assert.equal(x.period.id, Store.planPeriod(state, x.loc).id);
      const dates = E.periodDates(x.period).filter((d) => d >= state.today);
      const rate = Store.rateOf(state, x.loc, dates, state.assignments);
      const t = targets.find((y) => y.loc === x.loc);
      // 同じ店で充足率100%なら空き枠は0、空き枠0なら充足率100%
      if (rate >= 1) assert.ok(!t, x.loc + ' は100%なのに空き枠 ' + (t && t.gaps));
      else assert.ok(t && t.gaps > 0, x.loc + ' は ' + (rate * 100).toFixed(1) + '% なのに空き枠が0');
    });
  };
  check(st);
  // 100% の店がある状態でも確かめる（二次募集で埋めたあと）
  st = Store.secondRecruit(st, 'GM').state;
  check(st);
  // 空き枠を1つ作ると、その店だけが対象になる
  const x0 = plan.stores[0];
  const victim = st.assignments.find((a) => a.locationId === x0.loc && a.date >= x0.period.start && a.date <= x0.period.end && a.date >= st.today);
  st = Store.commit(st, (x) => { x.assignments = x.assignments.filter((a) => a.id !== victim.id); }).state;
  check(st);
  assert.ok(Store.secondTargets(st).some((y) => y.loc === x0.loc));
});

test('ヘルプ募集の状態: 人数がそろった募集と、期限が過ぎた募集を分ける（お知らせの文言を分けるため）', () => {
  const { Store } = setup();
  const now = NOW; // 2026-12-08 10:00
  const base = { status: 'open', date: '2026-12-20', from: 1080, to: 1320, count: 1, deadlineAt: '2026-12-18T00:00:00+09:00', helpers: [], volunteers: [] };
  assert.equal(Store.helpPhase(base, now), 'recruiting');
  // 期限の前でも、人数がそろえば「埋まった」（期限切れではない）
  assert.equal(Store.helpPhase(Object.assign({}, base, { helpers: [{ uid: 'c001' }] }), now), 'filled');
  // 期限を過ぎた
  assert.equal(Store.helpPhase(base, Date.parse('2026-12-18T00:00:00+09:00')), 'expired');
  // その日を過ぎた
  assert.equal(Store.helpPhase(Object.assign({}, base, { date: '2026-12-07', deadlineAt: null }), now), 'expired');
  // 取り下げ
  assert.equal(Store.helpPhase(Object.assign({}, base, { status: 'closed' }), now), 'withdrawn');
  // 二次募集で埋まった要請は「埋まった」になる
  const plan = Store.planAll(Store.load(), { scope: 'open', clear: true, help: true });
  let st = Store.load();
  st = Store.commit(st, (x) => { plan.add.forEach((a) => { a.id = Store.newId(x); x.assignments.push(a); }); Store.linkHelp(x, plan.add, 'GM'); }).state;
  st = Store.secondRecruit(st, 'GM').state;
  const filled = st.helpRequests.filter((r) => (r.helpers || []).length >= r.count);
  assert.ok(filled.length > 0);
  filled.forEach((r) => assert.equal(Store.helpPhase(r), r.status === 'open' ? 'filled' : 'withdrawn'));
});

// ---------- まだ埋まっていない時間（2026-12-26。画面の「◯%・◯時間ぶん」の元の数字） ----------
// 数え方を実装とは別に書く: 15分ごとに「必要な人数」と「いる人数」を1つずつ数える
function countByHand(E, req, list, d) {
  let need = 0;
  let short = 0;
  for (let t = 0; t < 1440; t += 15) {
    const n = req.reduce((a, r) => a + (r.from <= t && t + 15 <= r.to ? r.count : 0), 0);
    const prev = E.addDays(d, -1);
    const have = list.filter((a) => (a.date === d && a.from <= t && t + 15 <= a.to) || (a.date === prev && a.from <= t + 1440 && t + 1455 <= a.to)).length;
    need += n;
    if (have < n) short += n - have;
  }
  return { need, short };
}
test('まだ埋まっていない時間: 手で数えた数と合い、5店舗の合計が全体と合う。募集で埋めたあとも合う', () => {
  const { Store, E, s } = setup();
  const plan = Store.planAll(s, { scope: 'open', clear: true, help: true });
  let st = Store.commit(s, (x) => { plan.add.forEach((a) => { a.id = Store.newId(x); x.assignments.push(a); }); Store.linkHelp(x, plan.add, 'gm'); }).state;
  const check = (state) => plan.stores.map((x) => {
    const dates = E.periodDates(x.period);
    const mine = state.assignments.filter((a) => a.locationId === x.loc);
    const sum = Store.shortOf(state, x.loc, dates);
    let need = 0; let short = 0;
    dates.forEach((d, i) => {
      const h = countByHand(E, Store.requirementsFor(state, x.loc, d), mine, d);
      assert.deepEqual([sum.days[i].need, sum.days[i].short], [h.need, h.short], x.loc + ' ' + d);
      // 「何時から何時に何人」の時間を足しても、同じ数になる
      assert.equal(sum.days[i].gaps.reduce((a, g) => a + (g.to - g.from) / 15 * g.count, 0), h.short);
      need += h.need; short += h.short;
    });
    assert.deepEqual([sum.need, sum.short], [need, short]);
    // 雛形から手で計算した必要な時間: 平日 43時間 × 5日 + 土日 48時間 × 2日 = 311時間
    assert.equal(sum.need / 4, 43 * 5 + 48 * 2);
    assert.equal(sum.made, true);
    return sum.short;
  });
  assert.ok(check(st).some((n) => n > 0));
  st = Store.secondRecruit(st, 'GM').state;
  check(st);
});
test('まだ埋まっていない時間: 人が余っている時間は、足りない時間を打ち消さない', () => {
  const { Store, E, s } = setup();
  const d = E.periodDates(Store.planPeriod(s, 's11'))[2];
  const ids = s.users.filter((u) => u.role === 'employee').map((u) => u.id);
  const empty = Store.shortOf(s, 's11', [d], []);
  assert.equal(empty.made, false);
  assert.equal(empty.short, empty.need);
  // 昼（9:00〜14:00、必要1人）に5人入れる: 埋まるのは1人ぶんの5時間だけ。余った4人ぶん（20時間）は、ほかの時間を埋めたことにしない
  const five = ids.slice(0, 5).map((id, i) => ({ id: 'x' + i, userId: id, locationId: 's11', date: d, from: 540, to: 840, status: 'draft' }));
  assert.equal(Store.shortOf(s, 's11', [d], five).short, empty.need - 20);
  // ほかの店舗の勤務は数えない
  assert.equal(Store.shortOf(s, 's11', [d], five.map((a) => Object.assign({}, a, { locationId: 's12' }))).short, empty.need);
});
test('月のどの日に開いても、組む期間に見本の希望があり、空きは1割までに収まる（以前は月の後半に「充足率 1.7%」になっていた）', () => {
  ['2026-12-26T06:00:00+09:00', '2026-12-31T23:00:00+09:00', '2027-01-15T12:00:00+09:00', '2027-02-19T12:00:00+09:00', '2027-02-28T23:30:00+09:00'].forEach((iso) => {
    const { Store } = loadStore();
    Store.setNow(Date.parse(iso));
    const s = Store.load();
    const plan = Store.planAll(s, { scope: 'open', clear: true, help: true });
    assert.equal(new Set(plan.stores.map((x) => x.period.id)).size, 1, iso);
    plan.stores.forEach((x) => assert.ok(x.rate >= 0.9, iso + ' ' + x.loc + ' ' + (x.rate * 100).toFixed(1)));
  });
  // GM が店舗を「月ごと」に変えても、受付中の月の終わりまで希望がある
  const { Store } = loadStore();
  Store.setNow(Date.parse('2026-12-26T06:00:00+09:00'));
  const st = Store.commit(Store.load(), (x) => { x.locations[0].wishUnit = 'month'; }).state;
  assert.equal(Store.planPeriod(st, 's11').start, '2027-02-01');
  assert.ok(Object.keys(st.availability).some((k) => k.endsWith('|2027-02-28')));
});
