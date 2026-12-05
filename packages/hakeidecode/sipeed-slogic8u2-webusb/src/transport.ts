import { ratesFor, type HardwareChannels } from './descriptor.js';

export interface UsbEndpoint {
  readonly endpointNumber: number;
  readonly direction: string;
  readonly type: string;
  readonly packetSize: number;
}
export interface UsbAlternate {
  readonly alternateSetting: number;
  readonly endpoints: readonly UsbEndpoint[];
}
export interface UsbInterface {
  readonly interfaceNumber: number;
  readonly alternates: readonly UsbAlternate[];
}
export interface UsbConfiguration {
  readonly configurationValue: number;
  readonly interfaces: readonly UsbInterface[];
}
export interface UsbDevice {
  readonly vendorId: number;
  readonly productId: number;
  readonly serialNumber?: string;
  readonly opened: boolean;
  readonly configuration: UsbConfiguration | null;
  readonly configurations?: readonly UsbConfiguration[];
  open(): Promise<void>;
  close(): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  selectConfiguration?(configurationValue: number): Promise<void>;
  selectAlternateInterface?(interfaceNumber: number, alternateSetting: number): Promise<void>;
  clearHalt?(direction: 'in' | 'out', endpointNumber: number): Promise<void>;
  transferIn(endpointNumber: number, length: number): Promise<{ status: string; data?: DataView }>;
  controlTransferOut(
    setup: {
      requestType: 'vendor';
      recipient: 'device';
      request: number;
      value: number;
      index: number;
    },
    data?: Uint8Array,
  ): Promise<{ status: string; bytesWritten?: number }>;
}
export interface UsbApi {
  requestDevice(options: { filters: { vendorId: number; productId: number }[] }): Promise<UsbDevice>;
  getDevices(): Promise<UsbDevice[]>;
  addEventListener?(type: string, listener: (event: { device: UsbDevice }) => void): void;
  removeEventListener?(type: string, listener: (event: { device: UsbDevice }) => void): void;
}
export interface UsbRead {
  readonly status?: string;
  readonly data?: DataView;
  readonly error?: unknown;
}

const INTERFACE = 0;
const ENDPOINT_IN = 1;
const CMD_START = 0xb1;
const CONTROL_TIMEOUT_MS = 2000;
const DRAIN_BYTES = 64 * 1024;
const DRAIN_TIMEOUT_MS = 12;
const DRAIN_READS = 32;

