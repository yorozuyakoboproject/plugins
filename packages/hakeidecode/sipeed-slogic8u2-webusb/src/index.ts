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
import { SlogicTransport, type UsbApi, type UsbDevice, type UsbRead } from './transport.js';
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

const TRANSFER_ALIGN = 32 * 1024;
const TRANSFER_MIN = 32 * 1024;
const TRANSFER_MAX = 2 * 1024 * 1024;
const MAX_RING_TRANSFERS = 16;
const MAX_EMPTY_READS = 16;

function normalizeSerial(value?: string): string | undefined {
  return value ? value : undefined;
}

function isSlogic(device: UsbDevice): boolean {
  return device.vendorId === USB_VID && (USB_PIDS as readonly number[]).includes(device.productId);
}

function alignUp(bytes: number, align: number): number {
  return Math.ceil(bytes / align) * align;
}

function transferBytes(sampleRate: number, hwChannels: HardwareChannels, needBytes: number): number {
  const wireRate = (sampleRate * hwChannels) / 8;
  const target = Math.min(Math.max(alignUp(wireRate * 0.005, TRANSFER_ALIGN), TRANSFER_MIN), TRANSFER_MAX);
  const needed = Math.max(alignUp(needBytes, TRANSFER_ALIGN), TRANSFER_MIN);
  return Math.min(target, needed);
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
    for (let index = 0; index < count; index++)
      destination[destinationOffset + index] = bytes[byteOffset + index]! & mask;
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
  private api: UsbApi | null = null;
  private restoring = false;
  private autoRestore = true;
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
    if (
      this.identity &&
      this.identity.vendorId === device.vendorId &&
      this.identity.productId === device.productId &&
      this.identity.serialNumber === deviceSerial
    ) {
      this.attach(api);
      return true;
    }
    const transport = new SlogicTransport(device);
    try {
      await transport.probe();
    } finally {
      await transport.close();
    }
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
    this.identity = undefined;
    this.api?.removeEventListener?.('disconnect', this.disconnected);
    this.api = null;
    this.onConnectionChange?.();
  }

  async refreshTransport(): Promise<void> {
    if (this.restoring || !this.autoRestore) return;
    this.restoring = true;
    try {
      await this.restore();
    } catch (error) {
      this.identity = undefined;
      this.onConnectionChange?.();
      throw error;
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

    const hwChannels = hardwareChannelsFor(logicChannels);
    const total = this.sdk.sampleIndex(configuration.sampleCount);
    const device = await this.authorizedDevice();
    const transport = new SlogicTransport(device);
    const capacity = Math.max(1, Math.min(context.chunkSamples ?? CHUNK_SAMPLES, CHUNK_SAMPLES));
    const needBytesBig = (total * BigInt(hwChannels) + 7n) / 8n;
    const needBytes = needBytesBig > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(needBytesBig);
    const readBytes = transferBytes(configuration.sampleRate, hwChannels, needBytes);
    const inflight: Promise<UsbRead>[] = [];
    const abort = (): void => {
      void transport.close();
    };
    let receivedBytes = 0;
    let emptyReads = 0;
    let lastTransferAt = 0;
    let produced = 0n;
    let startSample = 0n;
    let output: Uint8Array | null = null;
    let used = 0;
    let firstFlushed = false;
    let progressStarted = 0;
    let progressReportedAt = 0;
    let progressReportedBytes = 0;
    let progressTimer: ReturnType<typeof setInterval> | undefined;

    const reportProgress = (complete = false): void => {
      if (!context.reportTransferProgress || !progressStarted) return;
      const now = complete && lastTransferAt ? lastTransferAt : performance.now();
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
    try {
      await transport.open();
      context.signal?.throwIfAborted();
      const ring = Math.min(MAX_RING_TRANSFERS, Math.max(1, Math.ceil(needBytes / readBytes)));
      for (let index = 0; index < ring; index++) inflight.push(transport.read(readBytes));
      await transport.start(configuration.sampleRate, hwChannels);
      if (context.reportTransferProgress) {
        progressStarted = progressReportedAt = performance.now();
        progressTimer = setInterval(() => reportProgress(), 200);
      }
      const samplesPerByte = 8 / hwChannels;
      const mask = (1 << logicChannels) - 1;

      while (produced < total) {
        if (!inflight.length) inflight.push(transport.read(readBytes));
        const result = await inflight.shift()!;
        context.signal?.throwIfAborted();
        if (result.error || result.status !== 'ok')
          throw new this.sdk.ComponentError('driver.slogic8u2.error.transfer');
        const byteLength = result.data?.byteLength ?? 0;
        if (!byteLength) {
          emptyReads++;
          if (emptyReads >= MAX_EMPTY_READS) throw new this.sdk.ComponentError('driver.slogic8u2.error.transfer');
          if (receivedBytes + inflight.length * readBytes < needBytes) inflight.push(transport.read(readBytes));
          continue;
        }
        emptyReads = 0;
        lastTransferAt = performance.now();
        receivedBytes += byteLength;
        if (receivedBytes + inflight.length * readBytes < needBytes) inflight.push(transport.read(readBytes));

        const bytes = new Uint8Array(result.data!.buffer, result.data!.byteOffset, byteLength);
        let byteOffset = 0;
        let sampleOffsetInByte = 0;
        while (byteOffset < bytes.length && produced < total) {
          if (!output) await acquireOutput();
          const availableSamples = (bytes.length - byteOffset) * samplesPerByte - sampleOffsetInByte;
          const remainingTotal = total - produced;
          const remainingCap = capacity - used;
          const maxNeeded = remainingTotal < BigInt(remainingCap) ? Number(remainingTotal) : remainingCap;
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
    } finally {
      clearInterval(progressTimer);
      context.signal?.removeEventListener('abort', abort);
      reportProgress(true);
      await transport.close();
      await Promise.allSettled(inflight);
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
    const devices = (await this.usb().getDevices()).filter(
      (device) =>
        isSlogic(device) &&
        device.vendorId === this.identity!.vendorId &&
        device.productId === this.identity!.productId &&
        (!this.identity!.serialNumber || normalizeSerial(device.serialNumber) === this.identity!.serialNumber),
    );
    if (!devices.length) throw new this.sdk.ComponentError('driver.slogic8u2.error.unavailable');
    if (devices.length > 1) throw new this.sdk.ComponentError('driver.slogic8u2.error.ambiguous');
    return devices[0]!;
  }
}

export function createWorker(sdk: SlogicSdk): DriverWorkerDefinition {
  return {
    id: descriptor.id,
    createDevice: (initialization) =>
      new SlogicDevice(sdk, initialization as Partial<SlogicInitialization> | undefined),
  };
}
