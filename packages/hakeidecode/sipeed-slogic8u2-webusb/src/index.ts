import {
  CHUNK_SAMPLES,
  MAX_LOGIC_CHANNELS,
  USB_PIDS,
  USB_VID,
  capabilities,
  descriptor,
  hardwareChannelsFor,
  type HardwareChannels,
} from './descriptor.js';
import { SlogicTransport, hasBulkInEndpoint, type UsbApi, type UsbDevice } from './transport.js';
import type {
  DeviceCapabilities,
  DeviceConfiguration,
  DeviceDescriptor,
  DriverWorkerDefinition,
  ManagedSampleSourceContext,
  PackedLogicChunk,
  PackedLogicDevice,
  TransferProgress,
  WorkerPluginSdk as SlogicSdk,
} from '@hakei/sdk';
import type { SlogicInitialization } from './ui.js';

const TRANSFER_ALIGN = 16 * 1024;
const TRANSFER_MIN = 16 * 1024;
const TRANSFER_MAX = 256 * 1024;
const MAX_RING_TRANSFERS = 16;
const TARGET_INFLIGHT_SECONDS = 0.1;
const MAX_QUEUED_BYTES = 64 * 1024 * 1024;
const IS_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

const lut4Cache = new Map<number, Uint16Array>();
const lut2Cache = new Map<number, Uint32Array>();

function getLut4(mask: number): Uint16Array {
  let table = lut4Cache.get(mask);
  if (table) return table;
  table = new Uint16Array(256);
  for (let b = 0; b < 256; b++) table[b] = (b & mask) | (((b >>> 4) & mask) << 8);
  lut4Cache.set(mask, table);
  return table;
}

function getLut2(mask: number): Uint32Array {
  let table = lut2Cache.get(mask);
  if (table) return table;
  table = new Uint32Array(256);
  for (let b = 0; b < 256; b++) {
    table[b] = ((b & mask) | (((b >>> 2) & mask) << 8) | (((b >>> 4) & mask) << 16) | (((b >>> 6) & mask) << 24)) >>> 0;
  }
  lut2Cache.set(mask, table);
  return table;
}

function normalizeSerial(value?: string): string | undefined {
  return value ? value : undefined;
}

function isSlogic(device: UsbDevice): boolean {
  return device.vendorId === USB_VID && (USB_PIDS as readonly number[]).includes(device.productId);
}

function alignUp(bytes: number, align: number): number {
  return Math.ceil(bytes / align) * align;
}

function transferBytes(sampleRate: number, hwChannels: HardwareChannels, needBytes?: number): number {
  const wireRate = (sampleRate * hwChannels) / 8;
  const target = Math.min(Math.max(alignUp(wireRate * 0.0064, TRANSFER_ALIGN), TRANSFER_MIN), TRANSFER_MAX);
  if (needBytes === undefined) return target;
  const needed = Math.max(alignUp(needBytes, TRANSFER_ALIGN), TRANSFER_MIN);
  return Math.min(target, needed);
}

function streamRingDepth(
  sampleRate: number,
  hwChannels: HardwareChannels,
  readBytes: number,
  needBytes?: number,
): number {
  const wireRate = (sampleRate * hwChannels) / 8;
  const targetByTime = Math.max(
    4,
    Math.min(MAX_RING_TRANSFERS, Math.ceil((wireRate * TARGET_INFLIGHT_SECONDS) / readBytes)),
  );
  if (needBytes === undefined) return targetByTime;
  return Math.min(targetByTime, Math.max(2, Math.ceil(needBytes / readBytes)));
}

