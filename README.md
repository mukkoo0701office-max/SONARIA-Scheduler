# SONARIA Scheduler（試作版）

多言語対応の汎用スケジューラ（すき家向けの試作）。AI での開発ルールは [CLAUDE.md](CLAUDE.md)。構想は [docs/PRODUCT_CONCEPT_v1.md](docs/PRODUCT_CONCEPT_v1.md)、すき家型の画面仕様は [docs/SHIFT_STAMP_AND_VIEWS_SPEC.md](docs/SHIFT_STAMP_AND_VIEWS_SPEC.md)、日時・通知・テスターは [docs/KAMATA_DATETIME_NOTIFY_SPEC.md](docs/KAMATA_DATETIME_NOTIFY_SPEC.md)、実装状況は [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md)。

公開版: https://mukkoo0701office-max.github.io/SONARIA-Scheduler/

## 動かし方

ビルドは不要です。`index.html` をブラウザで開くだけで動きます（GitHub Pages・さくらのレンタルサーバにそのまま置けます）。

- データはブラウザの中（localStorage）だけに保存されます。端末・ブラウザごとに別のデータです
- 画面下の「テストデータを初期化」で最初の状態に戻せます

## テスト用アカウント（テスター 52 名・架空）

| アカウント | 役職 | できること |
|---|---|---|
| 高橋 誠（T-GM） | GM（ゼネラルマネージャー） | 全店舗。タスク・ヘルプ要請への対応・提出期限・通知の設定・店舗マスター・役職と AM の権限・スタンプ設定・テストデータ |
| 渡辺 彩花（T-AM） | AM（エリアマネージャー） | 担当の5店舗（鵜の木駅前店〜環八蒲田四丁目店） |
| クルー T001〜T050 | クルー | 希望の提出・確定シフト・店舗のシフト・個人設定。各店舗5名 |

店舗: 蒲田ブロックの候補10店（すき家 鵜の木駅前店・大田久が原店・京急蒲田駅前店・サンライズ蒲田店・環八蒲田四丁目店・環八穴守稲荷店・糀谷店・池上通り中央店・大田南六郷店・大鳥居店）。正式な所属は未確認。

テストデータの中身:
- クルーは 13 パターン（朝帯中心・昼帯中心・午後帯中心・夜帯中心・深夜帯中心・全時間帯・特定曜日のみ・土日不可・平日不可・例外日あり・未提出・提出済み・期限超過）を混在
- 氏名・メールアドレスは架空（`@example.test`）。実際の通知・メールは送らない
- GM の「その他 → テストデータ」で一括削除・再生成（テスト環境だけ。本番環境では使えない）
- 以前の保存データがあれば、消さずに引き継ぎます

## 構成

```
index.html          画面の入口
css/app.css         見た目（SONARIA の配色: ネイビー×ゴールド）
js/engine.js        判定エンジン（不足・過剰・重複・希望・候補・仮配置案）。画面に依存しない
js/i18n.js          文言（日本語・英語）
js/store.js         保存・テストデータ・以前のデータの引き継ぎ（本番では Supabase に置き換える）
js/app.js           画面
tests/              エンジン・保存データのテスト
```

## テスト

```
node --test tests/*.test.js
```
