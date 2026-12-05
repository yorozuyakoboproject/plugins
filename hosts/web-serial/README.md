# Web Serial Host Adapter (Planned)

This directory reserves the host slot for `web-serial` plugins.

When `web-serial` introduces its plugin runtime, implement `build`, `verifyPackage`, and `extractHostMeta` in `adapter.mjs`, flip `"status"` from `"planned"` to `"active"` in `registry.config.json`, and place official plugins under `packages/web-serial/` and community entries in `community/web-serial.json`.
