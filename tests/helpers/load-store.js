// ブラウザ用の js/store.js を Node で読み込むための小さな下地（localStorage はメモリで代用）
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// opts.env: 'production' で本番の環境 / opts.quota: 保存できる文字数の上限（ブラウザの空きが足りない場面を試す）
function loadStore(initial, opts) {
  opts = opts || {};
  const mem = Object.assign({}, initial || {});
  const localStorage = {
    getItem: (k) => (k in mem ? mem[k] : null),
    setItem: (k, v) => {
      const used = Object.keys(mem).reduce((n, x) => n + (x === k ? 0 : mem[x].length), 0);
      if (opts.quota != null && used + String(v).length > opts.quota) throw new Error('QuotaExceededError');
      mem[k] = String(v);
    },
    removeItem: (k) => { delete mem[k]; }
  };
  const window = { localStorage };
  if (opts.env) window.SONARIA_ENV = opts.env;
  const ctx = vm.createContext({ window, Intl, Date, Math, JSON, Object, Array, String, Number });
  window.self = window;
  for (const f of ['engine.js', 'store.js']) {
    const code = fs.readFileSync(path.join(__dirname, '..', '..', 'js', f), 'utf8');
    vm.runInContext(code.replace("typeof self !== 'undefined' ? self : this", 'window'), ctx, { filename: f });
  }
  return { Store: window.SchedStore, E: window.SchedEngine, mem };
}
module.exports = { loadStore };
