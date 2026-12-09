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
export interface StreamConfig {
  readonly readBytes: number;
  readonly ringDepth: number;
  readonly maxQueuedBytes: number;
  readonly totalBytes?: number;
}

const INTERFACE = 0;
const ENDPOINT_IN = 1;
const CMD_START = 0xb1;
const CONTROL_TIMEOUT_MS = 5500;
const STOP_SETTLE_MS = 120;
const DRAIN_BYTES = 64 * 1024;
const DRAIN_TIMEOUT_MS = 25;
const DRAIN_MAX_READS = 32;
const DRAIN_GAP_READS = 8;
const DRAIN_GAP_MS = 15;
const OPEN_RETRIES = 6;
const OPEN_RETRY_MS = 35;
const MAX_EMPTY_READS = 16;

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

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function hasBulkInEndpoint(device: UsbDevice): boolean {
  const configs = device.configurations ?? (device.configuration ? [device.configuration] : []);
  if (!configs.length) return true;
  for (const config of configs) {
    const iface = config.interfaces.find((item) => item.interfaceNumber === INTERFACE);
    if (!iface) continue;
    for (const alt of iface.alternates) {
      if (alt.endpoints.some((ep) => ep.endpointNumber === ENDPOINT_IN && ep.direction === 'in' && ep.type === 'bulk'))
        return true;
    }
  }
  return false;
}

export class SlogicTransport {
  private closed = false;
  private cancelled = false;
  private closing: Promise<boolean> | null = null;
  private openOp: Promise<void> | null = null;
  private started = false;

  private streamActive = false;
  private streamReadBytes = 0;
  private streamRingDepth = 0;
  private streamMaxQueuedBytes = 0;
  private streamTotalBytes: number | undefined = undefined;
  private submittedBytes = 0;
  private inflightCount = 0;
  private emptyReads = 0;
  private readonly inflight = new Set<Promise<void>>();
  private readonly queued: Uint8Array[] = [];
  private queuedBytes = 0;
  private streamError: unknown = null;
  private waiter: (() => void) | null = null;
  private cancelWake: (() => void) | null = null;
  lastTransferAt = 0;
  readonly metrics = { reads: 0, receivedBytes: 0, maxReadMs: 0, maxQueuedBytes: 0 };

  constructor(private readonly device: UsbDevice) {}

  async open(options?: { drain?: boolean }): Promise<void> {
    const shouldDrain = options?.drain ?? true;
    const op = (async () => {
      await this.openHandleWithRetry(false);
      if (this.closed || this.cancelled) throw new Error('SLogic transport closed');
      if (shouldDrain) {
        await this.drainEp({ reopenAfterTimeout: true, abortOnCancel: true });
        if (this.closed || this.cancelled) throw new Error('SLogic transport closed');
      }
      if (this.device.clearHalt) {
        await this.device.clearHalt('in', ENDPOINT_IN).catch(() => {});
        if (this.closed || this.cancelled) throw new Error('SLogic transport closed');
      }
    })();
    this.openOp = op;
    try {
      await op;
    } finally {
      if (this.openOp === op) this.openOp = null;
    }
  }

  primeStream(config: StreamConfig): void {
    if (this.closed || this.cancelled) throw new Error('SLogic transport closed');
    this.streamActive = true;
    this.streamReadBytes = config.readBytes;
    this.streamRingDepth = config.ringDepth;
    this.streamMaxQueuedBytes = config.maxQueuedBytes;
    this.streamTotalBytes = config.totalBytes;
    this.submittedBytes = 0;
    this.emptyReads = 0;
    this.streamError = null;
    this.queued.length = 0;
    this.queuedBytes = 0;
    this.pump();
  }

  cancel(): void {
    this.cancelled = true;
    this.streamActive = false;
    this.wake();
    const cancelWake = this.cancelWake;
    if (cancelWake) {
      this.cancelWake = null;
      cancelWake();
    }
  }

  async nextChunk(signal?: AbortSignal): Promise<Uint8Array | null> {
    while (true) {
      signal?.throwIfAborted();
      if (this.queued.length > 0) {
        const chunk = this.queued.shift()!;
        this.queuedBytes -= chunk.byteLength;
        if (this.streamActive && !this.closed && !this.cancelled) this.pump();
        return chunk;
      }
      if (this.streamError) throw this.streamError;
      if (!this.streamActive || this.closed || this.cancelled) return null;
      await new Promise<void>((resolve) => {
        this.waiter = resolve;
      });
    }
  }

