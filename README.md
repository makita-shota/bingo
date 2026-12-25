# 同窓会 リアルタイムビンゴ大会 WebApp

URLをQRコードで配布し、参加者がスマホからログインなしで参加できるリアルタイムビンゴ大会アプリです。  
◯×サバイバルクイズ（`marubatsu`）と同じプラットフォームである **Node.js 単体サーバー（Express + WebSocket）** ＋ **Upstash Redis（無料枠・REST API）** ＋ **Render（無料枠）** のシンプル構成で構築しています。

---

## 1. システム構成・設計方針

```text
[参加者スマホ (ログイン不要)] ── HTTPS / WebSocket ──┐
                                                      ▼
[大型ディスプレイ 兼 管理者PC] ── HTTPS / WebSocket ──► [Render: Node.js (Express + ws)]
     (/admin パスワード認証)                             │  ├─ 5×5カード配布・抽選・リーチ/ビンゴ判定: メモリ管理
                                                         │  └─ QRコード生成 (/api/qr) ・ CSV出力 (/api/admin/export.csv)
                                                         │
                                                         ▼ (REST API: fetch)
                                                  [Upstash Redis (無料枠)]
                                                    └─ イベント設定・ゲーム履歴を永続保存
                                                       (未設定時は data/settings.json・data/history.json へ自動フォールバック)
```

### 主な特徴
- **同一プラットフォーム・最小依存**: ビルド工程や外部ORMなし。依存パッケージは `express` / `ws` / `qrcode` の3つのみ。
- **3URL構成**:
  - `/` : 参加者スマホ画面（ログイン不要・ニックネーム入力のみで専用5×5カードを自動配布・`localStorage` 自動再接続対応）
  - `/admin` : 管理者画面 兼 大型ディスプレイ投影画面（パスワードCookie認証・1〜75マスターボード・ルーレット抽選演出・Web Audio効果音・リーチ/ビンゴ速報）
  - `/admin/history` : 履歴管理専用ページ（過去ゲームの抽選順・ビンゴ達成者一覧の閲覧、現在のゲーム結果のUTF-8 BOM付きCSV出力、リハーサル履歴の全消去）
- **ネタバレなしの同期抽選演出**: 大型ディスプレイでルーレット演出が終わった瞬間にサーバー抽選＆全スマホへ配信するため、スマホ側が先にネタバレするズレが起きません。
- **自動穴あけ ＆ 手動タップ両対応**: 参加者スマホは「自動穴あけ ON/OFF」を自由に切替可能。サーバー側で常に正確なリーチ・待ち数字・ビンゴ順位（同着対応）を自動判定します。

---

## 2. ディレクトリ構成

```text
bingo/
├── package.json              # 依存関係・起動/テストスクリプト
├── render.yaml               # Render Blueprint デプロイ設定 (bingo-party-dousoukai)
├── .gitignore                # node_modules / .env / .credentials / data/history.json を除外
├── README.md                 # 本ドキュメント
├── data/
│   └── settings.json         # 初期設定シード（Upstash未設定時の保存先）
├── src/
│   ├── server.js             # Express HTTPサーバー・WebSocket・管理者Cookie認証・API
│   ├── bingoEngine.js        # 5×5カード生成・抽選・1球戻す・リーチ/ビンゴ順位・CSV生成
│   └── bingoStore.js         # Upstash Redis (REST) / ローカルファイル永続化ストア
├── public/
│   ├── common.css            # 共通テーマ・BINGOカラー・アニメーション
│   ├── confetti.js           # ビンゴ/結果発表用 紙吹雪Canvasアニメーション
│   ├── sound.js              # Web Audio API 効果音（ドラムロール・ヒット・ファンファーレ）
│   ├── index.html            # 参加者画面 (/)
│   ├── player.css / .js      # 5×5カードUI・自動/手動穴あけ・出た数字一覧・自動再接続
│   ├── admin.html            # 管理者 兼 大型ディスプレイ投影画面 (/admin)
│   ├── admin.css / .js       # 巨大ボール・1〜75ボード・リーチ/ビンゴ速報・各種モーダル
│   ├── history.html          # Admin専用 履歴管理ページ (/admin/history)
│   └── history.css / .js     # ゲーム履歴一覧・CSV出力・履歴消去
└── test/
    ├── bingoEngine.test.js   # カード生成・リーチ/ビンゴ判定・1球戻す・CSV出力の単体テスト
    ├── bingoStore.test.js    # Upstash Redis / ローカルファイル永続化の単体テスト
    └── server.e2e.test.js    # 認証・QR・WS対戦・再接続・履歴・CSV出力のE2Eテスト
```

---

## 3. 環境変数一覧

| 変数名 | 必須 | デフォルト値 | 説明 |
| --- | --- | --- | --- |
| `PORT` | 任意 | `3000` | 待ち受けポート（Renderが自動設定） |
| `ADMIN_PASSWORD` | **本番必須** | `admin1234` | `/admin` および `/admin/history` の管理者パスワード |
| `UPSTASH_REDIS_REST_URL` | 推奨（本番） | 未設定 | Upstash Redis の REST API URL |
| `UPSTASH_REDIS_REST_TOKEN` | 推奨（本番） | 未設定 | Upstash Redis の REST API Token |
| `UPSTASH_SETTINGS_KEY` | 任意 | `bingo:settings:v1` | Upstash上の設定保存キー名 |
| `UPSTASH_HISTORY_KEY` | 任意 | `bingo:history:v1` | Upstash上のゲーム履歴保存キー名 |
| `SETTINGS_PATH` | 任意 | `data/settings.json` | ローカル運用時の設定保存先パス |
| `HISTORY_PATH` | 任意 | `data/history.json` | ローカル運用時の履歴保存先パス |

---

## 4. ローカル起動とテスト

```bash
npm install
npm test
npm start
```

- 管理者画面（投影用）: `http://localhost:3000/admin`（デフォルトパスワード: `admin1234`）
- 参加者画面（スマホ用）: `http://localhost:3000/`（別タブやシークレットウィンドウを複数開いて動作確認可能）
- 履歴管理画面: `http://localhost:3000/admin/history`

---

## 5. Render ＋ Upstash Redis へのデプロイ手順

`marubatsu` とまったく同じ手順で無料デプロイできます（同じ Upstash DB を使う場合でもキー接頭辞が `bingo:*` のため競合しません）。

1. GitHub リポジトリに本ディレクトリをプッシュ。
2. [Render](https://render.com/) の **「New +」→「Blueprint」** でリポジトリを接続（`render.yaml` が自動読込されます）。
3. 環境変数に `ADMIN_PASSWORD`、`UPSTASH_REDIS_REST_URL`、`UPSTASH_REDIS_REST_TOKEN` を設定してデプロイ。
4. デプロイ後、`/admin` にログインし、左下 **「⚙️ 設定」** に **`☁️ Upstash Redis に永続保存`** が表示されていれば完了です。

---

## 6. 当日の進行・ショートカット

- **`Space` キー**: ロビーから開始 → 抽選（ルーレット演出付き）
- **`F` キー**: 全画面表示の切替
- **🔊 音ON/OFF**: ドラムロール・リーチ・ビンゴファンファーレの効果音切替
- **↩ 1球戻す**: 誤って連続抽選してしまった際に直前の抽選・ビンゴ状態を取り消し
- **⚙️ 設定**: イベント名・目標ビンゴ人数（景品数）・演出スピード・途中参加可否・指定番号での手動抽選
- **🔄 リセット**: 「次のゲームへ（参加者そのまま新カード配布）」「第1ゲームからリセット」「参加者もクリアして完全リセット」の3モード
