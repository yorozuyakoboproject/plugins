import type { AdcStatus } from './adc';
import type { Disposer, PluginContext } from './types';

export type HardwareUsbSpec = {
  readonly vendorId: number;
  readonly productId: number;
  readonly infoMagic: number;
  readonly protocol: number;
  readonly loaderProtocols?: readonly number[];
  readonly serialTag?: string;
  readonly bridgeService?: string;
  readonly productName?: string;
};

export type HardwareCapabilitySpec = {
  readonly label: string;
  readonly instances?: readonly number[];
  readonly pins: readonly string[];
  readonly modes?: readonly string[];
  readonly addresses?: { readonly min: number; readonly max: number };
  readonly limits?: Readonly<Record<string, number>>;
};

export type HardwareAuthorizeRequest = {
  readonly instance?: number;
  readonly pins?: readonly string[];
  readonly address?: number;
  readonly mode?: string;
};

export type HardwareUhsifSpec = {
  readonly pins: readonly string[];
  readonly analogPins?: readonly string[];
};

export type HardwareService = {
  readonly id: string;
  readonly name: string;
  readonly boardName: string;
  readonly usb?: HardwareUsbSpec;
  readonly boardPins: readonly string[];
  readonly uhsif?: HardwareUhsifSpec;
  readonly capabilities: Readonly<Record<string, HardwareCapabilitySpec>>;
  supports(capability: string): boolean;
  isValidPin(pin: string): boolean;
  encodePin(pin: string): number;
  decodePin(id: number): string;
  decodePortPin(port: number, pin: number): string | null;
  authorize(ctx: PluginContext, capability: string, request: HardwareAuthorizeRequest): void;
};

export type HardwareRoute = {
  id: number;
  instance: number;
  signal: number;
  pin: string;
  af: number;
  kind: number;
};

export type SpiConfig = {
  instance: number;
  frequency: number;
  sck: string;
  mosi?: string;
  miso?: string;
  cs?: string;
  mode?: 0 | 1 | 2 | 3;
  bits?: 8 | 16;
  lsbFirst?: boolean;
  backend?: 'auto' | 'interrupt' | 'dma';
};

export type SpiRequest = {
  id: number;
  done: Promise<{ data: Uint8Array; backend: 'interrupt' | 'dma' }>;
  cancel(): Promise<void>;
};

export type SpiHandle = {
  submit(tx: Uint8Array, readLength?: number, timeoutMs?: number): Promise<SpiRequest>;
  close(): Promise<void>;
};

export type SpiService = {
  discover(): Promise<HardwareRoute[]>;
  open(config: SpiConfig): Promise<SpiHandle>;
};

export type PwmConfig = {
  instance: number;
  frequency: number;
  outputs: { channel: number; pin: string; dutyBp: number }[];
};

export type DacConfig = {
  instance: number;
  pin: string;
  waveform: 'constant' | 'sine' | 'triangle' | 'saw' | 'square' | 'noise' | 'custom';
  value?: number;
  frequency?: number;
  amplitude?: number;
  center?: number;
  points?: number;
  generation?: 'hardware' | 'table';
};

export type OutputStatus = {
  instance: number;
  enabled: boolean;
  clock: number;
  divider: number;
  period: number;
  frequency: number;
  values: number[];
};

export type OutputHandle<T> = {
  configure(config: T): Promise<void>;
  status(): Promise<OutputStatus>;
  close(): Promise<void>;
};

export type PwmService = {
  discover(): Promise<HardwareRoute[]>;
  open(config: PwmConfig): Promise<OutputHandle<PwmConfig>>;
};

export type DacHandle = OutputHandle<DacConfig> & {
  uploadTable(samples: Uint16Array): Promise<void>;
};

export type DacService = {
  discover(): Promise<HardwareRoute[]>;
  open(config: DacConfig): Promise<DacHandle>;
};

export type GpioMode = 'input' | 'pull-up' | 'pull-down' | 'push-pull' | 'open-drain';

export type GpioConfig = {
  pin: string;
  mode: GpioMode;
  initial?: 0 | 1;
  edges?: 'none' | 'rising' | 'falling' | 'both';
};

export type GpioHandle = {
  read(): Promise<0 | 1>;
  write(value: 0 | 1): Promise<void>;
  subscribe(handler: (events: { timestamp: number; value: 0 | 1 }[], overflow: boolean) => void): Disposer;
  close(): Promise<void>;
};

export type GpioService = {
  discover(): Promise<string[]>;
  open(config: GpioConfig): Promise<GpioHandle>;
};

export type AdcInputHandle = {
  read(): Promise<AdcStatus>;
  subscribe(handler: (status: AdcStatus) => void): Disposer;
  close(): Promise<void>;
};
