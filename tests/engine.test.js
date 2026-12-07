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

test('仮配置案: 同じ人を1日9時間（労働8時間＋休憩1時間）を超えて入れない', () => {
  const users = [{ id: 'flex', order: 0, homeLocationId: 's1' }, { id: 'b', order: 1, homeLocationId: 's1' }];
  const av = { ['flex|' + D]: { status: 'available', ranges: [], }, ['b|' + D]: { status: 'available', ranges: [] } };
  const req = [{ from: 0, to: H(24), count: 1 }];
  const added = E.autoFill({ users, availability: av, assignments: [] }, 's1', D, req);
  for (const id of ['flex', 'b']) assert.ok(E.minutesFor(added, id, [D]) <= H(9), id);
  assert.equal(E.shortages(req, added, D).reduce((s, g) => s + g.to - g.from, 0), H(6));
  // 9時間の勤務には60分の休憩がまん中に入る
  assert.ok(added.every((a) => E.breakCheck(a).ok));
});

test('仮配置案: 深夜帯（22:00〜翌09:00）の希望がある人は、0:00 をまたいで配置する', () => {
  const users = [{ id: 'n', order: 0, homeLocationId: 's1' }];
  const av = { ['n|' + D]: { status: 'available', ranges: [{ from: H(22), to: H(33) }] } };
  const req = [{ from: H(22), to: H(24), count: 1 }];
  const added = E.autoFill({ users, availability: av, assignments: [] }, 's1', D, req);
  assert.equal(added.length, 1);
  assert.deepEqual([added[0].from, added[0].to], [H(22), H(31)]);
});

test('スタンプ: 押すと足し、同じスタンプをもう一度押すと消える', () => {
  const morning = [{ from: H(9), to: H(14) }];
  const day = [{ from: H(14), to: H(18) }];
  let r = E.applyStamp([], morning, false);
  r = E.applyStamp(r, day, false);
  assert.deepEqual(r, [{ from: H(9), to: H(18) }]); // 朝帯＋昼帯はつながる
  r = E.applyStamp(r, morning, false);
  assert.deepEqual(r, [{ from: H(14), to: H(18) }]); // 朝帯だけ取り消す
});

test('スタンプ: 希望度・高で押すと、その時間だけ希望度を上書きする', () => {
  let r = E.applyStamp([], [{ from: H(9), to: H(18) }], false);
  r = E.applyStamp(r, [{ from: H(14), to: H(18) }], true);
  assert.deepEqual(r, [{ from: H(9), to: H(14) }, { from: H(14), to: H(18), pref: true }]);
  const av = { ['a|' + D]: { status: 'available', ranges: r } };
  assert.equal(E.availabilityFor(av, 'a', D, H(15), H(17)), 'preferred');
  assert.equal(E.availabilityFor(av, 'a', D, H(10), H(17)), 'available');
});

test('必要人数: 深夜帯は開始日の22:00〜24:00と、翌日の0:00〜9:00に分けて数える（翌朝は前日の曜日の人数）', () => {
  const bands = [{ id: 'morning', from: H(9), to: H(14) }, { id: 'overnight', from: H(22), to: H(33) }];
  const tpl = { days: {} };
  for (let w = 0; w < 7; w++) tpl.days[w] = { bands: { morning: 2, overnight: 1 }, extra: [] };
  const mon = '2027-01-11'; // 月曜
  tpl.days[0].bands.overnight = 3; // 日曜の深夜帯だけ3人
  const req = E.buildRequirements(tpl, bands, mon);
  assert.deepEqual(req, [
    { from: H(9), to: H(14), count: 2 },
    { from: H(22), to: H(24), count: 1 },
    { from: 0, to: H(9), count: 3 }
  ]);
});

