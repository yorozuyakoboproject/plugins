# YorozuyaKobo DataFlow Host Adapter

Build and verification adapter for [YorozuyaKobo-DataFlow](https://github.com/yorozuyakoboproject/YorozuyaKobo-DataFlow) plugins (`schemaVersion: 1`, `apiVersion: 1`, `@workbench/sdk` v1 ESM runtime).

## Package Layout

```text
my-dataflow-plugin/
├── manifest.json       # Package manifest (id, name, version, entry, optional style/assets)
├── plugin.meta.json    # Registry metadata (official packages only)
├── style.css           # Optional stylesheet injected by the host
└── src/
    └── index.ts        # Default export: definePlugin({ manifest, setup(ctx) { ... } })
```

## Contract Notes

- `@workbench/sdk` is kept external during bundling and automatically bridged by the DataFlow host at load time.
- External plugins cannot use reserved built-in ID prefixes (`wb.kernel.*`, `wb.plugin.*`).
- Module `manifest.id` and `manifest.version` must strictly match `manifest.json`.
- Official plugins live under `packages/dataflow/<slug>/`; community plugins are registered in `community/dataflow.json`.
