import type {
  DeviceCapabilities,
  DeviceDescriptor,
  DriverDefinition,
  DriverWorkerDefinition,
  PluginManifest,
  WorkerPluginSdk,
} from '@hakei/sdk';

export const manifest: PluginManifest = {
  schemaVersion: 1,
  apiVersion: 1,
  id: 'driver.square-gen',
  name: 'Square Wave Generator',
  version: '1.0.0',
  kind: 'driver',
  entry: 'index.js',
  workerEntry: 'index.js',
  inject: ['componentRegistry'],
  optional: [],
  provides: [],
  contracts: { componentRegistry: 1 },
  order: 35,
  description: 'Synthetic capture driver producing configurable square waves in a Web Worker.',
};

const CAPABILITIES: DeviceCapabilities = {
  sampleRate: { kind: 'list', values: [100_000, 1_000_000, 10_000_000], default: 1_000_000 },
  sampleCount: { kind: 'range', min: 1_000n, max: 2_000_000n, step: 1_000n, default: 100_000n },
  logicChannels: { kind: 'range', min: 1, max: 8, step: 1, default: 2 },
  analogChannels: { kind: 'range', min: 0, max: 1, step: 1, default: 1 },
};

const DESCRIPTOR: DeviceDescriptor = {
  id: 'square-gen',
  name: 'Square Wave Generator',
  capabilities: CAPABILITIES,
  options: [
    { id: 'frequencyHz', name: 'Base frequency (Hz)', kind: 'number', min: 10, max: 500_000, step: 10, default: 2000 },
  ],
};

export const component: DriverDefinition = {
  descriptor: DESCRIPTOR,
  messages: {
    en: {
      'driver.square-gen.name': 'Square Wave Generator',
      'driver.square-gen.option.frequencyHz': 'Base frequency (Hz)',
    },
    'zh-CN': {
      'driver.square-gen.name': '方波信号发生驱动',
      'driver.square-gen.option.frequencyHz': '基础频率 (Hz)',
    },
  },
};

export function createWorker(sdk: WorkerPluginSdk): DriverWorkerDefinition {
  return {
    id: 'square-gen',
    createDevice() {
      return {
        layout: 'channel-arrays',
        descriptor: DESCRIPTOR,
        getCapabilities() {
          return CAPABILITIES;
        },
        getAcquisitionDescription() {
          return {
            layout: 'channel-arrays',
            logicSampleBytes: 1,
            analogSampleBytes: 4,
            chunkSamples: 65_536,
          };
        },
        async *createSource(configuration, context) {
          sdk.validateDeviceConfiguration(this, configuration);
          const total = Number(configuration.sampleCount);
          const chunkSize = Math.min(context?.chunkSamples ?? 65_536, total);
          const freq = Number(configuration.options.frequencyHz ?? 2000);
          const rate = configuration.sampleRate;
          const logic = sdk.deviceChannelIndices(configuration, 'logic');
          const analog = sdk.deviceChannelIndices(configuration, 'analog');
          for (let start = 0; start < total; start += chunkSize) {
            context?.signal?.throwIfAborted();
            await context?.acquireBuffer?.();
            const len = Math.min(chunkSize, total - start);
            const channels: Record<string, Uint8Array> = {};
            for (let c = 0; c < logic.length; c++) {
              const arr = new Uint8Array(len);
              for (let i = 0; i < len; i++) {
                const phase = (((start + i) / rate) * freq * (c + 1)) % 1;
                arr[i] = phase < 0.5 ? 1 : 0;
              }
              channels[`D${logic[c]}`] = arr;
            }
            const analogChannels: Record<string, Float32Array> = {};
            for (const ch of analog) {
              const arr = new Float32Array(len);
              for (let i = 0; i < len; i++) {
                arr[i] = Math.sin((2 * Math.PI * freq * (start + i)) / rate);
              }
              analogChannels[`A${ch}`] = arr;
            }
            yield sdk.createSampleChunk({
              startSample: BigInt(start),
              sampleRate: rate,
              channels,
              analogChannels,
            });
          }
        },
      };
    },
  };
}
