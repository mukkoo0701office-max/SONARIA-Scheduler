// 保存データ（マスター・個人設定・以前のデータの引き継ぎ）のテスト。実行: node --test tests/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadStore } = require('./helpers/load-store');
// 読み込み先（vm）で作られた配列は、そのままだと厳密比較できないので普通のデータにする
const plain = (x) => JSON.parse(JSON.stringify(x));

test('新しいテストデータ: 時間帯マスター・架空の会社「デモ食堂」の10店舗・GM/AM テスター・クルー（店舗ごとの人数は CREW_COUNTS）', () => {
  const { Store } = loadStore();
  const t0 = Date.now();
  const s = plain(Store.load());
  const ms = Date.now() - t0;
  assert.ok(ms < 8000, 'テストデータの作成が遅すぎる: ' + ms + 'ms');
  assert.deepEqual(s.settings.stamps.map((x) => [x.name.ja, x.from, x.to]), [
    ['朝帯', 300, 540], ['昼帯', 540, 840], ['午後帯', 840, 1080], ['夜帯', 1080, 1320], ['深夜帯（朝帯）', 1320, 1980]
  ]);
  assert.deepEqual(s.settings.allRange, { from: 0, to: 1440 });
  assert.deepEqual(s.locations.map((l) => l.name.ja), [
    'デモ食堂 北口店', 'デモ食堂 南口店', 'デモ食堂 中央店', 'デモ食堂 本町店', 'デモ食堂 駅前通り店',
    'デモ食堂 川沿い店', 'デモ食堂 港町店', 'デモ食堂 緑町店', 'デモ食堂 桜通り店', 'デモ食堂 東町店'
  ]);
  assert.ok(s.locations.every((l) => l.block === 'エリアA' && l.blockStatus === 'candidate' && l.active));
  const crews = s.users.filter((u) => u.role === 'employee');
  const admins = s.users.filter((u) => u.role !== 'employee');
  const want = Store.CREW_COUNTS;
  const total = Object.values(want).reduce((a, b) => a + b, 0);
  assert.equal(crews.length, total);
  assert.equal(s.users.length, total + 2);
  assert.deepEqual(admins.map((u) => u.title).sort(), ['AM', 'GM']);
  const counts = {};
  crews.forEach((u) => { counts[u.homeLocationId] = (counts[u.homeLocationId] || 0) + 1; });
  s.locations.forEach((l) => assert.equal(counts[l.id], want[l.id], l.name.ja));
  assert.ok(s.users.every((u) => u.isTester && /@example\.test$/.test(u.email) && u.testerId));
  assert.equal(new Set(crews.map((u) => u.name)).size, total); // 架空氏名は重複しない
  // 希望パターン13種がすべて入っている
  assert.equal(new Set(crews.map((u) => u.pattern)).size, 13);
  assert.ok(Object.values(s.personalStamps).every((p) => p.length === 3));
});

test('新しいテストデータ: 勤務不可曜日の日には希望も確定シフトも入っていない', () => {
  const { Store, E } = loadStore();
  const s = Store.load();
  const ng = Store.ngFnFor(s);
  Object.keys(s.availability).forEach((k) => { const [uid, d] = k.split('|'); assert.ok(!ng(uid, d), k); });
  s.assignments.forEach((a) => assert.ok(E.availabilityFor(s.availability, a.userId, a.date, a.from, a.to, ng) !== 'unavailable', a.id));
});