  async start(sampleRate: number, channels: HardwareChannels): Promise<void> {
    if (this.closed || this.cancelled) throw new Error('SLogic transport closed');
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
    if (result.status !== 'ok' || (result.bytesWritten !== undefined && result.bytesWritten !== command.length))
      throw new Error('SLogic rejected the capture command');
    this.started = true;
    if (this.closed || this.cancelled) throw new Error('SLogic transport closed');
  }

  close(): Promise<boolean> {
    this.closed = true;
    this.streamActive = false;
    this.wake();
    const cancelWake = this.cancelWake;
    if (cancelWake) {
      this.cancelWake = null;
      cancelWake();
    }
    return (this.closing ??= (async () => {
      await this.openOp?.catch(() => {});
      let drained = false;
      if (this.started) {
        if (!this.cancelled && this.inflight.size > 0) {
          await Promise.race([Promise.allSettled([...this.inflight]), delay(STOP_SETTLE_MS)]);
        }
        if (this.inflight.size > 0) {
          await this.closeHandle();
          await Promise.allSettled([...this.inflight]);
          try {
            await this.openHandleWithRetry(true);
          } catch {
            this.queued.length = 0;
            this.queuedBytes = 0;
            return false;
          }
        }
        if (this.device.opened) {
          drained = await this.drainEp({ reopenAfterTimeout: false, abortOnCancel: false });
        }
      }
      await this.closeHandle();
      await Promise.allSettled([...this.inflight]);
      this.queued.length = 0;
      this.queuedBytes = 0;
      return drained;
    })());
  }

  private wake(): void {
    const resolve = this.waiter;
    if (!resolve) return;
    this.waiter = null;
    resolve();
  }

  private pump(): void {
    while (
      this.streamActive &&
      !this.closed &&
      !this.cancelled &&
      this.inflightCount < this.streamRingDepth &&
      this.queuedBytes < this.streamMaxQueuedBytes &&
      (this.streamTotalBytes === undefined || this.submittedBytes < this.streamTotalBytes)
    ) {
      const len = this.streamReadBytes;
      this.inflightCount++;
      if (this.streamTotalBytes !== undefined) this.submittedBytes += len;
      this.metrics.reads++;
      const started = performance.now();
      const request = this.device.transferIn(ENDPOINT_IN, len).then(
        (result) => {
          this.inflight.delete(request);
          this.inflightCount--;
          const elapsed = performance.now() - started;
          if (elapsed > this.metrics.maxReadMs) this.metrics.maxReadMs = elapsed;
          if (!this.streamActive || this.closed || this.cancelled) return;
          if (result.status !== 'ok') {
            this.streamError = new Error(`SLogic USB transfer failed: ${result.status}`);
            this.streamActive = false;
            this.wake();
            return;
          }
          const data = result.data;
          const byteLength = data?.byteLength ?? 0;
          if (!byteLength) {
            this.emptyReads++;
            if (this.emptyReads >= MAX_EMPTY_READS) {
              this.streamError = new Error('SLogic USB returned empty transfers');
              this.streamActive = false;
              this.wake();
              return;
            }
            if (this.streamTotalBytes !== undefined) this.submittedBytes -= len;
            this.pump();
            return;
          }
          this.emptyReads = 0;
          this.metrics.receivedBytes += byteLength;
          this.lastTransferAt = performance.now();
          if (this.streamTotalBytes !== undefined && byteLength < len) this.submittedBytes -= len - byteLength;
          const bytes = new Uint8Array(data!.buffer, data!.byteOffset, byteLength);
          this.queued.push(bytes);
          this.queuedBytes += byteLength;
          if (this.queuedBytes > this.metrics.maxQueuedBytes) this.metrics.maxQueuedBytes = this.queuedBytes;
          this.pump();
          this.wake();
        },
        (error) => {
          this.inflight.delete(request);
          this.inflightCount--;
          if (!this.streamActive || this.closed || this.cancelled) return;
          this.streamError = error;
          this.streamActive = false;
          this.wake();
        },
      );
      this.inflight.add(request);
    }
  }