async function deadline<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export class SlogicTransport {
  private closed = false;
  private closing: Promise<void> | null = null;
  private openOp: Promise<void> | null = null;
  readonly metrics = { reads: 0, receivedBytes: 0, maxReadMs: 0 };

  constructor(private readonly device: UsbDevice) {}

  async open(): Promise<void> {
    const op = (async () => {
      await this.openHandle();
      await this.drain();
      if (this.closed) throw new Error('SLogic transport closed');
    })();
    this.openOp = op;
    try {
      await op;
    } finally {
      if (this.openOp === op) this.openOp = null;
    }
  }

  async probe(): Promise<void> {
    const op = (async () => {
      await this.openHandle();
      if (this.closed) throw new Error('SLogic transport closed');
    })();
    this.openOp = op;
    try {
      await op;
    } finally {
      if (this.openOp === op) this.openOp = null;
      await this.closeHandle();
    }
  }

  read(length: number): Promise<UsbRead> {
    const started = performance.now();
    this.metrics.reads++;
    return this.device.transferIn(ENDPOINT_IN, length).then(
      (result) => {
        this.metrics.maxReadMs = Math.max(this.metrics.maxReadMs, performance.now() - started);
        this.metrics.receivedBytes += result.data?.byteLength ?? 0;
        return { status: result.status, data: result.data };
      },
      (error) => ({ error }),
    );
  }

  async start(sampleRate: number, channels: HardwareChannels): Promise<void> {
    if (this.closed) throw new Error('SLogic transport closed');
    const mhz = sampleRate / 1_000_000;
    if (!Number.isInteger(mhz) || mhz < 1 || mhz > 0xffff || !ratesFor(channels).includes(sampleRate))
      throw new Error('Unsupported SLogic sampling mode');
    const command = Uint8Array.of(mhz & 0xff, mhz >>> 8, channels, 0);
    const result = await deadline(
      this.device.controlTransferOut(
        { requestType: 'vendor', recipient: 'device', request: CMD_START, value: 0, index: 0 },
        command,
      ),
      CONTROL_TIMEOUT_MS,
      'SLogic capture command timed out',
    );
    if (this.closed) throw new Error('SLogic transport closed');
    if (result.status !== 'ok' || (result.bytesWritten !== undefined && result.bytesWritten !== command.length))
      throw new Error('SLogic rejected the capture command');
  }

  close(): Promise<void> {
    this.closed = true;
    return (this.closing ??= (async () => {
      await this.closeHandle();
      await this.openOp?.catch(() => {});
      await this.closeHandle();
    })());
  }

  private async openHandle(): Promise<void> {
    try {
      if (this.closed) throw new Error('SLogic transport closed');
      await this.device.open();
      if (this.closed) throw new Error('SLogic transport closed');
      if (!this.device.configuration) {
        const configuration =
          this.device.configurations?.find((item) => item.configurationValue === 1) ?? this.device.configurations?.[0];
        if (!configuration || !this.device.selectConfiguration)
          throw new Error('SLogic USB configuration is unavailable');
        await this.device.selectConfiguration(configuration.configurationValue);
        if (this.closed) throw new Error('SLogic transport closed');
      }
      const iface = this.device.configuration?.interfaces.find((item) => item.interfaceNumber === INTERFACE);
      const alternate = iface?.alternates.find((item) => item.alternateSetting === 0) ?? iface?.alternates[0];
      const endpoint = alternate?.endpoints.find(
        (item) => item.endpointNumber === ENDPOINT_IN && item.direction === 'in' && item.type === 'bulk',
      );
      if (!iface || !alternate || !endpoint) throw new Error('SLogic bulk IN endpoint 0x81 is unavailable');
      await this.device.claimInterface(INTERFACE);
      if (this.closed) throw new Error('SLogic transport closed');
      if (alternate.alternateSetting !== 0 && this.device.selectAlternateInterface) {
        await this.device.selectAlternateInterface(INTERFACE, alternate.alternateSetting);
        if (this.closed) throw new Error('SLogic transport closed');
      }
      if (this.device.clearHalt) {
        await this.device.clearHalt('in', ENDPOINT_IN).catch(() => {});
        if (this.closed) throw new Error('SLogic transport closed');
      }
    } catch (error) {
      await this.closeHandle();
      throw error;
    }
  }

  private async closeHandle(): Promise<void> {
    if (!this.device.opened) return;
    await this.device.close().catch(() => {});
  }

  private async drain(): Promise<void> {
    for (let read = 0; read < DRAIN_READS; read++) {
      if (this.closed) throw new Error('SLogic transport closed');
      const pending = this.device.transferIn(ENDPOINT_IN, DRAIN_BYTES);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const result = await (async () => {
        try {
          return await Promise.race([
            pending.then(
              (value) => ({ status: value.status, data: value.data }),
              (error) => ({ error }),
            ),
            new Promise<'timeout'>((resolve) => {
              timer = setTimeout(() => resolve('timeout'), DRAIN_TIMEOUT_MS);
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      })();
      if (this.closed) {
        await pending.catch(() => {});
        throw new Error('SLogic transport closed');
      }
      if (result === 'timeout') {
        await this.closeHandle();
        await pending.catch(() => {});
        if (this.closed) throw new Error('SLogic transport closed');
        await this.openHandle();
        return;
      }
      if ('error' in result) throw new Error('SLogic endpoint drain failed', { cause: result.error });
      if (result.status === 'stall') {
        await this.device.clearHalt?.('in', ENDPOINT_IN).catch(() => {});
        return;
      }
      if (result.status !== 'ok' || !result.data?.byteLength) return;
    }
  }
}
