# Shared Modules

Cross-host TypeScript utilities (for example CRC helpers, protocol framing, or WebUSB transport utilities) can live here and be imported by plugins under `packages/<host>/*`.

Because every host adapter bundles plugin entries into self-contained ES modules, any code imported from `shared/` is compiled directly into each plugin package with zero runtime cross-origin imports.