test('帯の不足: 深夜帯は翌日の0:00〜9:00まで見て、いちばん足りない人数を返す', () => {
  const band = { id: 'overnight', from: H(22), to: H(33) };
  const req = [{ from: H(22), to: H(24), count: 1 }];
  const reqNext = [{ from: 0, to: H(9), count: 2 }];
  const asg = [{ userId: 'a', date: D, from: H(22), to: H(31) }];
  const cov = E.coverage(req, asg, D);
  const covNext = E.coverage(reqNext, asg, E.addDays(D, 1));
  assert.deepEqual(E.bandShortage(cov, covNext, band), { short: 2, need: 2 }); // 7:00〜9:00 は0人
});

test('休憩: 6時間ちょうどは不要、6時間超は45分、8時間45分超は60分', () => {
  assert.equal(E.requiredBreak(H(6)), 0);
  assert.equal(E.requiredBreak(H(6) + 15), 45);
  assert.equal(E.requiredBreak(H(8.75)), 45); // 労働8時間ちょうど
  assert.equal(E.requiredBreak(H(9)), 60);
});

test('休憩: 予定休憩の不足・未設定・勤務時間外を警告する', () => {
  const base = { date: D, from: H(9), to: H(18) };
  assert.equal(E.breakCheck({ ...base, breaks: [{ from: H(13), to: H(14) }] }).reason, 'ok');
  assert.equal(E.breakCheck({ ...base, breaks: [{ from: H(13), to: H(13.75) }] }).reason, 'short');
  assert.equal(E.breakCheck({ ...base }).reason, 'missing');
  assert.equal(E.breakCheck({ ...base, breaks: [{ from: H(18), to: H(19) }] }).reason, 'outside');
  assert.equal(E.breakCheck({ date: D, from: H(9), to: H(14) }).reason, 'none');
  assert.equal(E.breakCheck({ ...base, breaks: [{ from: H(13), to: H(14) }] }).labor, H(8));
});

test('仮配置案: 同じ人に続けて入れるときは、細切れにせず1つの勤務として延ばす', () => {
  const users = [{ id: 'a', order: 0, homeLocationId: 's1' }];
  const av = { ['a|' + D]: { status: 'available', ranges: [{ from: H(9), to: H(17) }] } };
  // 9〜11 と 11〜14 で必要数が違う → 以前は 9〜11・11〜14 の2件に分かれていた
  const req = [{ from: H(9), to: H(11), count: 1 }, { from: H(11), to: H(14), count: 1 }];
  const added = E.autoFill({ users, availability: av, assignments: [] }, 's1', D, req);
  assert.equal(added.length, 1);
  assert.deepEqual([added[0].from, added[0].to], [H(9), H(14)]);
});

test('仮配置案: 前日の夜勤明け（翌3:00まで）の人を、続けて朝に入れない', () => {
  const users = [{ id: 'a', order: 0, homeLocationId: 's1' }];
  const av = { ['a|' + D]: { status: 'available', ranges: [] } };
  const prev = [{ id: 'x', userId: 'a', locationId: 's1', date: E.addDays(D, -1), from: H(18), to: H(27), status: 'published' }];
  const req = [{ from: H(3), to: H(9), count: 1 }];
  const added = E.autoFill({ users, availability: av, assignments: prev }, 's1', D, req);
  assert.equal(added.length, 0);
});

test('ワンオペ: 特定日の時間帯だけ必要人数を1人に上書きする（雛形より優先）', () => {
  const req = [{ from: 0, to: H(9), count: 2 }, { from: H(9), to: H(14), count: 3 }];
  const ov = [{ date: D, from: H(2), to: H(5), count: 1 }];
  const out = E.applyOverrides(req, ov, D);
  const cov = E.coverage(out, [], D);
  assert.equal(cov[H(1) / 15].need, 2);
  assert.equal(cov[H(3) / 15].need, 1);
  assert.equal(cov[H(10) / 15].need, 3);
});

