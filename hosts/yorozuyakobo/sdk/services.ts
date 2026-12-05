import type { Readable } from 'svelte/store';
import type { AdcStatus } from './adc';
import type {
  BenchResult,
  BenchRunOptions,
  BootInfo,
  Config,
  DeviceDetail,
  DeviceInfo,
  DeviceStats,
  DeviceSummary,
  DiagnosticSummary,
  FromWorker,
  H417BootInfo,
  H417Config,
  H417Status,
  LogMessage,
  ModeStatus,
  Options,
  Progress,
  Result,
  ToWorker,
  UhsifStatus,
} from './lib-types';
import type { PluginChangeOptions, PluginInfo, PluginInstallOutcome } from './manifest';
import type { Disposer, PluginContext, Surface } from './types';

export type Theme = 'light' | 'dark' | 'system';
export type Language = 'zh' | 'en';
export type MessageKind = 'info' | 'success' | 'warning' | 'error';

export type AppMessage = {
  id: number;
  kind: MessageKind;
  text: string;
};

export type EventBus = {
  on<T = unknown>(name: string, handler: (payload: T) => void): Disposer;
  emit<T = unknown>(name: string, payload: T): void;
};

export type ReactivityService = {
  watch<T>(read: () => T, notify: (snapshot: T) => void): Disposer;
};

export type PreferencesService = {
  readonly theme: Theme;
  readonly language: Language;
  readonly localeTag: string;
  setTheme(theme: Theme): void;
  setLanguage(language: Language): void;
};

export type I18nService = {
  readonly language: Language;
  t(value: unknown): string;
  formatList(values: string[]): string;
  register(dictionary: Readonly<Record<string, string>>): Disposer;
};

export type MessageOptions = {
  durationMs?: number;
  record?: boolean;
};

export type MessagesService = {
  readonly items: readonly AppMessage[];
  show(kind: MessageKind, text: string, options?: number | MessageOptions): void;
  failure(text: string, options?: MessageOptions): void;
  dismiss(id: number): void;
};

export type RouteDefinition = {
  id: string;
  path: string;
  title: string;
  icon?: string;
  description?: string;
  navigation?: { group: string; order?: number };
  order?: number;
  surface?: Surface;
};

export type RegisteredRoute = RouteDefinition & {
  ownerId: string;
  href: string;
};

export type RouterService = {
  readonly routes: readonly RegisteredRoute[];
  readonly current: RegisteredRoute | undefined;
  readonly hash: string;
  readonly path: string;
  registerRoute(route: Omit<RouteDefinition, 'surface'>): Disposer;
  navigate(target: string): void;
  href(idOrPath: string): string;
  sync(): void;
};

export const SLOT_NAMES = [
  'nav.tabs',
  'main.page',
  'header.status',
  'header.actions',
  'overlay.panels',
  'settings.sections',
] as const;

export type SlotName = (typeof SLOT_NAMES)[number];

export type SlotEntry = {
  id: string;
  ownerId: string;
  slot: SlotName;
  order: number;
  surface: Surface;
};

export type SlotsService = {
  register(slot: SlotName, surface: Surface, options?: { id?: string; order?: number }): Disposer;
  entries(slot: SlotName): readonly SlotEntry[];
};

export type PageDefinition = RouteDefinition & {
  surface: Surface;
};

export type UiCommand = {
  id: string;
  title: string;
  description?: string;
  order?: number;
  run(): void | Promise<void>;
};

export type UiService = {
  readonly commands: readonly UiCommand[];
  registerPage(page: PageDefinition): Disposer;
  registerHeaderStatus(surface: Surface, options?: { id?: string; order?: number }): Disposer;
  registerHeaderAction(surface: Surface, options?: { id?: string; order?: number }): Disposer;
  registerPanel(surface: Surface, options?: { id?: string; order?: number }): Disposer;
  registerSettingsSection(surface: Surface, options?: { id?: string; order?: number }): Disposer;
  registerCommand(command: UiCommand): Disposer;
};

