import type { DeviceCapabilities, DeviceDescriptor } from '@hakei/sdk';

export const USB_VID = 0x359f;
export const USB_PIDS = [0x0300, 0x3000] as const;
export const SAMPLE_RATES = [
  1_000_000, 2_000_000, 4_000_000, 5_000_000, 8_000_000, 10_000_000, 16_000_000, 20_000_000, 32_000_000, 40_000_000,
  80_000_000, 160_000_000,
] as const;
export const MAX_LOGIC_CHANNELS = 8;
export const CHUNK_SAMPLES = 1_048_576;
export const DEFAULT_SAMPLE_COUNT = 4_000_000n;

export type HardwareChannels = 2 | 4 | 8;

export function hardwareChannelsFor(channels: number): HardwareChannels {
  return channels <= 2 ? 2 : channels <= 4 ? 4 : 8;
}

export function ratesFor(channels: number): readonly number[] {
  const hw = hardwareChannelsFor(channels);
  const maximum = hw === 2 ? 160_000_000 : hw === 4 ? 80_000_000 : 40_000_000;
  return SAMPLE_RATES.filter((rate) => rate <= maximum);
}

export function capabilities(channels = MAX_LOGIC_CHANNELS): DeviceCapabilities {
  const rates = ratesFor(channels);
  return {
    sampleRate: { kind: 'list', values: rates, default: rates.at(-1)! },
    sampleCount: { kind: 'range', min: 1n, max: (1n << 30n) - 1n, step: 1n, default: DEFAULT_SAMPLE_COUNT },
    logicChannels: { kind: 'range', min: 1, max: MAX_LOGIC_CHANNELS, step: 1, default: MAX_LOGIC_CHANNELS },
    analogChannels: { kind: 'range', min: 0, max: 0, step: 1, default: 0 },
  };
}

export const descriptor: DeviceDescriptor = {
  id: 'slogic8u2',
  name: 'Sipeed SLogic8 U2',
  capabilities: capabilities(),
  logicInputs: Array.from({ length: MAX_LOGIC_CHANNELS }, (_, index) => ({ index, name: `D${index}` })),
  options: [],
};