test('ワンオペ: 23:00〜翌05:00 の例外は、翌日の 0:00〜05:00 にも効く', () => {
  const req = [{ from: 0, to: H(9), count: 2 }];
  const ov = [{ date: E.addDays(D, -1), from: H(23), to: H(29), count: 1 }];
  const cov = E.coverage(E.applyOverrides(req, ov, D), [], D);
  assert.equal(cov[H(4) / 15].need, 1);
  assert.equal(cov[H(6) / 15].need, 2);
});

test('募集期間: 週は月曜〜日曜、2週は基準日から14日ごと、月は1日〜末日', () => {
  assert.deepEqual(E.periodOf('week', '2026-12-10'), { id: 'week:2026-12-07', unit: 'week', start: '2026-12-07', end: '2026-12-13' });
  const two = E.periodOf('2week', '2026-12-10');
  assert.equal((Date.parse(two.start) - Date.parse('2026-01-05')) / 86400000 % 14, 0);
  assert.equal(E.periodDates(two).length, 14);
  assert.deepEqual(E.periodOf('month', '2027-02-10'), { id: 'month:2027-02-01', unit: 'month', start: '2027-02-01', end: '2027-02-28' });
  assert.equal(E.shiftPeriod(E.periodOf('month', '2026-12-10'), 1).start, '2027-01-01');
  assert.equal(E.shiftPeriod(E.periodOf('week', '2026-12-10'), -1).start, '2026-11-30');
});

test('募集期間: 受付中は締切（開始の n 日前）を過ぎていない、いちばん近い期間', () => {
  // 今日 12/10（木）、週単位、締切は開始の3日前 → 12/14 の週は締切 12/11 なので受付中
  assert.equal(E.openPeriod('week', 3, '2026-12-10').start, '2026-12-14');
  // 12/12 なら 12/14 の週は締切を過ぎている → 12/21 の週
  assert.equal(E.openPeriod('week', 3, '2026-12-12').start, '2026-12-21');
  assert.equal(E.openPeriod('month', 10, '2026-12-07').start, '2027-01-01');
});

test('固定シフト: 決まった曜日に入れる。勤務不可の日と重なる日は入れずに理由を返す', () => {
  const mon = '2027-01-11';
  const dates = [0, 1, 2, 3, 4, 5, 6].map((i) => E.addDays(mon, i));
  const patterns = [{ userId: 'a', locationId: 's1', days: [1, 3, 5], from: H(9), to: H(14) }];
  const av = { ['a|' + E.addDays(mon, 2)]: { status: 'unavailable', ranges: [] } }; // 水曜は勤務不可
  const asg = [{ id: 'x', userId: 'a', locationId: 's2', date: E.addDays(mon, 4), from: H(12), to: H(18) }]; // 金曜は他店と重なる
  const r = E.expandFixed(patterns, dates, av, asg);
  assert.deepEqual(r.add.map((a) => a.date), [mon]);
  assert.ok(r.add[0].fixed);
  assert.deepEqual(r.skipped.map((x) => [x.date, x.reason]), [[E.addDays(mon, 2), 'unavailable'], [E.addDays(mon, 4), 'conflict']]);
  // もう一度展開しても二重に入らない
  assert.equal(E.expandFixed(patterns, dates, av, asg.concat(r.add)).add.length, 0);
});

test('仮配置案: 本人の週の希望時間を上限にする（入れすぎない）', () => {
  const users = [{ id: 'a', order: 0, homeLocationId: 's1' }, { id: 'b', order: 1, homeLocationId: 's1' }];
  const av = {};
  const dates = [0, 1, 2].map((i) => E.addDays(D, i));
  dates.forEach((d) => { av['a|' + d] = { status: 'available', ranges: [] }; av['b|' + d] = { status: 'available', ranges: [] }; });
  const req = [{ from: H(9), to: H(17), count: 1 }];
  let all = [];
  dates.forEach((d) => { all = all.concat(E.autoFill({ users, availability: av, assignments: all }, 's1', d, req, { capFor: (u) => (u.id === 'a' ? H(8) : null) })); });
  assert.ok(E.minutesFor(all, 'a', E.weekDates(D)) <= H(8) + H(8)); // 上限に達したら次の日は入れない
  assert.ok(all.filter((x) => x.userId === 'a').length <= 1);
});

