# SONARIA Scheduler（試作版）

多言語対応の汎用スケジューラ。構想は [docs/PRODUCT_CONCEPT_v1.md](docs/PRODUCT_CONCEPT_v1.md)、すき家型の画面仕様は [docs/SHIFT_STAMP_AND_VIEWS_SPEC.md](docs/SHIFT_STAMP_AND_VIEWS_SPEC.md)、実装状況は [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md)。

公開版: https://mukkoo0701office-max.github.io/SONARIA-Scheduler/

## 動かし方

ビルドは不要です。`index.html` をブラウザで開くだけで動きます（GitHub Pages・さくらのレンタルサーバにそのまま置けます）。

- データはブラウザの中（localStorage）だけに保存されます。端末・ブラウザごとに別のデータです
- 画面下の「テストデータを初期化」で最初の状態に戻せます

## テスト用アカウント

| アカウント | 役割 | できること |
|---|---|---|
| 企業管理者 | 企業管理者 | 全3店舗の編成・必要人数・提出状況・履歴 |
| 1号店 店長／2号店 店長／3号店 店長 | 店舗管理者 | 自分の店舗だけ |
| テスター1〜テスター100 | 従業員 | 勤務希望の提出、確定勤務の確認 |

テスターの所属: テスター1〜40 は 1号店（24時間）、41〜70 は 2号店（24時間）、71〜100 は 3号店（9時〜22時）。5の倍数のテスターは隣の店舗へ応援に入れます。

テストデータの中身:
- 今月: 全員が希望を提出済み。仮配置案で埋めて公開済み（急な欠員の想定で、ごく一部は空けてある）
- 来月: 募集中。100名中15名が未提出。配置はまだ無い（管理者が編成を試せる）

## 構成

```
index.html          画面の入口
css/app.css         見た目（SONARIA の配色: ネイビー×ゴールド）
js/engine.js        判定エンジン（不足・過剰・重複・希望・候補・仮配置案）。画面に依存しない
js/i18n.js          文言（日本語・英語）
js/store.js         保存とテストデータ（本番では Supabase に置き換える）
js/app.js           画面
tests/              エンジンのテスト
```

## テスト

```
node --test tests/*.test.js
```