function unpackSamples(
  bytes: Uint8Array,
  hwChannels: HardwareChannels,
  mask: number,
  byteOffset: number,
  sampleOffsetInByte: number,
  count: number,
  destination: Uint8Array,
  destinationOffset: number,
): void {
  if (hwChannels === 8) {
    if (mask === 0xff) {
      destination.set(bytes.subarray(byteOffset, byteOffset + count), destinationOffset);
      return;
    }
    let src = byteOffset;
    let dst = destinationOffset;
    let remaining = count;
    if (
      IS_LITTLE_ENDIAN &&
      remaining >= 16 &&
      ((bytes.byteOffset + src) & 3) === 0 &&
      ((destination.byteOffset + dst) & 3) === 0
    ) {
      const wordCount = remaining >>> 2;
      const srcWords = new Uint32Array(bytes.buffer, bytes.byteOffset + src, wordCount);
      const dstWords = new Uint32Array(destination.buffer, destination.byteOffset + dst, wordCount);
      const mask4 = (mask * 0x01010101) >>> 0;
      let w = 0;
      const unrollEnd = wordCount - 3;
      while (w < unrollEnd) {
        dstWords[w] = srcWords[w]! & mask4;
        dstWords[w + 1] = srcWords[w + 1]! & mask4;
        dstWords[w + 2] = srcWords[w + 2]! & mask4;
        dstWords[w + 3] = srcWords[w + 3]! & mask4;
        w += 4;
      }
      while (w < wordCount) {
        dstWords[w] = srcWords[w]! & mask4;
        w++;
      }
      const done = wordCount << 2;
      src += done;
      dst += done;
      remaining -= done;
    }
    while (remaining > 0) {
      destination[dst++] = bytes[src++]! & mask;
      remaining--;
    }
    return;
  }

  let src = byteOffset;
  let dst = destinationOffset;
  let remaining = count;

  if (hwChannels === 4) {
    if (sampleOffsetInByte === 1 && remaining > 0) {
      destination[dst++] = (bytes[src++]! >>> 4) & mask;
      remaining--;
    }
    if (IS_LITTLE_ENDIAN && remaining >= 16) {
      const lut = getLut4(mask);
      if (((destination.byteOffset + dst) & 3) === 2) {
        const value = bytes[src++]!;
        destination[dst++] = value & mask;
        destination[dst++] = (value >>> 4) & mask;
        remaining -= 2;
      }
      if (((destination.byteOffset + dst) & 3) === 0 && remaining >= 4) {
        const wordCount = remaining >>> 2;
        const dstWords = new Uint32Array(destination.buffer, destination.byteOffset + dst, wordCount);
        let w = 0;
        const unrollEnd = wordCount - 3;
        while (w < unrollEnd) {
          dstWords[w] = lut[bytes[src]!]! | (lut[bytes[src + 1]!]! << 16);
          dstWords[w + 1] = lut[bytes[src + 2]!]! | (lut[bytes[src + 3]!]! << 16);
          dstWords[w + 2] = lut[bytes[src + 4]!]! | (lut[bytes[src + 5]!]! << 16);
          dstWords[w + 3] = lut[bytes[src + 6]!]! | (lut[bytes[src + 7]!]! << 16);
          src += 8;
          w += 4;
        }
        while (w < wordCount) {
          dstWords[w++] = lut[bytes[src]!]! | (lut[bytes[src + 1]!]! << 16);
          src += 2;
        }
        const done = wordCount << 2;
        dst += done;
        remaining -= done;
      }
    }
    while (remaining >= 2) {
      const value = bytes[src++]!;
      destination[dst++] = value & mask;
      destination[dst++] = (value >>> 4) & mask;
      remaining -= 2;
    }
    if (remaining === 1) destination[dst] = bytes[src]! & mask;
    return;
  }

  if (sampleOffsetInByte > 0 && remaining > 0) {
    const first = bytes[src++]!;
    for (let slot = sampleOffsetInByte; slot < 4 && remaining > 0; slot++) {
      destination[dst++] = (first >>> (slot * 2)) & mask;
      remaining--;
    }
  }
  if (IS_LITTLE_ENDIAN && remaining >= 16 && ((destination.byteOffset + dst) & 3) === 0) {
    const lut = getLut2(mask);
    const wordCount = remaining >>> 2;
    const dstWords = new Uint32Array(destination.buffer, destination.byteOffset + dst, wordCount);
    let w = 0;
    const unrollEnd = wordCount - 3;
    while (w < unrollEnd) {
      dstWords[w] = lut[bytes[src]!]!;
      dstWords[w + 1] = lut[bytes[src + 1]!]!;
      dstWords[w + 2] = lut[bytes[src + 2]!]!;
      dstWords[w + 3] = lut[bytes[src + 3]!]!;
      src += 4;
      w += 4;
    }
    while (w < wordCount) {
      dstWords[w++] = lut[bytes[src++]!]!;
    }
    const done = wordCount << 2;
    dst += done;
    remaining -= done;
  }
  while (remaining >= 4) {
    const value = bytes[src++]!;
    destination[dst++] = value & mask;
    destination[dst++] = (value >>> 2) & mask;
    destination[dst++] = (value >>> 4) & mask;
    destination[dst++] = (value >>> 6) & mask;
    remaining -= 4;
  }
  if (remaining > 0) {
    const tail = bytes[src]!;
    for (let slot = 0; slot < remaining; slot++) destination[dst++] = (tail >>> (slot * 2)) & mask;
  }
}

