export type Disposable = () => void;

export interface ReadonlySignal<T> {
  (): T;
  subscribe(listener: (value: T) => void): Disposable;
}

export type DataKind = 'bytes' | 'text' | 'channels' | 'json' | 'event';
export type BackpressurePolicy = 'bounded-fifo' | 'ring-overwrite' | 'throttle';
export type RuntimeTarget = 'main' | 'worker' | 'hybrid';
export type RenderSurface = 'dom' | 'canvas2d' | 'webgl2' | 'webgpu';
export type NodeCategory = 'transport' | 'codec' | 'processor' | 'widget' | 'tool' | 'telemetry';

export interface PortSpec {
  id: string;
  label: string;
  description?: string;
  direction: 'in' | 'out';
  kinds: readonly DataKind[];
  allowLoopback?: boolean;
}

export interface ColumnarBlock {
  sampleCount: number;
  timestamps: Float64Array;
  channelIds: readonly string[];
  columns: readonly Float32Array[];
}

export interface DataPacket<T = unknown> {
  id: number;
  timestamp: number;
  sourceNodeId: string;
  sourcePort: string;
  kind: DataKind;
  payload: T;
  meta?: Record<string, unknown>;
}

export interface PluginCapabilities {
  webSerial?: boolean;
  sharedArrayBuffer?: 'required' | 'optional';
  webgl2?: boolean;
  webgpu?: boolean;
  offscreenCanvas?: boolean;
  wasm?: boolean;
}

export interface PluginDocExample {
  title: string;
  description: string;
  snippet?: string;
}

export interface PluginDocumentation {
  summary: string;
  usage: string;
  protocol?: string;
  examples?: readonly PluginDocExample[];
  notes?: readonly string[];
}

export interface PluginManifest {
  schemaVersion?: number;
  apiVersion?: number;
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  sdkVersion: string;
  runtime: RuntimeTarget;
  kind?: string;
  entry?: string;
  style?: string;
  assets?: readonly string[];
  capabilities?: PluginCapabilities;
  contributes?: {
    nodes?: readonly string[];
    widgets?: readonly string[];
    views?: readonly string[];
    themes?: readonly string[];
    shells?: readonly string[];
    slots?: readonly string[];
  };
  docs?: PluginDocumentation;
}

export interface WidgetMountProps<TConfig = Record<string, unknown>> {
  widgetId: string;
  nodeId: string;
  title: string;
  config: ReadonlySignal<TConfig>;
  updateConfig(patch: Partial<TConfig>): void;
  onPacket(portId: string, handler: (packet: DataPacket) => void): Disposable;
  emit(portId: string, kind: DataKind, payload: unknown, meta?: Record<string, unknown>): unknown;
  ctx: PluginContext;
}

export interface WidgetDefinition<TConfig = Record<string, unknown>> {
  type: string;
  title: string;
  description?: string;
  icon?: string;
  renderSurface: RenderSurface;
  ports: readonly PortSpec[];
  defaultConfig: TConfig;
  defaultSize?: { colSpan: number; rowSpan: number; heightPx?: number };
  mount(container: HTMLElement, props: WidgetMountProps<TConfig>): Disposable | void;
}

export interface NodeRuntimeStatus {
  state: 'idle' | 'running' | 'paused' | 'error';
  label?: string;
  detail?: string;
}

export interface NodeInstanceContext<TConfig = Record<string, unknown>> {
  nodeId: string;
  config: ReadonlySignal<TConfig>;
  sdk: PluginContext;
  updateConfig(patch: Partial<TConfig>): void;
  emit(
    portId: string,
    kind: DataKind,
    payload: unknown,
    meta?: Record<string, unknown>,
    originPacket?: DataPacket,
  ): unknown;
  setStatus(status: NodeRuntimeStatus): void;
}

export interface NodeInstance {
  onInput?(portId: string, packet: DataPacket): void;
  start?(): void | Promise<void>;
  stop?(): void | Promise<void>;
  invoke?(action: string, payload?: unknown): unknown | Promise<unknown>;
  dispose?(): void | Promise<void>;
}

export interface NodeDefinition<TConfig = Record<string, unknown>> {
  type: string;
  category: NodeCategory;
  title: string;
  description?: string;
  icon?: string;
  preferredRuntime?: RuntimeTarget;
  ports: readonly PortSpec[];
  defaultConfig: TConfig;
  createInstance(ctx: NodeInstanceContext<TConfig>): NodeInstance;
}

export interface UiService {
  readonly language: ReadonlySignal<string>;
  readonly availableLanguages: ReadonlySignal<readonly string[]>;
  setLanguage(lang: string): void;
  showToast(message: string, isError?: boolean): void;
  t(key: string, ...args: unknown[]): string;
}

export interface PluginContext {
  readonly pluginId: string;
  readonly ui: UiService;
  readonly flow: Record<string, unknown>;
  readonly plugins: Record<string, unknown>;
  readonly memory: Record<string, unknown>;
  readonly telemetry: Record<string, unknown>;
  readonly storage: Record<string, unknown>;
  registerNode<TConfig = Record<string, unknown>>(def: NodeDefinition<TConfig>): Disposable;
  registerWidget<TConfig = Record<string, unknown>>(def: WidgetDefinition<TConfig>): Disposable;
  registerI18n(lang: string, messages: Record<string, string | ((...args: unknown[]) => string)>): Disposable;
  executeCommand(commandId: string, args?: unknown): Promise<void>;
}

export interface PluginModule {
  manifest: PluginManifest;
  setup(ctx: PluginContext): void | Promise<void>;
  dispose?(): void | Promise<void>;
}

export function definePlugin(plugin: PluginModule): PluginModule {
  return plugin;
}

export declare function isEnglishLang(lang: string | undefined): boolean;
export declare function bytesToHex(bytes: Uint8Array): string;
export declare function decodeBytes(bytes: Uint8Array): string;
export declare function encodeText(text: string): Uint8Array;
export declare function parseHex(value: string): Uint8Array;
export declare function formatBytesPerSec(bps: number): string;
