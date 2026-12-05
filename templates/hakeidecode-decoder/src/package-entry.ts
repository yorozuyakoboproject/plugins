import type { DecoderDefinition, DecoderWorkerDefinition, PluginManifest, WorkerPluginSdk } from '@hakei/sdk';

export const manifest: PluginManifest = {
  schemaVersion: 1,
  apiVersion: 1,
  id: 'decoder.pulse-counter',
  name: 'Pulse Counter',
  version: '1.0.0',
  kind: 'decoder',
  entry: 'index.js',
  workerEntry: 'index.js',
  inject: ['componentRegistry'],
  optional: [],
  provides: [],
  contracts: { componentRegistry: 1 },
  order: 45,
  description: 'Counts active pulses and measures pulse widths on a single logic channel.',
};

export const component: DecoderDefinition = {
  descriptor: {
    id: 'pulse-counter',
    name: 'Pulse Counter',
    longname: 'Pulse Counter Decoder',
    desc: 'Counts active pulses and annotates pulse width',
    inputs: ['logic'],
    outputs: ['pulse-counter'],
    tags: ['timing', 'custom'],
    channels: [{ id: 'data', name: 'DATA', desc: 'Digital input channel' }],
    annotations: [['pulse', 'Active pulse']],
    annotationRows: [['pulses', 'Pulses', [0]]],
    options: [{ id: 'polarity', desc: 'Active polarity', default: 'high', values: ['high', 'low'] }],
  },
  ui: {
    inputs: [{ key: 'data', label: 'DATA' }],
    primaryOptions: ['polarity'],
    rows: [{ label: 'Pulses', classes: [0] }],
    summary(result) {
      return `Pulses: ${result.frames}`;
    },
  },
  messages: {
    en: {
      'decoder.pulse-counter.name': 'Pulse Counter',
      'decoder.pulse-counter.option.polarity': 'Active polarity',
      'decoder.pulse-counter.value.high': 'Active high',
      'decoder.pulse-counter.value.low': 'Active low',
    },
    'zh-CN': {
      'decoder.pulse-counter.name': '脉冲计数器',
      'decoder.pulse-counter.option.polarity': '有效电平',
      'decoder.pulse-counter.value.high': '高电平有效',
      'decoder.pulse-counter.value.low': '低电平有效',
    },
  },
};

export function createWorker(sdk: WorkerPluginSdk): DecoderWorkerDefinition {
  return {
    id: 'pulse-counter',
    csvHeader: 'index,start_sample,end_sample,width_us',
    csvRow(frame, sampleRate) {
      const us = (Number(frame.es - frame.ss) * 1e6) / sampleRate;
      return `${frame.index},${frame.ss},${frame.es},${us.toFixed(3)}`;
    },
    createRuntime(ctx) {
      const activeLevel = ctx.options.polarity === 'low' ? 0 : 1;
      let pulseStart: bigint | null = null;
      let frames = 0;
      let annotations = 0;
      const batchFrames: Array<{ index: number; ss: bigint; es: bigint }> = [];
      const batchAnns: Array<{ ss: bigint; es: bigint; classIndex: number; texts: string[] }> = [];
      return {
        get frameCount() {
          return frames;
        },
        get annotationCount() {
          return annotations;
        },
        memory: () => sdk.resultMemory(),
        async push(window) {
          const view = window.channel('data');
          if (!view || !view.length) return;
          let i = 0;
          while (i < view.length) {
            const bit = view.at(i);
            const sample = window.startSample + BigInt(i);
            if (bit === activeLevel && pulseStart === null) {
              pulseStart = sample;
            } else if (bit !== activeLevel && pulseStart !== null) {
              const us = ((Number(sample - pulseStart) * 1e6) / ctx.sampleRate).toFixed(1);
              frames++;
              annotations++;
              batchFrames.push({ index: frames, ss: pulseStart, es: sample });
              batchAnns.push({
                ss: pulseStart,
                es: sample,
                classIndex: 0,
                texts: [`#${frames} · ${us} µs`, `${us}µs`],
              });
              pulseStart = null;
            }
            const next = view.nextEdge(i + 1);
            if (next <= i) break;
            i = next;
          }
        },
        async flush(progress) {
          if (!batchFrames.length && !batchAnns.length) return;
          await ctx.host.postBatch({
            type: 'batch',
            progress,
            frames: batchFrames.splice(0),
            annotations: batchAnns.splice(0),
          });
        },
        async finish(progress) {
          await this.flush(progress);
          return {
            binaries: {},
            values: { pulses: frames },
            frames,
            annotations,
            truncated: false,
            binaryTruncated: false,
          };
        },
        reset() {
          pulseStart = null;
        },
      };
    },
  };
}
