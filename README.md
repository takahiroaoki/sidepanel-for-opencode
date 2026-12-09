# opencode-on-sidepanel

Chrome 拡張機能（Manifest V3 / Side Panel）から、ローカルの OpenCode サーバーのセッションへ「開いているページのタイトル・URL・本文（または選択テキスト）」付きでプロンプトを送信します。

仕様は `docs/SPEC.md`。

## セットアップ

```sh
npm ci
npm run build        # tsc 型チェック + vite build → dist/
npm test             # Vitest 単体テスト
npm run typecheck    # 型チェックのみ
```

1. `chrome://extensions` → デベロッパーモード ON →「パッケージ化されていない拡張機能を読み込む」で `dist/` を選択。
2. 拡張機能 ID を確認し、OpenCode サーバーを起動:
   `OPENCODE_PASSWORD=<password> opencode serve --port 4096 --cors chrome-extension://<拡張機能ID>`
3. ツールバーのアイコンでサイドパネルを開き、⚙ 設定で Server URL / Password（起動時に指定した`OPENCODE_PASSWORD`）を入力して「保存して再接続」（Basic 認証のユーザー名は `opencode` 固定。OpenCode V2 の `opencode serve` のみ対応）。

## リリース（GitHub Actions）

`v*` タグを push すると `.github/workflows/release.yml` が typecheck / test / build を行い、`dist/` を zip 化した `sidepanel-for-opencode-<タグ>.zip` を Actions の成果物と GitHub Release に添付します。

```sh
git tag v0.1.0 && git push origin v0.1.0
```

- manifest の `version` はタグから数値部分を抽出（`v0.1.0` → `0.1.0`、`v0.1.0-beta.1` → `0.1.0`）。`-` を含むタグはプレリリース扱い。
- Actions 画面から手動実行（workflow_dispatch）も可能。この場合は `package.json` の version を使い、成果物のみ生成します（Release は作成しない）。