export type UiRendererService = {
  registerShell(surface: Surface, context: PluginContext): Disposer;
  attach(target: HTMLElement): void;
  detach(): void;
};

export type DiagnosticsState = {
  snapshot: DiagnosticSummary | null;
  updatedAt: number;
  tasksUpdatedAt: number;
  now: number;
  connected: boolean;
  loader: boolean;
  loading: boolean;
  tasksLoading: boolean;
  error: string | null;
};

export type DiagnosticsService = Readable<DiagnosticsState> & {
  refresh(): Promise<void>;
  refreshTasks(): Promise<void>;
  setConnection(connected: boolean, loader: boolean, id?: number): void;
  acquire(): Disposer;
  dispose(): void;
};

export type DeviceApi = {
  listDevices(): Promise<DeviceSummary[]>;
  device(id: string): Promise<DeviceDetail>;
  h417Config(): Promise<H417Config>;
  setH417Config(config: H417Config): Promise<H417Config>;
  h417BootInfo(): Promise<H417BootInfo>;
  updateH417(image: ArrayBuffer): Promise<{ v3f_length: number; v5f_length: number }>;
  resetStats(): Promise<void>;
  trySs(): Promise<{ ok: boolean; speed: string }>;
  ping(token?: number): Promise<{ ok: boolean; echo: number; latency_us: number }>;
  getConfig(): Promise<Config>;
  setConfig(config: Config): Promise<Config>;
  getBootInfo(): Promise<BootInfo>;
  getDiagnostics(refreshTasks?: boolean): Promise<DiagnosticSummary>;
  manageUhsif(operation: 8 | 9 | 10, pinMask?: number, adc1Mask?: number, hsadcMask?: number): Promise<UhsifStatus>;
};

export type DeviceState = {
  ready: boolean;
  supported: boolean;
  connecting: boolean;
  updating: boolean;
  restarting: 'app' | 'loader' | null;
  updatePercent: number;
  failure: string;
  info?: DeviceInfo;
  stats?: DeviceStats;
  config?: Config;
  boot?: BootInfo;
  mode?: ModeStatus;
  uhsif?: UhsifStatus;
  session: number;
  activeRequests: number;
  testing: boolean;
  refreshSeq: number;
};

export type DeviceService = {
  readonly state: DeviceState;
  readonly api: DeviceApi;
  readonly status: H417Status;
  readonly busy: boolean;
  readonly transientBusy: boolean;
  readonly loader: boolean;
  readonly protocolOk: boolean;
  readonly connectedDeviceId: string | undefined;
  readonly supported: boolean;
  connect(): Promise<void>;
  connectAuthorized(): Promise<void>;
  disconnect(): Promise<void>;
  restart(target: 'app' | 'loader'): Promise<void>;
  refresh(): Promise<void>;
  refreshConnected(): Promise<void>;
  run(options: Options, report: (value: Progress) => void): Promise<Result>;
  stop(): void;
  manageUhsif(
    operation: 8 | 9 | 10,
    pinMask?: number,
    adc1Mask?: number,
    hsadcMask?: number,
  ): Promise<UhsifStatus | undefined>;
  request<T = unknown>(message: ToWorker, transfer?: Transferable[], background?: boolean): Promise<T>;
};

export type TransportService = {
  request<T = unknown>(message: ToWorker, transfer?: Transferable[]): Promise<T>;
};

export type AdcService = {
  readonly state: {
    status: AdcStatus | null;
    session: number;
    connected: boolean;
    paused: boolean;
    pending: boolean;
    error: string;
  };
  refresh(): Promise<void>;
  open(config: { pins: string[]; hz: number }): Promise<import('./hardware').AdcInputHandle>;
};

