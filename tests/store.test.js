// 保存データ（マスター・個人設定・以前のデータの引き継ぎ）のテスト。実行: node --test tests/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadStore } = require('./helpers/load-store');
// 読み込み先（vm）で作られた配列は、そのままだと厳密比較できないので普通のデータにする
const plain = (x) => JSON.parse(JSON.stringify(x));

test('新しいテストデータ: 時間帯マスター・店舗10店（蒲田ブロック候補）・役職 GM/AM・クルー100名を10店に均等', () => {
  const { Store } = loadStore();
  const t0 = Date.now();
  const s = plain(Store.load());
  const ms = Date.now() - t0;
  assert.ok(ms < 8000, 'テストデータの作成が遅すぎる: ' + ms + 'ms');
  assert.deepEqual(s.settings.stamps.map((x) => [x.name.ja, x.from, x.to]), [
    ['朝帯', 300, 540], ['昼帯', 540, 840], ['午後帯', 840, 1080], ['夜帯', 1080, 1320], ['深夜帯（朝帯）', 1320, 1980]
  ]);
  assert.deepEqual(s.settings.allRange, { from: 0, to: 1440 });
  assert.equal(s.locations.length, 10);
  assert.equal(s.locations[0].name.ja, 'サンライズ蒲田店');
  assert.ok(s.locations.every((l) => l.block === '蒲田' && l.blockStatus === 'candidate' && l.active));
  const counts = {};
  s.users.filter((u) => u.role === 'employee').forEach((u) => { counts[u.homeLocationId] = (counts[u.homeLocationId] || 0) + 1; });
  assert.deepEqual(Object.values(counts), new Array(10).fill(10));
  assert.deepEqual(s.settings.roles.map((r) => r.code), ['GM', 'AM']);
  assert.ok(s.users.filter((u) => u.role !== 'employee').every((u) => ['GM', 'AM'].includes(u.title)));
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
  assert.equal(s.version, 4);
  // 既存データはそのまま
  assert.deepEqual(s.assignments, before.assignments);
  assert.deepEqual(s.availability, before.availability);
  assert.deepEqual(s.submissions, before.submissions);
  assert.equal(s.audit.length, 1);
  // 以前の保存データは消さない
  assert.ok(mem['sonaria-scheduler:v3']);
  // マスター
  assert.equal(s.locations.length, 10);
  assert.equal(s.locations[0].name.ja, 'サンライズ蒲田店');
  assert.equal(s.settings.stamps[0].id, 'early');
  assert.equal(s.settings.stamps.find((x) => x.id === 'morning').name.ja, '昼帯');
  assert.equal(s.settings.stamps.find((x) => x.id === 'morning').from, 540); // 時間は変わらない
  assert.ok(s.templates.s10);
  assert.equal(s.users.find((u) => u.id === 'a_s1').title, 'AM');
  assert.equal(s.users.find((u) => u.id === 'a_s1').name, 'AM（サンライズ蒲田店）');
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
  const r = Store.commit(s, (st) => { st.profiles[ids[0]].hiddenStamps = ['early']; st.profiles[ids[0]].ngDays = [2]; });
  assert.ok(r.ok);
  const again = plain(Store.load());
  assert.deepEqual(again.profiles[ids[0]].hiddenStamps, ['early']);
  assert.ok(!(again.profiles[ids[1]].hiddenStamps || []).includes('early'));
});
