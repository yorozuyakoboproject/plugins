export type ComponentLocale = 'en' | 'zh-CN';

export interface ComponentMessages {
  readonly en: Readonly<Record<string, string>>;
  readonly 'zh-CN'?: Readonly<Record<string, string>>;
}

export type PluginKind = 'core' | 'ui' | 'decoder' | 'driver';

export interface PluginManifest {
  readonly schemaVersion: 1;
  readonly apiVersion: 1;
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly kind: PluginKind;
  readonly entry: string;
  readonly workerEntry?: string;
  readonly style?: string;
  readonly assets?: readonly string[];
  readonly inject: readonly string[];
  readonly optional: readonly string[];
  readonly provides: readonly string[];
  readonly contracts: Readonly<Record<string, number>>;
  readonly order: number;
  readonly description?: string;
  readonly author?: string;
}

export interface PluginDataStore {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set<T = unknown>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

export interface PluginContext {
  readonly manifest: PluginManifest;
  readonly services: Readonly<Record<string, unknown>>;
  readonly data: PluginDataStore;
  assetUrl(relativePath: string): string;
  onCleanup(fn: () => void | Promise<void>): void;
}

export interface PluginModule {
  setup?(ctx: PluginContext): Record<string, unknown> | void | Promise<Record<string, unknown> | void>;
  teardown?(ctx: PluginContext): void | Promise<void>;
  component?: DecoderDefinition | DriverDefinition;
  manifest?: Partial<PluginManifest>;
}

export type NumericCapability<T extends number | bigint = number> =
  | { readonly kind: 'list'; readonly values: readonly T[]; readonly default: T }
  | { readonly kind: 'range'; readonly min: T; readonly max: T; readonly step: T; readonly default: T };

export interface DeviceCapabilities {
  readonly timebaseOnly?: boolean;
  readonly analogTiming?: readonly {
    readonly channel: number;
    readonly sampleRate: number;
    readonly outputBits: number;
  }[];
  readonly sampleRate: NumericCapability;
  readonly analogSampleRate?: NumericCapability;
  readonly sampleCount: NumericCapability<number | bigint>;
  readonly logicChannels: NumericCapability;
  readonly analogChannels: NumericCapability;
}

type DeviceOptionBase = {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly hidden?: boolean;
};

export type DeviceOption = DeviceOptionBase &
  (
    | {
        readonly kind: 'choice';
        readonly values: readonly string[];
        readonly labels?: Readonly<Record<string, string>>;
        readonly default: string;
      }
    | {
        readonly kind: 'number';
        readonly min?: number;
        readonly max?: number;
        readonly step?: number;
        readonly default: number;
      }
    | {
        readonly kind: 'text';
        readonly default: string;
      }
  );

export interface DeviceDescriptor {
  readonly transport?: {
    readonly selected: string;
    readonly active?: string;
    readonly choices: readonly string[];
    readonly port?: number;
    readonly defaultPort?: number;
  };
  readonly logicInputs?: readonly { readonly index: number; readonly name: string }[];
  readonly analogInputs?: readonly { readonly index: number; readonly name: string }[];
  readonly id: string;
  readonly name: string;
  readonly capabilities: DeviceCapabilities;
  readonly options: readonly DeviceOption[];
}

export interface DeviceConfiguration {
  readonly sampleRate: number;
  readonly analogSampleRate?: number;
  readonly sampleCount: number | bigint;
  readonly logicChannels: number;
  readonly analogChannels: number;
  readonly logicChannelIndices?: readonly number[];
  readonly analogChannelIndices?: readonly number[];
  readonly options: Readonly<Record<string, string | number>>;
}

export interface DeviceConfigurationState {
  readonly configuration: DeviceConfiguration;
  readonly capabilities: DeviceCapabilities;
}

export type CaptureMode = 'single' | 'continuous';

export interface ChannelArrayAcquisitionDescription {
  readonly layout: 'channel-arrays';
  readonly logicSampleBytes: 1 | 2 | 3 | 4 | 8;
  readonly analogSampleBytes: 4 | 8;
  readonly chunkSamples: number;
  readonly workingBytes?: number;
}

export interface PackedLogicAcquisitionDescription {
  readonly layout: 'packed-logic';
  readonly logicSampleBytes: 1 | 2 | 3 | 4;
  readonly analogSampleBytes: 4 | 8;
  readonly chunkSamples: number;
  readonly workingBytes?: number;
}

export interface MultiRateAcquisitionDescription {
  readonly layout: 'multi-rate';
  readonly logicSampleBytes: 1 | 2 | 3 | 4 | 8;
  readonly analogSampleBytes: 4 | 8;
  readonly chunkSamples: number;
  readonly workingBytes?: number;
}

export type AcquisitionDescription =
  | ChannelArrayAcquisitionDescription
  | PackedLogicAcquisitionDescription
  | MultiRateAcquisitionDescription;

export interface SampleChunkInput {
  readonly startSample: bigint;
  readonly sampleRate: number;
  readonly channels: Readonly<Record<string, Uint8Array>>;
  readonly analogChannels?: Readonly<Record<string, Float32Array>>;
}

export interface PackedLogicChunk {
  readonly format: 'packed-logic';
  readonly startSample: bigint;
  readonly sampleRate: number;
  readonly channelCount: number;
  readonly length: number;
  readonly encoding: 'raw8' | 'raw16' | 'raw24' | 'raw32';
  readonly data: Uint8Array;
}

export interface AnalogTiming {
  readonly direct?: true;
  readonly clockHz: number;
  readonly periodTicks: bigint;
  readonly firstTick: bigint;
  readonly uncertaintyTicks: number;
  readonly bits: 8 | 9 | 10 | 11 | 12;
  readonly nativeBits?: 10 | 12;
  readonly conversionTicks?: bigint;
  readonly decimation?: number;
  readonly referenceMv: number;
}

export interface AnalogStreamChunk {
  readonly format: 'analog';
  readonly channel: number;
  readonly startSample: bigint;
  readonly timing: AnalogTiming;
  readonly data: Float32Array;
}

export interface TimelineChunk {
  readonly format: 'timeline';
  readonly length: bigint;
}

export type AcquisitionChunk = SampleChunkInput | PackedLogicChunk | AnalogStreamChunk | TimelineChunk;

export type DriverDiagnostics = Readonly<Record<string, number>>;

export interface TransferProgress {
  readonly receivedBytes: number;
  readonly elapsedMs: number;
  readonly bytesPerSecond: number;
  readonly averageBytesPerSecond: number;
  readonly complete: boolean;
}

export interface ManagedSampleSourceContext {
  readonly signal?: AbortSignal;
  readonly mode?: CaptureMode;
  readonly chunkSamples?: number;
  readonly acquireBuffer: () => Promise<ArrayBuffer>;
  readonly reportDiagnostics?: (diagnostics: DriverDiagnostics) => void;
  readonly reportTransferProgress?: (progress: TransferProgress) => void;
}

interface DeviceBase {
  readonly descriptor: DeviceDescriptor;
  readonly connected?: boolean;
  readonly initialization?: unknown;
  onConnectionChange?: (() => void) | null;
  restore?(initialization?: unknown): Promise<boolean>;
  connect?(initialization?: unknown): Promise<void>;
  disconnect?(): Promise<void>;
  setTransport?(mode: string, port?: number): Promise<void>;
  refreshTransport?(): Promise<void>;
  getCapabilities(configuration: DeviceConfiguration): DeviceCapabilities;
}

export interface ChannelArrayDevice extends DeviceBase {
  readonly layout: 'channel-arrays';
  getAcquisitionDescription(configuration: DeviceConfiguration): ChannelArrayAcquisitionDescription;
  createSource(
    configuration: DeviceConfiguration,
    context: ManagedSampleSourceContext,
  ): AsyncIterable<SampleChunkInput>;
}

export interface PackedLogicDevice extends DeviceBase {
  readonly layout: 'packed-logic';
  getAcquisitionDescription(configuration: DeviceConfiguration): PackedLogicAcquisitionDescription;
  createPackedSource(
    configuration: DeviceConfiguration,
    context: ManagedSampleSourceContext,
  ): AsyncIterable<PackedLogicChunk>;
}

export interface MultiRateDevice extends DeviceBase {
  readonly layout: 'multi-rate';
  getAcquisitionDescription(
    configuration: DeviceConfiguration,
  ): MultiRateAcquisitionDescription | PackedLogicAcquisitionDescription;
  createMultiRateSource(
    configuration: DeviceConfiguration,
    context: ManagedSampleSourceContext,
  ): AsyncIterable<AcquisitionChunk>;
  createPackedSource(
    configuration: DeviceConfiguration,
    context: ManagedSampleSourceContext,
  ): AsyncIterable<PackedLogicChunk>;
}

export type SampleDevice = ChannelArrayDevice | PackedLogicDevice | MultiRateDevice;

export interface DriverDefinition {
  readonly descriptor: DeviceDescriptor;
  readonly messages: ComponentMessages;
  readonly connection?: { readonly autoRestore: boolean; authorize(initialization?: unknown): Promise<unknown> };
}

export interface DriverWorkerDefinition {
  readonly id: string;
  createDevice(initialization?: unknown): SampleDevice;
}

export type ChannelId = string | number;
export type LogicLevel = 0 | 1;
export type Pin = LogicLevel | 255;
export type Pins = Pin[];
export type OptionValue = string | number | boolean;

export interface ChannelDeclaration {
  readonly id: string;
  readonly name?: string;
  readonly desc?: string;
  readonly optional?: boolean;
}

export interface OptionDeclaration {
  readonly id: string;
  readonly desc?: string;
  readonly default: OptionValue;
  readonly values?: readonly OptionValue[];
  readonly min?: number;
  readonly max?: number;
  readonly step?: number | 'any';
  readonly required?: boolean;
}

export type ClassDeclaration = readonly [id: string, description: string];
export type AnnotationRow = readonly [id: string, description: string, classes: readonly number[]];

export interface DecoderDescriptor {
  readonly apiVersion?: number;
  readonly id: string;
  readonly name?: string;
  readonly longname?: string;
  readonly desc?: string;
  readonly inputs?: readonly string[];
  readonly outputs?: readonly string[];
  readonly tags?: readonly string[];
  readonly channels?: readonly ChannelDeclaration[];
  readonly optionalChannels?: readonly ChannelDeclaration[];
  readonly options?: readonly OptionDeclaration[] | Readonly<Record<string, OptionValue>>;
  readonly annotations?: readonly ClassDeclaration[];
  readonly annotationRows?: readonly AnnotationRow[];
  readonly binary?: readonly ClassDeclaration[];
  readonly logicOutputChannels?: readonly (ClassDeclaration | string)[];
}

export interface LogicWindow {
  readonly kind: 'values' | 'packed' | 'edges';
  readonly length: number;
  readonly data?: ArrayLike<number>;
  readonly bit?: number;
  readonly sampleBytes?: number;
  readonly initial?: LogicLevel;
  readonly edges?: readonly (number | bigint)[];
  at(index: number): Pin;
  nextEdge(index: number): number;
}

export interface SignalWindow {
  readonly startSample: bigint;
  readonly endSample: bigint;
  readonly sampleRate: number;
  readonly length: number;
  readonly channelIds: readonly string[];
  channel(id: ChannelId): LogicWindow | undefined;
}

export interface Annotation {
  ss: bigint;
  es: bigint;
  classIndex: number;
  texts: readonly string[];
  value?: number;
}

export interface DecodeFrame {
  readonly ss: bigint;
  readonly es: bigint;
  [key: string]: unknown;
}

export interface DecodeBatch<F extends DecodeFrame = DecodeFrame> {
  type: 'batch';
  progress: number;
  annotations: Annotation[];
  frames: F[];
}

export interface DecodeRuntimeResult {
  readonly binaries: Record<string, Uint8Array>;
  readonly values: Record<string, number | null>;
  readonly frames: number;
  readonly annotations: number;
  readonly truncated: boolean;
  readonly binaryTruncated: boolean;
}

export interface DecodeResultSummary extends Omit<DecodeRuntimeResult, 'binaries'> {
  readonly binarySizes: Readonly<Record<string, number>>;
  readonly previews: Readonly<Record<string, Uint8Array>>;
}

export interface DecodeResultMemory {
  readonly annotationsBytes: number;
  readonly framesBytes: number;
  readonly binaryBytes: number;
  readonly totalBytes: number;
}

export interface DecodeRuntimeHost {
  postBatch(batch: DecodeBatch): Promise<void>;
  postPaged(frames: number, annotations: number, resultBytes: number): void;
  retain?(startSample: bigint): { frames: number; annotations: number };
}

export interface DecodeRuntime {
  readonly frameCount: number;
  readonly annotationCount: number;
  memory(): DecodeResultMemory;
  push(window: SignalWindow, progress: number): Promise<void>;
  flush(progress: number): Promise<void>;
  reset(): void;
  retain?(startSample: bigint): void;
  decodeProtocol?(ss: bigint, es: bigint, data: unknown): void;
  observeRange?(ss: bigint, es: bigint): void;
  finish(progress: number): Promise<DecodeRuntimeResult>;
  queryAnnotations?(start: bigint, end: bigint, maxResults: number): Annotation[] | null;
  readFrames?(offset: number, count: number): DecodeFrame[] | null;
}

export interface DecodeRuntimeContext {
  readonly instanceId?: string;
  readonly sampleRate: number;
  readonly channels: readonly string[];
  readonly options: Record<string, OptionValue>;
  readonly paged: 'always' | 'auto' | 'never';
  readonly host: DecodeRuntimeHost;
  readonly publish?: (event: unknown) => void;
}

export interface DecoderInputDefinition {
  readonly key: string;
  readonly label: string;
  readonly labelKey?: string;
  readonly optional?: boolean;
  readonly kind?: 'channel' | 'protocol';
}

export interface DecoderRowDefinition {
  readonly label: string;
  readonly labelKey?: string;
  readonly classes: readonly number[];
}

export interface DecoderBinaryDefinition {
  readonly key: string;
  readonly label: string;
  readonly labelKey?: string;
}

export interface AnnotationTextContext {
  readonly sampleRate: number;
  readonly decimals: number;
  text(key: string, fallback: string): string;
}

export interface DecoderUiDefinition {
  readonly description?: string;
  readonly descriptionKey?: string;
  readonly inputs: readonly DecoderInputDefinition[];
  readonly inputRequirement?: 'any' | 'all';
  readonly rows: readonly DecoderRowDefinition[];
  readonly primaryOptions?: readonly string[];
  readonly decimals?: boolean;
  readonly edgeInput?: string;
  readonly binaryOutputs?: readonly DecoderBinaryDefinition[];
  summary?(result: DecodeResultSummary, decimals: number, text: (key: string, fallback: string) => string): string;
  annotationTexts?(annotation: Annotation, context: AnnotationTextContext): readonly string[];
  isErrorClass?(classIndex: number): boolean;
}

export interface DecoderDefinition {
  readonly descriptor: DecoderDescriptor;
  readonly messages: ComponentMessages;
  readonly ui: DecoderUiDefinition;
}

export interface DecoderWorkerDefinition {
  readonly id: string;
  readonly mode?: 'logic' | 'protocol';
  readonly inputs?: readonly string[];
  readonly outputs?: readonly string[];
  createRuntime(context: DecodeRuntimeContext): DecodeRuntime;
  readonly csvHeader: string;
  csvRow(frame: DecodeFrame, sampleRate: number, triggerSample: bigint): string;
  compareFrames?(left: DecodeFrame, right: DecodeFrame): number;
}

export interface WorkerPluginSdk {
  readonly Decoder: unknown;
  readonly EventRuntime: unknown;
  readonly BinaryStore: unknown;
  readonly resultMemory: (annotationsBytes?: number, framesBytes?: number, binaryBytes?: number) => DecodeResultMemory;
  readonly createStandardWorker: (spec: unknown) => DecoderWorkerDefinition;
  readonly OUTPUT_ANN: number;
  readonly OUTPUT_BINARY: number;
  readonly OUTPUT_LOGIC: number;
  readonly OUTPUT_META: number;
  readonly OUTPUT_PYTHON: number;
  readonly SRD_CONF_SAMPLERATE: number;
  readonly createSignalWindow: (...args: unknown[]) => SignalWindow;
  readonly createValuesWindow: (...args: unknown[]) => LogicWindow;
  readonly createPackedWindow: (...args: unknown[]) => LogicWindow;
  readonly createEdgeWindow: (...args: unknown[]) => LogicWindow;
  readonly createEdgesWindow: (...args: unknown[]) => LogicWindow;
  readonly ComponentError: new (key: string, params?: Record<string, string | number>) => Error;
  readonly sampleRatio: (a: number | bigint, b: number | bigint) => number;
  readonly sampleIndex: (value: number | bigint) => bigint;
  readonly compareSamples: (a: number | bigint, b: number | bigint) => number;
  readonly minSample: (a: bigint, b: bigint) => bigint;
  readonly maxSample: (a: bigint, b: bigint) => bigint;
  readonly validateDeviceConfiguration: (device: SampleDevice, configuration: DeviceConfiguration) => void;
  readonly resolveDeviceConfiguration: (
    device: SampleDevice,
    requested: DeviceConfiguration,
  ) => DeviceConfigurationState;
  readonly defaultDeviceConfiguration: (descriptor: DeviceDescriptor) => DeviceConfiguration;
  readonly deviceChannelIndices: (configuration: DeviceConfiguration, kind: 'logic' | 'analog') => readonly number[];
  readonly packedLogicSampleBytes: (chunk: Pick<PackedLogicChunk, 'encoding'>) => 1 | 2 | 3 | 4;
  readonly createSampleChunk: (chunk: SampleChunkInput) => SampleChunkInput;
}
