# sidepanel-for-opencode

A Chrome extension (Manifest V3 / Side Panel) that sends prompts to a session on your local [OpenCode](https://opencode.ai) server, optionally with the title, URL, and body text (or selected text) of the page you have open.

Requires an OpenCode **V2** server (`opencode serve`). V1 servers are not supported.

## Setup

```sh
npm ci
npm run build        # type check + vite build → dist/
```

1. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select the `dist/` directory.
2. Note the extension ID, then start the OpenCode server with that origin allowed via CORS:

    ```sh
    OPENCODE_PASSWORD=<password> opencode serve --port 4096 --cors chrome-extension://<EXTENSION_ID>
    ```

3. Click the toolbar icon to open the side panel. Open **Settings** (gear icon), enter the Server URL and the Password (the `OPENCODE_PASSWORD` you started the server with, or the server password shown in the startup log), then click **Save and reconnect**.
   The Basic auth username is fixed to `opencode`.

## Development

```sh
npm run dev           # Vite dev server
npm run typecheck     # TypeScript type check only
npm test              # Vitest unit tests
npm run lint          # Biome lint
npm run format        # Biome format (writes files)
npm run format:check  # Biome format check (read-only)
npm run check         # Biome lint + format + import sort check (read-only; use in CI)
npm run build         # type check + production build → dist/
```

## Permissions

- `sidePanel`: show the UI in Chrome's side panel.
- `activeTab`, `scripting`: read the title, URL, selection, and body text of the active tab.
- `storage`: save the connection settings (`chrome.storage.local`).
- Host access to `http://*/*` and `https://*/*`: read the active tab after switching tabs without re-clicking the toolbar icon, and reach the local OpenCode API (`localhost` / `127.0.0.1`).

Page content is only read when you send a prompt with **Attach page content** turned on. Browser-internal pages (e.g. `chrome://`) cannot be read.

## Release (GitHub Actions)

Pushing a `v*` tag triggers `.github/workflows/release.yml`, which runs typecheck, tests, and build, then zips `dist/` as `sidepanel-for-opencode-<tag>.zip` and attaches it to the workflow artifacts and a GitHub Release.

```sh
git tag v0.1.0 && git push origin v0.1.0
```

- The manifest `version` is the numeric part of the tag (`v0.1.0` → `0.1.0`, `v0.1.0-beta.1` → `0.1.0`). Tags containing `-` are published as pre-releases.
- The workflow can also be run manually (`workflow_dispatch`). In that case it uses the `version` in `package.json` and only produces the artifact (no Release is created).