export type BenchService = {
  readonly state: {
    running: boolean;
    current: BenchRunOptions | null;
    started: { frame: number } | null;
    elapsed_ms: number;
    browser_bytes: number;
    browser_rate_bps: number;
    browser_avg_bps: number;
    errors: number;
    frames: number;
    rtt_us?: number;
    rtt_us_avg?: number;
    rtt_us_min?: number;
    rtt_us_max?: number;
    points: { t_ms: number; rate_bps: number }[];
    last: BenchResult | null;
    history: BenchResult[];
    queueProgress: string | null;
  };
  start(options: BenchRunOptions): void;
  runAll(list: BenchRunOptions[]): void;
  stop(): void;
  clearHistory(): void;
};

export type StoredLog = LogMessage & {
  id?: number;
  source?: 'web' | 'device' | 'usb';
};

export type LogViewService = {
  readonly state: {
    lines: StoredLog[];
    pendingLines: StoredLog[];
    paused: boolean;
    autoScroll: boolean;
    clearing: boolean;
  };
  readonly loaded: boolean;
  receive(line: StoredLog): boolean;
  restore(lines: StoredLog[]): void;
  togglePaused(): void;
  clear(): void;
  readonly deviceLogs: { frames: number; bytes: number; lastAt: number };
};

export type BoardService = {
  loadConfig(): Promise<H417Config>;
  saveConfig(config: H417Config): Promise<H417Config>;
  loadBootInfo(): Promise<H417BootInfo>;
  updateFirmware(
    image: ArrayBuffer,
    onProgress?: (done: number, total: number) => void,
  ): Promise<{ v3f_length: number; v5f_length: number }>;
  loadLogConfig(): Promise<H417Config>;
  enableUsbLogs(): Promise<H417Config>;
};

export type CommandDefinition = {
  id: string;
  title: string;
  description?: string;
  order?: number;
  run(): void | Promise<void>;
};

export type CommandsService = {
  readonly items: readonly CommandDefinition[];
  register(command: CommandDefinition): Disposer;
  run(id: string): Promise<void>;
};

export type IoPanelService = {
  readonly previewPin: string | null;
  preview(pin: string | null): void;
};

export type PluginControlService = {
  readonly plugins: readonly PluginInfo[];
  readonly lastError: string;
  readonly bindings: readonly import('./manifest').ServiceBinding[];
  selectProvider(service: string, id: string): Promise<void>;
  restoreDefaults(): Promise<void>;
  setPermissions(id: string, granted: import('./manifest').PluginPermissions): Promise<void>;
  enable(id: string): Promise<void>;
  disable(id: string): Promise<void>;
  retry(id: string): Promise<void>;
  uninstall(id: string): Promise<void>;
  installUrl(url: string, options?: PluginChangeOptions): Promise<PluginInstallOutcome>;
  installZip(data: Uint8Array, name?: string, options?: PluginChangeOptions): Promise<PluginInstallOutcome>;
  update(id: string, options?: PluginChangeOptions): Promise<PluginInstallOutcome>;
};

export type ServiceMap = {
  hardware: import('./hardware').HardwareService;
  spi: import('./hardware').SpiService;
  pwm: import('./hardware').PwmService;
  dac: import('./hardware').DacService;
  gpio: import('./hardware').GpioService;
  i2c: import('./i2c').I2cService;
  reactivity: ReactivityService;
  events: EventBus;
  preferences: PreferencesService;
  i18n: I18nService;
  messages: MessagesService;
  router: RouterService;
  slots: SlotsService;
  ui: UiService;
  uiRenderer: UiRendererService;
  pluginControl: PluginControlService;
  device: DeviceService;
  transport: TransportService;
  diagnostics: DiagnosticsService;
  adc: AdcService;
  bench: BenchService;
  logs: LogViewService;
  board: BoardService;
  commands: CommandsService;
  ioPanel: IoPanelService;
};

export type ServiceName = keyof ServiceMap;

export type WorkerMessage = ToWorker | FromWorker;

export type HostControlService = PluginControlService & {
  subscribe(listener: () => void): Disposer;
};
