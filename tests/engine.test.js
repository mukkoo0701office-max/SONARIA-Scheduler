// 判定エンジンのテスト。実行: node --test tests/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../js/engine.js');

const H = (x) => Math.round(x * 60);
const D = '2027-01-12';

test('不足: 00:00〜05:00 に1名必要で誰もいなければ「00:00〜05:00 / 1名不足」になる', () => {
  const req = [{ from: 0, to: H(5), count: 1 }];
  assert.deepEqual(E.shortages(req, [], D), [{ from: 0, to: H(5), count: 1 }]);
});

test('不足: 隣り合う同じ不足数はまとめ、不足数が変わる所で分ける', () => {
  const req = [{ from: H(10), to: H(14), count: 4 }, { from: H(14), to: H(17), count: 2 }];
  const asg = [{ userId: 'a', date: D, from: H(10), to: H(17) }];
  assert.deepEqual(E.shortages(req, asg, D), [
    { from: H(10), to: H(14), count: 3 },
    { from: H(14), to: H(17), count: 1 }
  ]);
});

test('不足: 15分単位で判定する（10:00〜10:15 だけ欠けている）', () => {
  const req = [{ from: H(10), to: H(12), count: 1 }];
  const asg = [{ userId: 'a', date: D, from: H(10.25), to: H(12) }];
  assert.deepEqual(E.shortages(req, asg, D), [{ from: H(10), to: H(10.25), count: 1 }]);
});

test('日跨ぎ: 前日 22:00〜翌05:00 の勤務は当日 00:00〜05:00 の配置に数える', () => {
  const req = [{ from: 0, to: H(5), count: 1 }];
  const asg = [{ userId: 'a', date: E.addDays(D, -1), from: H(22), to: H(29) }];
  assert.deepEqual(E.shortages(req, asg, D), []);
});

test('過剰: 必要数より多い時間帯を出す', () => {
  const req = [{ from: H(9), to: H(12), count: 1 }];
  const asg = [{ userId: 'a', date: D, from: H(9), to: H(12) }, { userId: 'b', date: D, from: H(9), to: H(10) }];
  assert.deepEqual(E.overages(req, asg, D), [{ from: H(9), to: H(10), count: 1 }]);
});

test('重複禁止: 同じ人の同時刻の勤務は、店舗が違っても検出する', () => {
  const asg = [{ id: '1', userId: 'a', locationId: 's1', date: D, from: H(9), to: H(13) }];
  assert.equal(E.conflictsFor(asg, { id: 'x', userId: 'a', locationId: 's2', date: D, from: H(12), to: H(15) }).length, 1);
  assert.equal(E.conflictsFor(asg, { id: 'x', userId: 'a', locationId: 's2', date: D, from: H(13), to: H(15) }).length, 0);
  assert.equal(E.conflictsFor(asg, { id: 'x', userId: 'b', locationId: 's1', date: D, from: H(9), to: H(13) }).length, 0);
});

test('重複禁止: 日跨ぎの勤務と翌朝の勤務の重なりも検出する', () => {
  const asg = [{ id: '1', userId: 'a', date: D, from: H(22), to: H(29) }];
  assert.equal(E.conflictsFor(asg, { id: 'x', userId: 'a', date: E.addDays(D, 1), from: H(4), to: H(8) }).length, 1);
});

test('希望: 未回答は勤務可能として扱わない', () => {
  assert.equal(E.availabilityFor({}, 'a', D, H(9), H(17)), 'unanswered');
});

test('希望: 勤務可能・優先希望・時間外・勤務不可を区別する', () => {
  const av = {
    ['a|' + D]: { status: 'available', ranges: [{ from: H(9), to: H(17) }] },
    ['b|' + D]: { status: 'preferred', ranges: [] },
    ['c|' + D]: { status: 'unavailable', ranges: [] }
  };
  assert.equal(E.availabilityFor(av, 'a', D, H(10), H(15)), 'available');
  assert.equal(E.availabilityFor(av, 'a', D, H(15), H(19)), 'outside');
  assert.equal(E.availabilityFor(av, 'b', D, H(0), H(24)), 'preferred');
  assert.equal(E.availabilityFor(av, 'c', D, H(10), H(12)), 'unavailable');
});

