# Multi-Channel Numeric Gauge (`official.dataflow.numeric-gauge`)

Official YorozuyaKobo DataFlow widget plugin providing a clean real-time numeric readout grid with per-channel minimum and maximum peak tracking.

## Features

- Consumes any `channels` stream (`codec.binary-frame`, `codec.csv-text`, `transport.mock`, `system.telemetry`, or custom codecs).
- rAF-throttled DOM updates (~10 Hz) so high-rate streams (up to 100 kHz) never block the main thread.
- Tracks per-channel current value, minimum peak, and maximum peak with one-click reset.
- Native bilingual (`zh-CN` / `en-US`) labels and automatic `--wb-*` theme token inheritance.