test('以前のデータ（version 3）を引き継ぐ: 希望・確定シフト・提出を消さずに、マスターと個人設定を足す', () => {
  const v3 = {
    version: 3, rev: 7, today: '2026-12-08', currentMonth: '2026-12',
    locations: [1, 2, 3].map((i) => ({ id: 's' + i, name: { ja: i + '号店', en: 'Store ' + i }, tz: 'Asia/Tokyo', window: { from: 540, to: 1980 }, wishUnit: 'month', leadDays: 10 })),
    users: [
      { id: 'a_corp', order: 0, name: 'GM', role: 'corp', locationIds: ['s1', 's2', 's3'] },
      { id: 'a_s1', order: 0, name: '1号店 店長', role: 'store', locationIds: ['s1'] },
      { id: 't001', order: 1, name: 'テスター1', role: 'employee', homeLocationId: 's1', supportLocationIds: [] },
      { id: 't002', order: 2, name: 'テスター2', role: 'employee', homeLocationId: 's2', supportLocationIds: [] }
    ],
    availability: { 't001|2026-12-10': { status: 'available', ranges: [{ from: 540, to: 840 }] }, 't002|2026-12-11': { status: 'unavailable', ranges: [] } },
    submissions: { 't001|month:2026-12-01': { submittedAt: '2026-11-20' } },
    profiles: { t001: { weekHours: 20, helpPref: 'ok' }, t002: { weekHours: 10 } },
    templates: { hq: { name: { ja: '本部' }, days: { 0: { bands: { morning: 2 }, extra: [] } } }, s1: { days: {} }, s2: { days: {} }, s3: { days: {} } },
    overrides: [], personalStamps: { t001: [{ name: '授業後', from: 1020, to: 1320 }, null], t002: [null, null] },
    assignments: [{ id: 'as1', userId: 't001', locationId: 's1', date: '2026-12-10', from: 540, to: 840, status: 'published', breaks: [] }],
    requests: [], messages: [], helpRequests: [], fixedPatterns: [], audit: [{ type: 'hAssign', at: '2026-12-01T00:00:00Z' }], nextId: 5,
    settings: { step: 30, stampsVersion: 1, allColor: 'teal', personalColor: 'pink', stamps: [
      { id: 'morning', name: { ja: '朝帯' }, short: { ja: '朝' }, from: 540, to: 840, color: 'amber', enabled: true },
      { id: 'daytime', name: { ja: '昼帯' }, short: { ja: '昼' }, from: 840, to: 1080, color: 'green', enabled: true },
      { id: 'evening', name: { ja: '夜帯' }, short: { ja: '夜' }, from: 1080, to: 1320, color: 'blue', enabled: true },
      { id: 'overnight', name: { ja: '深夜帯' }, short: { ja: '深' }, from: 1320, to: 1980, color: 'purple', enabled: true }
    ] }
  };
  const before = JSON.parse(JSON.stringify(v3));
  const { Store, mem } = loadStore({ 'sonaria-scheduler:v3': JSON.stringify(v3) });
  const s = plain(Store.load());
  assert.equal(s.version, 6);
  // 既存データはそのまま
  assert.deepEqual(s.assignments, before.assignments);
  assert.deepEqual(s.availability, before.availability);
  assert.deepEqual(s.submissions, before.submissions);
  assert.equal(s.audit.length, 1);
  // 以前の保存データは消さない
  assert.ok(mem['sonaria-scheduler:v3']);
  // マスター
  // v3 → v4 → v5 → v6: 改訂版の10店舗が有効、改訂版に無い店舗は無効（削除しない）
  assert.equal(s.locations.filter((l) => l.active).length, 10);
  assert.equal(s.locations.find((l) => l.id === 's1').name.ja, 'デモ食堂 本町店');
  assert.ok(s.locations.find((l) => l.id === 's4' && !l.active && l.removedFromBlock));
  assert.equal(s.settings.stamps[0].id, 'early');
  assert.equal(s.settings.stamps.find((x) => x.id === 'morning').name.ja, '昼帯');
  assert.equal(s.settings.stamps.find((x) => x.id === 'morning').from, 540); // 時間は変わらない
  assert.ok(s.templates.s10 && s.templates.s14);
  assert.equal(s.users.find((u) => u.id === 'a_s1').title, 'AM');
  assert.equal(s.users.find((u) => u.id === 'a_s1').name, 'AM（デモ食堂 本町店）');
  assert.ok(s.users.every((u) => u.isTester)); // 試作で作ったアカウントはテスト用の印が付く
  // 個人設定を足す（既存の値は残す）
  assert.equal(s.profiles.t001.weekHours, 20);
  assert.deepEqual(s.profiles.t001.ngDays, []);
  assert.deepEqual(s.profiles.t001.hiddenStamps, []);
  assert.equal(s.personalStamps.t001.length, 3);
  assert.equal(s.personalStamps.t001[0].name, '授業後');
});

test('個人設定はユーザーごとに分かれている（ほかのクルーに影響しない）', () => {
  const { Store } = loadStore();
  const s = Store.load();
  const ids = s.users.filter((u) => u.role === 'employee').map((u) => u.id);
  const before = plain(s.profiles[ids[1]]);
  const r = Store.commit(s, (st) => { st.profiles[ids[0]].hiddenStamps = ['early']; st.profiles[ids[0]].ngDays = [2]; });
  assert.ok(r.ok);
  const again = plain(Store.load());
  assert.deepEqual(again.profiles[ids[0]].hiddenStamps, ['early']);
  assert.deepEqual(again.profiles[ids[0]].ngDays, [2]);
  assert.deepEqual(again.profiles[ids[1]], before);
});