export class SlogicDevice implements PackedLogicDevice {
  readonly layout = 'packed-logic';
  readonly descriptor: DeviceDescriptor = descriptor;
  onConnectionChange: (() => void) | null = null;
  private identity?: SlogicInitialization;
  private cachedDevice: UsbDevice | null = null;
  private api: UsbApi | null = null;
  private restoring = false;
  private autoRestore = true;
  private needsDrain = true;
  private activeClose: Promise<void> | null = null;
  private readonly disconnected = (event: { device: UsbDevice }): void => {
    const identity = this.identity;
    if (!identity) return;
    const device = event.device;
    const deviceSerial = normalizeSerial(device.serialNumber);
    if (
      device.vendorId === identity.vendorId &&
      device.productId === identity.productId &&
      (!identity.serialNumber || !deviceSerial || deviceSerial === identity.serialNumber)
    ) {
      this.identity = undefined;
      this.cachedDevice = null;
      this.needsDrain = true;
      this.onConnectionChange?.();
    }
  };

  constructor(
    private readonly sdk: SlogicSdk,
    initialization?: Partial<SlogicInitialization>,
  ) {
    if (
      initialization &&
      initialization.vendorId === USB_VID &&
      (USB_PIDS as readonly number[]).includes(initialization.productId ?? -1)
    ) {
      const serialNumber = normalizeSerial(initialization.serialNumber);
      this.identity = {
        vendorId: initialization.vendorId,
        productId: initialization.productId!,
        ...(serialNumber ? { serialNumber } : {}),
      };
    }
  }

  get connected(): boolean {
    return !!this.identity;
  }

  get initialization(): SlogicInitialization | undefined {
    return this.identity ? { ...this.identity } : undefined;
  }

  getCapabilities(configuration: DeviceConfiguration): DeviceCapabilities {
    return capabilities(configuration.logicChannels || MAX_LOGIC_CHANNELS);
  }

  getAcquisitionDescription() {
    if (!this.identity) throw new this.sdk.ComponentError('driver.slogic8u2.error.disconnected');
    return {
      layout: 'packed-logic' as const,
      logicSampleBytes: 1 as const,
      analogSampleBytes: 4 as const,
      chunkSamples: CHUNK_SAMPLES,
    };
  }

  async connect(initialization?: unknown): Promise<void> {
    if (!(await this.restore(initialization))) throw new this.sdk.ComponentError('driver.slogic8u2.error.unavailable');
  }

  async restore(initialization?: unknown): Promise<boolean> {
    this.autoRestore = true;
    const saved =
      initialization && typeof initialization === 'object'
        ? (initialization as Partial<SlogicInitialization>)
        : undefined;
    const api = this.usb();
    const devices = (await api.getDevices()).filter(isSlogic);
    if (!devices.length) {
      this.identity = undefined;
      this.cachedDevice = null;
      this.needsDrain = true;
      this.onConnectionChange?.();
      return false;
    }
    const serial = normalizeSerial(saved?.serialNumber) ?? this.identity?.serialNumber;
    const productId = saved?.productId ?? this.identity?.productId;
    const productMatches = productId !== undefined ? devices.filter((item) => item.productId === productId) : [];
    const device =
      (serial ? devices.find((item) => normalizeSerial(item.serialNumber) === serial) : undefined) ??
      (productMatches.length === 1 ? productMatches[0] : undefined) ??
      (devices.length === 1 ? devices[0] : undefined);
    if (!device) throw new this.sdk.ComponentError('driver.slogic8u2.error.ambiguous');
    const deviceSerial = normalizeSerial(device.serialNumber);
    this.cachedDevice = device;
    if (
      this.identity &&
      this.identity.vendorId === device.vendorId &&
      this.identity.productId === device.productId &&
      this.identity.serialNumber === deviceSerial
    ) {
      this.attach(api);
      return true;
    }
    if (!hasBulkInEndpoint(device)) throw new this.sdk.ComponentError('driver.slogic8u2.error.unavailable');
    this.identity = {
      vendorId: device.vendorId,
      productId: device.productId,
      ...(deviceSerial ? { serialNumber: deviceSerial } : {}),
    };
    this.attach(api);
    this.onConnectionChange?.();
    return true;
  }

  async disconnect(): Promise<void> {
    this.autoRestore = false;
    this.needsDrain = true;
    this.identity = undefined;
    this.cachedDevice = null;
    this.api?.removeEventListener?.('disconnect', this.disconnected);
    this.api = null;
    this.onConnectionChange?.();
  }

  async refreshTransport(): Promise<void> {
    if (this.restoring || !this.autoRestore) return;
    this.restoring = true;
    try {
      await this.restore();
    } finally {
      this.restoring = false;
    }
  }