test('勤務不可曜日: 毎週の設定と、個別日付の例外（例外が優先）', () => {
  const prof = { ngDays: [2, 4, 0], dayExceptions: { '2026-12-15': 'ok', '2026-12-16': 'ng' } };
  assert.equal(E.isNgDay(prof, '2026-12-08'), true); // 火
  assert.equal(E.isNgDay(prof, '2026-12-15'), false); // 火だが例外で勤務可能
  assert.equal(E.isNgDay(prof, '2026-12-14'), false); // 月
  assert.equal(E.isNgDay(prof, '2026-12-16'), true); // 水だが例外で勤務不可
  // 月をまたいでも曜日で効く
  assert.equal(E.isNgDay(prof, '2027-01-05'), true); // 火
  assert.equal(E.isNgDay(prof, '2027-01-03'), true); // 日
  assert.equal(E.isNgDay(null, '2027-01-03'), false);
});

test('勤務不可曜日: 希望が入っていても勤務不可として判定し、仮配置案・固定シフトに入れない（希望のデータは残る）', () => {
  const tue = '2026-12-08';
  const av = { ['a|' + tue]: { status: 'available', ranges: [] } };
  const ng = (uid, d) => E.isNgDay({ ngDays: [2] }, d);
  assert.equal(E.availabilityFor(av, 'a', tue, H(9), H(14)), 'available');
  assert.equal(E.availabilityFor(av, 'a', tue, H(9), H(14), ng), 'unavailable');
  assert.equal(av['a|' + tue].status, 'available');
  const users = [{ id: 'a', order: 0, homeLocationId: 's1' }];
  const added = E.autoFill({ users, availability: av, assignments: [], ngFn: ng }, 's1', tue, [{ from: H(9), to: H(14), count: 1 }]);
  assert.equal(added.length, 0);
  const fx = E.expandFixed([{ userId: 'a', locationId: 's1', days: [2], from: H(9), to: H(14) }], [tue], av, [], ng);
  assert.deepEqual(fx.skipped.map((x) => x.reason), ['unavailable']);
});

test('深夜帯（朝帯）22:00〜翌9:00: 翌日が勤務不可曜日なら、日跨ぎの勤務も勤務不可になる', () => {
  const mon = '2026-12-07';
  const av = { ['a|' + mon]: { status: 'available', ranges: [{ from: H(22), to: H(33) }] } };
  assert.equal(E.availabilityFor(av, 'a', mon, H(22), H(33)), 'available');
  // 翌日の 0:00〜9:00 にもかかるので、火曜が勤務不可なら勤務不可
  assert.equal(E.availabilityFor(av, 'a', mon, H(22), H(33), (u, d) => E.isNgDay({ ngDays: [2] }, d)), 'unavailable');
  // 翌朝 5:00〜9:00 は前日の希望で覆われる
  assert.equal(E.availabilityFor(av, 'a', E.addDays(mon, 1), H(5), H(9)), 'available');
});

test('日時: 24:00 はその日の終わり。内部は翌日 0:00（日本時間）、表示は「当日 24:00」', () => {
  const iso = E.jstAt('2026-12-15', 1440);
  assert.equal(iso, '2026-12-16T00:00:00+09:00');
  assert.deepEqual(E.deadlineParts(iso), { date: '2026-12-15', minutes: 1440, text: '24:00' });
  assert.deepEqual(E.deadlineParts(E.jstAt('2026-12-22', 15 * 60 + 30)), { date: '2026-12-22', minutes: 930, text: '15:30' });
  // 23:59 はまだ提出できる、0:00 ちょうどで締切
  assert.equal(E.isPast(iso, Date.parse('2026-12-15T23:59:59+09:00')), false);
  assert.equal(E.isPast(iso, Date.parse('2026-12-16T00:00:00+09:00')), true);
  // UTC 表記でも同じ時刻として判定する（タイムゾーンの誤差が出ない）
  assert.equal(E.isPast(iso, Date.parse('2026-12-15T15:00:00Z')), true);
  assert.deepEqual(E.jstParts(Date.parse('2026-12-15T15:30:00Z')), { date: '2026-12-16', minutes: 30 });
});

