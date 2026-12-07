// ブラウザ用の js/store.js を Node で読み込むための小さな下地（localStorage はメモリで代用）
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadStore(initial) {
  const mem = Object.assign({}, initial || {});
  const localStorage = {
    getItem: (k) => (k in mem ? mem[k] : null),
    setItem: (k, v) => { mem[k] = String(v); },
    removeItem: (k) => { delete mem[k]; }
  };
  const window = { localStorage };
  const ctx = vm.createContext({ window, Intl, Date, Math, JSON, Object, Array, String, Number });
  window.self = window;
  for (const f of ['engine.js', 'store.js']) {
    const code = fs.readFileSync(path.join(__dirname, '..', '..', 'js', f), 'utf8');
    vm.runInContext(code.replace("typeof self !== 'undefined' ? self : this", 'window'), ctx, { filename: f });
  }
  return { Store: window.SchedStore, E: window.SchedEngine, mem };
}
module.exports = { loadStore };