  private async drainEp(options: { reopenAfterTimeout: boolean; abortOnCancel: boolean }): Promise<boolean> {
    let consecutiveFull = 0;
    for (let read = 0; read < DRAIN_MAX_READS; read++) {
      if (options.abortOnCancel && (this.closed || this.cancelled)) throw new Error('SLogic transport closed');
      const pending = this.device.transferIn(ENDPOINT_IN, DRAIN_BYTES);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const result = await (async () => {
        try {
          const racers: Promise<
            | { kind: 'ok'; status: string; byteLength: number }
            | { kind: 'error'; error: unknown }
            | { kind: 'timeout' }
            | { kind: 'cancelled' }
          >[] = [
            pending.then(
              (value) => ({ kind: 'ok' as const, status: value.status, byteLength: value.data?.byteLength ?? 0 }),
              (error) => ({ kind: 'error' as const, error }),
            ),
            new Promise<{ kind: 'timeout' }>((resolve) => {
              timer = setTimeout(() => resolve({ kind: 'timeout' }), DRAIN_TIMEOUT_MS);
            }),
          ];
          if (options.abortOnCancel) {
            racers.push(
              new Promise<{ kind: 'cancelled' }>((resolve) => {
                if (this.closed || this.cancelled) {
                  resolve({ kind: 'cancelled' });
                  return;
                }
                this.cancelWake = () => resolve({ kind: 'cancelled' });
              }),
            );
          }
          return await Promise.race(racers);
        } finally {
          clearTimeout(timer);
          this.cancelWake = null;
        }
      })();
      if (result.kind === 'cancelled') {
        await this.closeHandle();
        await pending.catch(() => {});
        throw new Error('SLogic transport closed');
      }
      if (result.kind === 'timeout') {
        await this.closeHandle();
        await pending.catch(() => {});
        if (options.abortOnCancel && (this.closed || this.cancelled)) throw new Error('SLogic transport closed');
        if (options.reopenAfterTimeout) await this.openHandleWithRetry(false);
        return true;
      }
      if (result.kind === 'error') {
        if (options.abortOnCancel) throw new Error('SLogic endpoint drain failed', { cause: result.error });
        return false;
      }
      if (result.status === 'stall') {
        await this.device.clearHalt?.('in', ENDPOINT_IN).catch(() => {});
        return true;
      }
      if (result.status !== 'ok' || result.byteLength === 0 || result.byteLength < DRAIN_BYTES) return true;
      consecutiveFull++;
      if (consecutiveFull >= DRAIN_GAP_READS) {
        consecutiveFull = 0;
        await delay(DRAIN_GAP_MS);
      }
    }
    return false;
  }

  private async openHandleWithRetry(ignoreClosed: boolean): Promise<void> {
    let lastError: unknown;
    for (let attempt = 0; attempt < OPEN_RETRIES; attempt++) {
      if (!ignoreClosed && (this.closed || this.cancelled)) throw new Error('SLogic transport closed');
      try {
        await this.openHandle(ignoreClosed);
        return;
      } catch (error) {
        lastError = error;
        if ((!ignoreClosed && (this.closed || this.cancelled)) || attempt + 1 >= OPEN_RETRIES) throw error;
        await delay(OPEN_RETRY_MS);
      }
    }
    throw lastError;
  }

  private async openHandle(ignoreClosed: boolean): Promise<void> {
    const checkAborted = (): void => {
      if (!ignoreClosed && (this.closed || this.cancelled)) throw new Error('SLogic transport closed');
    };
    try {
      checkAborted();
      if (!this.device.opened) await this.device.open();
      checkAborted();
      if (!this.device.configuration) {
        const configuration =
          this.device.configurations?.find((item) => item.configurationValue === 1) ?? this.device.configurations?.[0];
        if (!configuration || !this.device.selectConfiguration)
          throw new Error('SLogic USB configuration is unavailable');
        await this.device.selectConfiguration(configuration.configurationValue);
        checkAborted();
      }
      const iface = this.device.configuration?.interfaces.find((item) => item.interfaceNumber === INTERFACE);
      const alternate = iface?.alternates.find((item) => item.alternateSetting === 0) ?? iface?.alternates[0];
      const endpoint = alternate?.endpoints.find(
        (item) => item.endpointNumber === ENDPOINT_IN && item.direction === 'in' && item.type === 'bulk',
      );
      if (!iface || !alternate || !endpoint) throw new Error('SLogic bulk IN endpoint 0x81 is unavailable');
      await this.device.claimInterface(INTERFACE);
      checkAborted();
      if (alternate.alternateSetting !== 0 && this.device.selectAlternateInterface) {
        await this.device.selectAlternateInterface(INTERFACE, alternate.alternateSetting);
        checkAborted();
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
}