test('期限: 期間の締切は「開始の n 日前の 24:00」。受付中の期間は締切の時刻で切り替わる', () => {
  const p = E.periodOf('week', '2026-12-14');
  assert.equal(E.periodDeadlineAt(p, 3, 1440), '2026-12-12T00:00:00+09:00'); // 12/11 24:00
  const dl = (q) => E.periodDeadlineAt(q, 3, 1440);
  assert.equal(E.openPeriodAt('week', Date.parse('2026-12-11T23:59:00+09:00'), dl).start, '2026-12-14');
  assert.equal(E.openPeriodAt('week', Date.parse('2026-12-12T00:00:00+09:00'), dl).start, '2026-12-21');
  // 期間ごとに締切を延長した場合
  const ext = (q) => (q.start === '2026-12-14' ? '2026-12-13T18:00:00+09:00' : dl(q));
  assert.equal(E.openPeriodAt('week', Date.parse('2026-12-12T10:00:00+09:00'), ext).start, '2026-12-14');
});

test('クールタイム: 同じ催促は24時間送れない。対象者ごとに判定し、別の案件・別の種類は止めない', () => {
  const H24 = 24 * 3600000;
  const t0 = Date.parse('2026-12-10T18:00:00+09:00');
  const log = [{ type: 'remind', loc: 's1', caseKey: 'month:2027-01-01', uid: 'a', at: t0 }];
  const base = { type: 'remind', loc: 's1', caseKey: 'month:2027-01-01' };
  let r = E.splitByCooldown(log, base, ['a', 'b'], H24, t0 + 3600000);
  assert.deepEqual(r.send, ['b']);
  assert.deepEqual(r.blocked, [{ uid: 'a', nextAt: t0 + H24 }]);
  r = E.splitByCooldown(log, base, ['a'], H24, t0 + H24);
  assert.deepEqual(r.send, ['a']); // 24時間たてば送れる
  assert.deepEqual(E.splitByCooldown(log, { type: 'remind', loc: 's1', caseKey: 'month:2027-02-01' }, ['a'], H24, t0 + 1).send, ['a']); // 別の期間
  assert.deepEqual(E.splitByCooldown(log, { type: 'broadcast', loc: 's1', caseKey: 'month:2027-01-01' }, ['a'], H24, t0 + 1).send, ['a']); // 別の種類
});

test('確定通知: 同じ確定版には1回だけ。内容が変わったら新しい版として送れる', () => {
  const asg = [{ id: '1', userId: 'a', date: D, from: H(9), to: H(14) }];
  const v1 = E.publishVersion(asg);
  const log = [{ type: 'publish', loc: 's1', caseKey: 'p1', uid: 'a', at: 1, version: v1 }];
  assert.deepEqual(E.splitByCooldown(log, { type: 'publish', loc: 's1', caseKey: 'p1', version: v1 }, ['a'], Infinity, 10).send, []);
  const v2 = E.publishVersion([{ id: '1', userId: 'a', date: D, from: H(9), to: H(15) }]);
  assert.notEqual(v1, v2);
  assert.deepEqual(E.splitByCooldown(log, { type: 'publish', loc: 's1', caseKey: 'p1', version: v2 }, ['a'], Infinity, 10).send, ['a']);
  assert.equal(E.publishVersion(asg.slice().reverse()), v1); // 並び順では変わらない
});