test('希望: 日跨ぎの希望（前日 22:00〜翌05:00）は当日の早朝勤務を覆う', () => {
  const av = { ['a|' + E.addDays(D, -1)]: { status: 'available', ranges: [{ from: H(22), to: H(29) }] } };
  assert.equal(E.availabilityFor(av, 'a', D, 0, H(5)), 'available');
});

test('希望: 翌日にはみ出す勤務は、翌日の勤務不可と照合する', () => {
  const av = {
    ['a|' + D]: { status: 'available', ranges: [{ from: H(22), to: H(29) }] },
    ['a|' + E.addDays(D, 1)]: { status: 'unavailable', ranges: [] }
  };
  assert.equal(E.availabilityFor(av, 'a', D, H(22), H(29)), 'unavailable');
});

test('候補: 優先希望→勤務可能→時間外→未回答の順。重複・勤務不可は除外', () => {
  const users = ['p', 'a', 'o', 'u', 'x', 'c'].map((id, i) => ({ id, order: i, homeLocationId: 's1' }));
  const av = {
    ['p|' + D]: { status: 'preferred', ranges: [] },
    ['a|' + D]: { status: 'available', ranges: [] },
    ['o|' + D]: { status: 'available', ranges: [{ from: H(18), to: H(22) }] },
    ['x|' + D]: { status: 'unavailable', ranges: [] },
    ['c|' + D]: { status: 'available', ranges: [] }
  };
  const asg = [{ id: '1', userId: 'c', locationId: 's2', date: D, from: H(9), to: H(12) }];
  const r = E.candidates({ users, availability: av, assignments: asg }, 's1', D, H(10), H(14));
  assert.deepEqual(r.ok.map((x) => x.user.id), ['p', 'a', 'o', 'u']);
  assert.deepEqual(r.excluded.map((x) => [x.user.id, x.reason]), [['x', 'unavailable'], ['c', 'conflict']]);
});

test('仮配置案: 希望のある人だけで不足を埋め、重複させない', () => {
  const users = ['a', 'b', 'c'].map((id, i) => ({ id, order: i, homeLocationId: 's1' }));
  const av = {
    ['a|' + D]: { status: 'available', ranges: [{ from: H(9), to: H(17) }] },
    ['b|' + D]: { status: 'preferred', ranges: [{ from: H(9), to: H(17) }] }
    // c は未回答 → 使わない
  };
  const req = [{ from: H(9), to: H(17), count: 2 }];
  const added = E.autoFill({ users, availability: av, assignments: [] }, 's1', D, req);
  assert.equal(added.length, 2);
  assert.deepEqual(added.map((a) => a.userId).sort(), ['a', 'b']);
  assert.deepEqual(E.shortages(req, added, D), []);
});

test('仮配置案: 埋められない時間は不足のまま残す', () => {
  const users = [{ id: 'a', order: 0, homeLocationId: 's1' }];
  const av = { ['a|' + D]: { status: 'available', ranges: [{ from: H(9), to: H(13) }] } };
  const req = [{ from: H(9), to: H(17), count: 1 }];
  const added = E.autoFill({ users, availability: av, assignments: [] }, 's1', D, req);
  assert.deepEqual(E.shortages(req, added, D), [{ from: H(13), to: H(17), count: 1 }]);
});

test('仮配置案: 同じ人を1日8時間を超えて入れない（24時間店でも細切れに積み上げない）', () => {
  const users = [{ id: 'flex', order: 0, homeLocationId: 's1' }, { id: 'b', order: 1, homeLocationId: 's1' }];
  const av = { ['flex|' + D]: { status: 'preferred', ranges: [] }, ['b|' + D]: { status: 'available', ranges: [] } };
  const req = [{ from: 0, to: H(24), count: 1 }];
  const added = E.autoFill({ users, availability: av, assignments: [] }, 's1', D, req);
  for (const id of ['flex', 'b']) assert.ok(E.minutesFor(added, id, [D]) <= H(8), id);
  assert.equal(E.shortages(req, added, D).reduce((s, g) => s + g.to - g.from, 0), H(8));
});
