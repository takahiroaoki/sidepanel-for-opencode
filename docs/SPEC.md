# 仕様書: OpenCode SidePanel Companion (Chrome Extension)

## 1. プロジェクト概要

現在開いているブラウザのタブ（Webページ本文や選択テキスト）のコンテキストを抽出し、ローカルで起動している OpenCode サーバー（opencode serve / opencode web）の指定したセッションに対して、Chromeのサイドパネルから直接プロンプトを送信・会話できる Chrome 拡張機能（Manifest V3）を開発する。

## 2. 技術スタック・構成

- 言語: TypeScript
- UIフレームワーク: React 18+
- ビルドツール: Vite + @crxjs/vite-plugin（Manifest V3 対応）
- スタイリング: CSS（moduled）

ターゲット: Google Chrome（Manifest V3 / Side Panel API）

推奨ディレクトリ構成
```Plaintext
src/
├── manifest.ts              # defineManifest を用いた Manifest V3 定義
├── background/
│   └── index.ts             # 拡張アイコンクリック時の Side Panel 開閉制御
├── sidepanel/
│   ├── index.html           # Side Panel エントリーHTML
│   ├── main.tsx             # React マウント
│   ├── App.tsx              # メインUI（接続設定・セッション選択・チャット・送信）
│   ├── components/          # UIコンポーネント（MessageList, PromptInput, SettingsModal等）
│   └── hooks/               # OpenCode API通信・SSE購読・タブ抽出カスタムフック
└── types/
    └── opencode.ts          # OpenCode REST API / SSE イベントの型定義
```

## 3. Chrome Extension 権限・Manifest要件

manifest.json（または manifest.ts）に以下を設定すること。

- manifest_version: 3
- permissions:
    - sidePanel（サイドパネル表示）
    - activeTab（現在アクティブなタブの情報取得）
    - scripting（アクティブタブからのテキスト抽出スクリプト実行）
    - storage（サーバーURL、認証パスワード、選択中セッションIDの永続化）
- host_permissions:
    - http://localhost/*
    - [http://127.0.0.1/](http://127.0.0.1/)*
- side_panel: { "default_path": "src/sidepanel/index.html" }
- action: { "default_title": "OpenCode SidePanel" }（アイコンクリックで chrome.sidePanel.open を発火）

## 4. 機能要件（MVP）

### 4.1 サーバー接続・認証設定

- 設定項目（chrome.storage.local に保存）:
    - Server URL（デフォルト: http://localhost:4096）
    - Username（デフォルト: opencode）
    - Password（任意。入力時は Authorization: Basic <base64(username:password)> ヘッダを全リクエストに付与）
- 接続ステータス表示: ヘッダーにサーバーへの疎通状態（Connected / Error）を表示し、エラー時はCORS設定（opencode serve --cors chrome-extension://<ID>）や起動コマンドのヒントを案内する。

### 4.2 セッション管理

- セッション一覧取得 (GET /api/session):
    - 起動時およびリロードボタン押下時に既存セッション一覧を取得し、ヘッダーのドロップダウン（`<select>`）に表示する。
    - 表示形式: [セッションタイトル または ID短縮形] (更新日時)
- 新規セッション作成 (POST /api/session):
    - ドロップダウン横の「＋新規」ボタンから新しいセッションを作成し、即座に選択状態に切り替える。

### 4.3 Webページコンテキスト抽出

- 送信フォーム付近に「ページ内容を添付」トグル（デフォルトON）および「選択テキストのみ添付」オプションを配置する。
- 送信実行時、chrome.tabs.query({ active: true, currentWindow: true }) で対象タブを特定し、chrome.scripting.executeScript を用いて以下を抽出する：
    - ページタイトル（document.title）
    - ページURL（location.href）
    - 選択中のテキスト（window.getSelection()?.toString()）
    - ページ本文テキスト（document.body.innerText ※肥大化防止のため上限文字数・例: 30,000文字でトリミング可能にする）
- プロンプト送信時、ユーザーの入力メッセージと抽出したWebページ情報（Markdown形式）を結合して送信する。

### 4.4 チャット表示・プロンプト送信・コマンド呼び出し・ストリーミング受信

- メッセージ履歴表示 (GET /api/session/{sessionID}/message):
    - セッション切り替え時に過去のメッセージ一覧を取得・描画する（User / Assistant のロール別表示、コードブロックの簡易整形）。
- プロンプト送信 (POST /api/session/{sessionID}/prompt):
    - 指定した {sessionID} に対してユーザーの質問＋ページコンテキストを送信する。
    - 送信中は入力欄をロックし、「停止（Interrupt）」ボタン（POST /api/session/{sessionID}/interrupt）に切り替える。
- コマンド呼び出し
    - /${command}で、TUIと同様にコマンドを呼び出せるようにする。
- リアルタイム更新 (GET /api/event):
    - Server-Sent Events（SSE）で /api/event を購読し、対象 sessionID のメッセージ更新や完了イベントを検知してUIのメッセージ一覧をリアルタイムに再取得・更新する（Basic認証が必要な環境を考慮し、EventSource ではなく fetch + ReadableStream でSSEをパースすること）。


## 5. OpenCode REST API 仕様メモ（実装時の注意点）

- エンドポイントのプレフィックス: OpenCode v2系では /api/session、v1系では /session が使われるため、初期接続時に /api/session を試し、404の場合は /session にフォールバックするラッパーを実装すると堅牢になる。
- SSEの認証対応: ブラウザ標準の EventSource APIはカスタムヘッダ（Authorization: Basic ...）を送信できないため、SSE購読は必ず fetch(url, { headers }) のレスポンスボディ（response.body.getReader()）を行単位（data: ...）でデコードして実装すること。

## 6. 完了条件（Acceptance Criteria）

- npm run build でエラーなく dist/ が生成され、Chromeの「パッケージ化されていない拡張機能を読み込む」で正常に動作すること。
- ローカルの opencode serve --port 4096 --cors chrome-extension://<ID> に接続し、セッション一覧の取得・新規作成ができること。
- 任意のWebページを開いた状態でサイドパネルから質問を送信すると、そのページのタイトル・URL・本文を含んだプロンプトが指定セッションに送られ、OpenCodeからの返答がサイドパネル上に表示されること。

