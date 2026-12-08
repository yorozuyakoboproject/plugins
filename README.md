# Embedded Web Plugins Registry

Multi-host official & community plugin repository serving browser-based embedded tools.

## Supported Hosts

| Host ID        | Target Project                                                                        | Plugin Contract                                              | Status | Registry Endpoint             |
| :------------- | :------------------------------------------------------------------------------------ | :----------------------------------------------------------- | :----- | :---------------------------- |
| `hakeidecode`  | [libhakeidecode](https://github.com/yorozuyakoboproject/libhakeidecode)               | `schemaVersion: 1`, `apiVersion: 1` (ESM + Worker SDK)       | Active | `/hakeidecode/registry.json`  |
| `yorozuyakobo` | [YorozuyaKobo-Web](https://github.com/yorozuyakoboproject/YorozuyaKobo-Web)           | `schemaVersion: 2`, `apiVersion: 2` (Svelte 5 + Permissions) | Active | `/yorozuyakobo/registry.json` |
| `dataflow`     | [YorozuyaKobo-DataFlow](https://github.com/yorozuyakoboproject/YorozuyaKobo-DataFlow) | `schemaVersion: 1`, `apiVersion: 1` (`@workbench/sdk` ESM)   | Active | `/dataflow/registry.json`     |

## Three-Tier Distribution Model

1. **Official (`packages/<host>/<slug>/`)**
   Maintained in this monorepo, compiled by CI using each host's adapter under `hosts/<host>/adapter.mjs`, and published as unpacked versioned text/asset files (`official/<slug>/<version>/`) to the `dist` branch (served via jsDelivr CDN, without GitHub Pages or committed binary `.zip` archives).
2. **Community (`community/<host>.json`)**
   Source code lives in the author's own repository. The author publishes a `.zip` archive in a GitHub Release and submits a PR adding a single JSON entry with `assetUrl` and `sha256`. CI downloads, verifies the upstream SHA-256 checksum, unpacks, and runs the exact same host adapter validation before publishing the verified unpacked files (`community/<slug>/<version>/`) with per-file SHA-256 hashes in `registry.json` (avoiding browser CORS and 302 redirect issues, without committing `.zip` files).
3. **Custom / Local DIY**
   Developers can drag-and-drop `.zip` / `.js` packages directly into the host app, or host their own `registry.json` anywhere over HTTPS and add it as a custom source URL inside the host's Plugin Manager.

## Integrity & CDN Distribution

- Published `registry.json` entries emit relative `manifestUrl` paths (e.g. `./official/<slug>/<version>/manifest.json`) alongside a `files` map containing the SHA-256 hash of every packaged file (`manifest.json`, entry/worker scripts, styles, and assets) plus an aggregate `sha256` digest.
- Versioned output directories prevent CDN cache tearing between `manifest.json` and module files, while `.gitattributes` (`* -text`) preserves exact byte hashes on the `dist` branch.
- Default CDN endpoint (for host Plugin Managers): `https://cdn.jsdelivr.net/gh/yorozuyakoboproject/plugins@dist/<host>/registry.json`.
- GitHub Pages portal (human-readable catalog & docs only, **not** used to serve plugin files): `https://yorozuyakoboproject.github.io/plugins/`.

## Directory Layout

```text
plugins/
├── hosts/              # Host build & verification adapters + typed SDKs
├── packages/           # Official plugin sources grouped by host
├── community/          # Community external plugin registries (JSON only)
├── shared/             # Optional cross-host pure TypeScript utilities
├── templates/          # Starter templates for DIY authors
├── scripts/            # Shared build, check, sync-community, and registry scripts
└── registry.config.json
```

## Local Commands

```bash
npm install
npm run lint
npm run fmt:check
npm run typecheck
npm run release        # build -> sync-community -> check -> build-registry
```

Filter by host or plugin:

```bash
node scripts/build.mjs --host hakeidecode --plugin sipeed-slogic8u2-webusb
node scripts/build-registry.mjs --base-url http://127.0.0.1:4173
```

## Submitting a Community DIY Plugin

1. Build your plugin `.zip` (see `templates/` for starter layouts) and publish it as a GitHub Release asset.
2. Compute its SHA-256 checksum:
   - Linux/macOS: `sha256sum my-plugin.zip`
   - Windows PowerShell: `(Get-FileHash my-plugin.zip -Algorithm SHA256).Hash.ToLower()`
3. Add an entry to `community/<host>.json`:

```json
{
  "id": "driver.my-device",
  "slug": "my-device-webusb",
  "version": "1.0.0",
  "repo": "your-name/my-device-plugin",
  "assetUrl": "https://github.com/your-name/my-device-plugin/releases/download/v1.0.0/my-device-webusb.zip",
  "sha256": "<64-char lowercase hex>",
  "name": { "en": "My Device", "zh-CN": "我的设备" },
  "summary": { "en": "Short description.", "zh-CN": "简短说明。" },
  "tags": ["webusb"],
  "license": "MIT"
}
```

4. Open a PR. GitHub Actions will download your `.zip`, verify the `sha256`, and validate it against the host's `adapter.mjs`.
