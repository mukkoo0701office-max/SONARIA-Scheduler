// 文言（js/i18n.js）のテスト: 日本語と英語でキーがそろっていること、体験版の表記
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadI18n() {
  const window = {};
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'i18n.js'), 'utf8'), vm.createContext({ window }));
  return window.I18N;
}

test('すべての言語で、日本語と同じキーがそろっている', () => {
  const I = loadI18n();
  const base = Object.keys(I.dict.ja).sort();
  I.languages.forEach((l) => {
    const keys = Object.keys(I.dict[l.code]).sort();
    assert.deepEqual(keys.filter((k) => !base.includes(k)), [], l.code + ' にだけあるキー');
    assert.deepEqual(base.filter((k) => !keys.includes(k)), [], l.code + ' に足りないキー');
  });
});

test('体験版の名前と入口の文言', () => {
  const I = loadI18n();
  assert.equal(I.dict.ja.appName, 'STRAURA シフト管理（体験版）');
  assert.equal(I.dict.en.appName, 'STRAURA Shift Manager (Demo)');
  ['trialGM', 'trialStaff', 'trialNoteGM', 'trialNoteStaff', 'trialNoteData', 'trialOther'].forEach((k) => {
    I.languages.forEach((l) => assert.ok(I.dict[l.code][k], l.code + ' ' + k));
  });
  // 体験する人に見せる言葉に、開発者向けの言い方を残さない
  ['resetAll', 'clockPlusH', 'testCommands', 'tabTestData', 'demoBadge'].forEach((k) => assert.ok(!/テスト/.test(I.dict.ja[k]), k));
  assert.ok(!/\d/.test(I.dict.ja.botNote(195)), '人数を出さない');
});

test('お知らせの文言: 埋まった募集と期限切れを別の言葉で出す・未読の件数と「ほかN件」', () => {
  const I = loadI18n();
  I.languages.forEach((l) => {
    const d = I.dict[l.code];
    assert.notEqual(d.helpEndFilled, d.helpEndExpired('x'), l.code);
    assert.ok(d.helpEndExpired('12月18日 24:00').includes('12月18日 24:00'));
    assert.ok(d.noticeMore(97).includes('97'));
    assert.ok(d.noticeUnreadN(100).includes('100'));
  });
  assert.ok(!/期限/.test(I.dict.ja.helpEndFilled), '人数がそろったときに「期限」と言わない');
  assert.equal(I.dict.ja.helpDeadlinePassed, undefined);
});

test('期間の区切りは言語ごと（日本語「〜」・英語「–」）', () => {
  const I = loadI18n();
  assert.equal(I.dict.ja.rangeSep, '〜');
  assert.equal(I.dict.en.rangeSep, '–');
});