test('v4 → v5 → v6: 改訂版に無い店舗は無効にし、そこのクルー・勤務は残す。期限の時刻・送信履歴を足す', () => {
  const { Store } = loadStore();
  const v5 = plain(Store.load());
  // v4 の形を作る（改訂前の s4 店舗にクルーと勤務がある）
  const v4 = {
    version: 4, rev: 3, today: v5.today, currentMonth: v5.currentMonth,
    locations: ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10'].map((id) => ({ id, name: { ja: id, en: id }, block: 'エリアA', blockStatus: 'candidate', active: true, wishUnit: 'month', leadDays: 10 })),
    users: [{ id: 'a_corp', role: 'corp', title: 'GM', name: 'GM', locationIds: [] }, { id: 't001', role: 'employee', name: 'テスター1', homeLocationId: 's4', supportLocationIds: [] }],
    availability: {}, submissions: {}, profiles: { t001: { ngDays: [] } }, templates: { hq: v5.templates.hq }, overrides: [], personalStamps: {},
    assignments: [{ id: 'as1', userId: 't001', locationId: 's4', date: v5.today, from: 540, to: 840, status: 'published' }],
    requests: [], messages: [], helpRequests: [], fixedPatterns: [], audit: [], nextId: 2, settings: v5.settings
  };
  delete v4.settings.cooldowns;
  const { Store: S2 } = loadStore({ 'sonaria-scheduler:v4': JSON.stringify(v4) });
  const s = plain(S2.load());
  assert.equal(s.version, 6);
  assert.equal(s.locations.find((l) => l.id === 's4').active, false);
  assert.equal(s.users.find((u) => u.id === 't001').homeLocationId, 's4');
  assert.equal(s.assignments.length, 1);
  assert.equal(s.locations.filter((l) => l.active).length, 10);
  assert.ok(s.locations.find((l) => l.id === 's13').name.ja.includes('緑町店'));
  assert.equal(s.locations.find((l) => l.id === 's1').deadlineMin, 1440);
  assert.deepEqual(s.settings.cooldowns, { remind: 24, help: 3, publish: null, broadcast: 1 });
  assert.equal(s.users.find((u) => u.id === 'a_corp').locationIds.length, s.locations.length);
});

test('v5 → v6: 古い店名のデータが残った端末でも、デモ食堂の店名に作り直す（希望・シフト・提出・履歴はそのまま）', () => {
  const { Store } = loadStore();
  const v6 = plain(Store.load());
  // v5 の形を作る（店名は以前の会社の名前。実在の名前の代わりに「旧社」を使う）
  const v5 = JSON.parse(JSON.stringify(v6));
  v5.version = 5;
  v5.locations.forEach((l, i) => { l.name = { ja: '旧社 ' + (i + 1) + '番目の店', en: 'Old ' + (i + 1) }; l.block = '旧ブロック'; });
  v5.templates.hq.name = { ja: '本部の雛形（旧社型）', en: 'Company template' };
  const am = v5.users.find((u) => u.title === 'AM');
  am.name = 'AM（' + (1) + '番目の店）';
  v5.messages.unshift({ id: 'm_old', type: 'help', to: [], text: '【ヘルプ募集】1番目の店 1/9 18:00〜22:00（1名）', at: '2026-12-01T00:00:00Z', readBy: {} });
  v5.audit.unshift({ type: 'hStores', detail: '旧社 3番目の店', at: '2026-12-01T00:00:00Z' });
  const before = JSON.parse(JSON.stringify(v5));
  const { Store: S2, mem } = loadStore({ 'sonaria-scheduler:v5': JSON.stringify(v5) });
  const s = plain(S2.load());
  assert.equal(s.version, 6);
  assert.deepEqual(s.locations.map((l) => l.name.ja), v6.locations.map((l) => l.name.ja));
  assert.ok(s.locations.every((l) => l.block === 'エリアA'));
  assert.equal(s.locations[0].name.en, 'Demo Diner North Exit');
  assert.equal(s.templates.hq.name.ja, '本部の雛形（24時間営業）');
  // 画面に出る文の古い店名も置き換わる
  assert.equal(s.users.find((u) => u.title === 'AM').name, 'AM（北口店）');
  assert.equal(s.messages[0].text, '【ヘルプ募集】北口店 1/9 18:00〜22:00（1名）');
  assert.equal(s.audit[0].detail, 'デモ食堂 中央店');
  assert.ok(!JSON.stringify(s).includes('旧社'));
  // 希望・シフト・提出はそのまま。以前の保存データは消さない
  assert.deepEqual(s.assignments, before.assignments);
  assert.deepEqual(s.availability, before.availability);
  assert.deepEqual(s.submissions, before.submissions);
  assert.ok(mem['sonaria-scheduler:v5']);
  assert.ok(mem['sonaria-scheduler:v6']);
});