  async *createPackedSource(
    configuration: DeviceConfiguration,
    context: ManagedSampleSourceContext,
  ): AsyncGenerator<PackedLogicChunk> {
    this.sdk.validateDeviceConfiguration(this, configuration);
    const logicChannels = configuration.logicChannels;
    if (
      !this.identity ||
      !Number.isInteger(logicChannels) ||
      logicChannels < 1 ||
      logicChannels > MAX_LOGIC_CHANNELS ||
      this.sdk.deviceChannelIndices(configuration, 'logic').length !== logicChannels ||
      configuration.analogChannels !== 0
    )
      throw new this.sdk.ComponentError('driver.slogic8u2.error.channels');

    const continuous = context.mode === 'continuous';
    const hwChannels = hardwareChannelsFor(logicChannels);
    const total = continuous ? null : this.sdk.sampleIndex(configuration.sampleCount);
    const device = await this.authorizedDevice();
    const transport = new SlogicTransport(device);
    const capacity = Math.max(1, Math.min(context.chunkSamples ?? CHUNK_SAMPLES, CHUNK_SAMPLES));
    let needBytes: number | undefined;
    if (total !== null) {
      const needBytesBig = (total * BigInt(hwChannels) + 7n) / 8n;
      needBytes = needBytesBig > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(needBytesBig);
    }
    const readBytes = transferBytes(configuration.sampleRate, hwChannels, needBytes);
    const ringDepth = streamRingDepth(configuration.sampleRate, hwChannels, readBytes, needBytes);
    const streamConfig = {
      readBytes,
      ringDepth,
      maxQueuedBytes: MAX_QUEUED_BYTES,
      ...(needBytes !== undefined ? { totalBytes: needBytes } : {}),
    };
    const abort = (): void => {
      transport.cancel();
    };
    let produced = 0n;
    let startSample = 0n;
    let output: Uint8Array | null = null;
    let used = 0;
    let firstFlushed = false;
    let firstProgressReported = false;
    let progressStarted = 0;
    let progressReportedAt = 0;
    let progressReportedBytes = 0;
    let progressTimer: ReturnType<typeof setInterval> | undefined;

    const reportProgress = (complete = false): void => {
      if (!context.reportTransferProgress || !progressStarted) return;
      const receivedBytes = transport.metrics.receivedBytes;
      const now = complete && transport.lastTransferAt ? transport.lastTransferAt : performance.now();
      const elapsedMs = now - progressStarted;
      const interval = now - progressReportedAt;
      const averageBytesPerSecond = elapsedMs > 0 ? (receivedBytes * 1000) / elapsedMs : 0;
      const progress: TransferProgress = {
        receivedBytes,
        elapsedMs,
        bytesPerSecond:
          complete || interval <= 0
            ? averageBytesPerSecond
            : ((receivedBytes - progressReportedBytes) * 1000) / interval,
        averageBytesPerSecond,
        complete,
      };
      progressReportedAt = now;
      progressReportedBytes = receivedBytes;
      context.reportTransferProgress(progress);
    };

    const reportDiagnostics = (): void => {
      context.reportDiagnostics?.({
        'usb.reads': transport.metrics.reads,
        'usb.receivedBytes': transport.metrics.receivedBytes,
        'usb.maxReadMs': transport.metrics.maxReadMs,
        'usb.maxQueuedBytes': transport.metrics.maxQueuedBytes,
        'samples.produced': Number(produced),
      });
    };

    const acquireOutput = async (): Promise<void> => {
      const buffer = await context.acquireBuffer();
      if (buffer.byteLength < capacity) throw new Error('Acquisition buffer is smaller than the declared chunk');
      output = new Uint8Array(buffer, 0, capacity);
      used = 0;
    };

    const flushChunk = (): PackedLogicChunk => {
      firstFlushed = true;
      if (!firstProgressReported && progressStarted && transport.metrics.receivedBytes > 0) {
        const now = performance.now();
        if (now - progressStarted >= 15) {
          firstProgressReported = true;
          reportProgress();
        }
      }
      const chunk: PackedLogicChunk = {
        format: 'packed-logic',
        startSample,
        sampleRate: configuration.sampleRate,
        channelCount: logicChannels,
        length: used,
        encoding: 'raw8',
        data: output!.subarray(0, used),
      };
      startSample += BigInt(used);
      used = 0;
      output = null;
      reportDiagnostics();
      return chunk;
    };

    context.signal?.addEventListener('abort', abort, { once: true });
    let closedTransport = false;
    const finishTransport = (): Promise<void> => {
      if (closedTransport) return this.activeClose ?? Promise.resolve();
      closedTransport = true;
      const op = transport
        .close()
        .then((drained) => {
          if (drained) this.needsDrain = false;
        })
        .catch(() => {});
      this.activeClose = op.finally(() => {
        if (this.activeClose === op) this.activeClose = null;
      });
      return this.activeClose;
    };
    try {
      await this.activeClose?.catch(() => {});
      context.signal?.throwIfAborted();
      const shouldDrain = this.needsDrain;
      this.needsDrain = true;
      await transport.open({ drain: shouldDrain });
      context.signal?.throwIfAborted();
      transport.primeStream(streamConfig);
      await transport.start(configuration.sampleRate, hwChannels);
      if (context.reportTransferProgress) {
        progressStarted = progressReportedAt = performance.now();
        progressTimer = setInterval(() => reportProgress(), 200);
      }
      const samplesPerByte = 8 / hwChannels;
      const mask = (1 << logicChannels) - 1;

      while (total === null || produced < total) {
        let bytes: Uint8Array | null;
        try {
          bytes = await transport.nextChunk(context.signal);
        } catch (error) {
          if (context.signal?.aborted) throw error;
          throw new this.sdk.ComponentError('driver.slogic8u2.error.transfer');
        }
        if (!bytes) {
          if (context.signal?.aborted) context.signal.throwIfAborted();
          throw new this.sdk.ComponentError('driver.slogic8u2.error.transfer');
        }

        let byteOffset = 0;
        let sampleOffsetInByte = 0;
        while (byteOffset < bytes.length && (total === null || produced < total)) {
          if (!output) await acquireOutput();
          const availableSamples = (bytes.length - byteOffset) * samplesPerByte - sampleOffsetInByte;
          const remainingCap = capacity - used;
          const maxNeeded =
            total === null
              ? remainingCap
              : total - produced < BigInt(remainingCap)
                ? Number(total - produced)
                : remainingCap;
          const count = Math.min(availableSamples, maxNeeded);
          unpackSamples(bytes, hwChannels, mask, byteOffset, sampleOffsetInByte, count, output!, used);
          const totalSub = sampleOffsetInByte + count;
          byteOffset += (totalSub / samplesPerByte) | 0;
          sampleOffsetInByte = totalSub % samplesPerByte;
          used += count;
          produced += BigInt(count);
          if (used === capacity) yield flushChunk();
        }
        if (!firstFlushed && used > 0) yield flushChunk();
      }
      if (used) yield flushChunk();
      reportDiagnostics();
    } catch (error) {
      if (!context.signal?.aborted) this.cachedDevice = null;
      throw error;
    } finally {
      clearInterval(progressTimer);
      context.signal?.removeEventListener('abort', abort);
      reportProgress(true);
      void finishTransport();
    }
  }

  private usb(): UsbApi {
    const api = (globalThis.navigator as (Navigator & { usb?: UsbApi }) | undefined)?.usb;
    if (!api) throw new this.sdk.ComponentError('driver.slogic8u2.error.browser');
    return api;
  }

  private attach(api: UsbApi): void {
    if (this.api === api) return;
    this.api?.removeEventListener?.('disconnect', this.disconnected);
    this.api = api;
    api.addEventListener?.('disconnect', this.disconnected);
  }

  private async authorizedDevice(): Promise<UsbDevice> {
    if (!this.identity) throw new this.sdk.ComponentError('driver.slogic8u2.error.disconnected');
    const api = this.usb();
    this.attach(api);
    const cached = this.cachedDevice;
    if (
      cached &&
      isSlogic(cached) &&
      cached.vendorId === this.identity.vendorId &&
      cached.productId === this.identity.productId &&
      (!this.identity.serialNumber || normalizeSerial(cached.serialNumber) === this.identity.serialNumber)
    ) {
      return cached;
    }
    const devices = (await api.getDevices()).filter(
      (device) =>
        isSlogic(device) &&
        device.vendorId === this.identity!.vendorId &&
        device.productId === this.identity!.productId &&
        (!this.identity!.serialNumber || normalizeSerial(device.serialNumber) === this.identity!.serialNumber),
    );
    if (!devices.length) throw new this.sdk.ComponentError('driver.slogic8u2.error.unavailable');
    if (devices.length > 1) throw new this.sdk.ComponentError('driver.slogic8u2.error.ambiguous');
    this.cachedDevice = devices[0]!;
    return this.cachedDevice;
  }
}

export function createWorker(sdk: SlogicSdk): DriverWorkerDefinition {
  return {
    id: descriptor.id,
    createDevice: (initialization) =>
      new SlogicDevice(sdk, initialization as Partial<SlogicInitialization> | undefined),
  };
}
