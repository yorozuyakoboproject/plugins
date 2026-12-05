export type DeviceId = {
  vendorId: number;
  productId: number;
  serialNumber?: string;
  transport?: 'native' | 'webusb';
};
export type UsbStatus = 'ok' | 'stall' | 'babble';
export type UsbIn = { status: UsbStatus; data?: DataView };
export type UsbOut = { status: UsbStatus; bytesWritten: number };
export type UsbSetup = {
  requestType: 'vendor';
  recipient: 'device';
  request: number;
  value: number;
  index: number;
};

export type DeviceInfo = DeviceId & {
  product: string;
  speed: string;
  protocol: number;
  fwVersion: number;
  maxPacket: number;
  maxBurst: number;
  v5fAlive: boolean;
  v3fClockHz: number;
  v5fClockHz: number;
  uptimeMs: number;
  chainBytes: number;
};

export type DeviceStats = {
  sinkBytes: bigint;
  sourceBytes: bigint;
  loopBytes: bigint;
  sinkXfers: number;
  sourceXfers: number;
  loopXfers: number;
  linkResets: number;
  hsFallbacks: number;
  v5fHeartbeat: number;
  v5fPingEcho: number;
  vccMv: number;
  temperatureC: number;
};

export type ModeStatus = { active: number; requested: number; pending: boolean; error: number };

export type Config = {
  version: number;
  length: number;
  iapSource: number;
  logEnabled: number;
  logLevel: number;
  logPorts: number;
  uartBaud: number;
  generation: number;
  adcRate: number;
  currentChannel: number;
  boardMode: number;
  boardVariant: number;
  currentBoard?: number;
};

export type BootInfo = {
  formatVersion: number;
  flags: number;
  bootFlagAddr: number;
  v3fOffset: number;
  v5fOffset: number;
  activeSlot: number;
};

export type Options = {
  direction: 'upload' | 'download' | 'loopback';
  blockBytes: number;
  depth: number;
  durationMs: number;
};

export type Progress = {
  bytes: number;
  transfers: number;
  elapsedMs: number;
  rate: number;
  average: number;
  errors?: number;
  rttUs?: number;
  rttAvgUs?: number;
  rttMinUs?: number;
  rttMaxUs?: number;
};

export type Result = Progress &
  Options & {
    reason: 'finished' | 'stopped' | 'error';
    message?: string;
    deviceBytes?: number;
    deviceDelta?: { sink_bytes: number; source_bytes: number; loop_bytes: number };
  };

export type DiagnosticResource = {
  idType: number;
  idInstance: number;
  idChannel: number;
  function: number;
  pinType: number;
  pinInstance: number;
  pinChannel: number;
  conflictDomain: number;
  conflictMode: number;
  externalId: number;
  ownerId: number;
  claimed: boolean;
  ownershipPolicy: number;
  capabilityName: string;
  ownerDescription: string;
};

export type DiagnosticSummary = {
  formatVersion: number;
  totalBytes: number;
  generation: number;
  cores: {
    name: string;
    generation: number;
    valid: boolean;
    tickCount: number;
    tickHz: number;
    schedulerState: number;
    taskCount: number;
    tasks: {
      name: string;
      taskNumber: number;
      state: number;
      currentPriority: number;
      basePriority: number;
      stackCapacity: number;
      stackHighWater: number;
      stackUsed: number;
      runtime: number;
    }[];
  }[];
  resources: {
    generation: number;
    initialized: boolean;
    claimCount: number;
    capabilityCount: number;
    claims: DiagnosticResource[];
    capabilities: DiagnosticResource[];
  };
};

export type LogEntry = { timestamp: number; text: string; source: 'device' | 'worker' };

export type ToWorker = (
  | { type: 'connect'; id: DeviceId }
  | { type: 'enterBoot' }
  | { type: 'reboot'; target: 'app' | 'loader' }
  | { type: 'trySs' }
  | { type: 'disconnect' }
  | { type: 'start'; options: Options }
  | { type: 'stop' }
  | { type: 'refresh' }
  | { type: 'uhsif'; operation: 8 | 9 | 10; pinMask?: number; adc1Mask?: number; hsadcMask?: number }
  | { type: 'capability'; payload: number[] }
  | { type: 'getConfig' }
  | { type: 'setConfig'; config: Config }
  | { type: 'getBootInfo' }
  | { type: 'getDiagnostics'; refreshTasks?: boolean }
  | { type: 'ping'; token?: number }
  | { type: 'resetStats' }
  | { type: 'update'; image: ArrayBuffer }
) & { requestId?: number };

export type FromWorker =
  | { type: 'connected'; info: DeviceInfo; stats?: DeviceStats; mode?: ModeStatus }
  | {
      type: 'state';
      info?: DeviceInfo;
      stats?: DeviceStats;
      mode?: ModeStatus;
      config?: Config;
      bootInfo?: BootInfo;
      uhsif?: UhsifStatus;
    }
  | { type: 'disconnected' }
  | { type: 'progress'; progress: Progress }
  | { type: 'updateProgress'; done: number; total: number }
  | { type: 'done'; result: Result }
  | { type: 'log'; entry: LogEntry }
  | { type: 'reply'; request: ToWorker['type']; requestId?: number; value?: unknown }
  | { type: 'error'; message: string; requestId?: number; transient?: boolean };

export type UhsifStatus = {
  operation: number;
  error: number;
  conflict: number;
  initialized: boolean;
  capture: number;
  changed: boolean;
  port: number;
  pin: number;
  owner: number;
  dataOwner: number;
  pinMask?: number;
  adc1Mask?: number;
  hsadcMask?: number;
};

export type UsbSpeed = 'low' | 'full' | 'high' | 'super' | 'unknown';

export type DeviceSummary = {
  id: string;
  vid: number;
  pid: number;
  manufacturer?: string;
  product?: string;
  serial?: string;
  speed?: UsbSpeed;
  bus: string;
  address: number;
  port_chain: number[];
  class: number;
  subclass: number;
  protocol: number;
  usb_version: string;
  driver?: string;
  is_h417: boolean;
};

export type DescField = { name: string; value: string; raw?: string };

export type DescNode = {
  kind: string;
  title: string;
  fields: DescField[];
  raw_hex: string;
  children: DescNode[];
};

export type DeviceDetail = DeviceSummary & {
  open_error?: string;
  descriptors: DescNode[];
  strings: { index: number; value: string }[];
  msos20?: DescNode;
};

export type H417Config = {
  version: number;
  length: number;
  iap_source: number;
  log_enabled: number;
  log_level: number;
  log_ports: number;
  uart_baud: number;
  generation: number;
  adc_rate: number;
  current_channel: number;
  board_mode: number;
  board_variant: number;
  current_board?: number;
};

export type H417BootInfo = {
  format_version: number;
  flags: number;
  boot_flag_addr: number;
  v3f_offset: number;
  v5f_offset: number;
  active_slot: number;
};

export type H417Info = {
  proto_version: number;
  fw_version: string;
  speed: UsbSpeed;
  max_packet: number;
  max_burst: number;
  v5f_alive: boolean;
  v3f_clock_hz: number;
  v5f_clock_hz: number;
  uptime_ms: number;
  max_transfer: { data_out: number; data_in: number; known: boolean };
};

export type H417Stats = {
  sink_bytes: number;
  source_bytes: number;
  loop_bytes: number;
  sink_xfers: number;
  source_xfers: number;
  loop_xfers: number;
  link_resets: number;
  hs_fallbacks: number;
  v5f_heartbeat: number;
  v5f_ping_echo: number;
  vcc_mv: number;
  temperature_c: number;
};

export type H417Status = {
  session_id: number;
  loader: boolean;
  connected: boolean;
  busy: boolean;
  mode?: { active: number; requested: number; pending: boolean; error: number };
  observed_at_ms: number;
  error?: string;
  info?: H417Info;
  stats?: H417Stats;
};

export type LogMessage = { type: 'log'; seq: number; session?: number; text: string; time_ms: number };
export type BenchTest = 'usb_up' | 'usb_down' | 'usb_loop';

export type BenchResult = {
  id?: number;
  test: string;
  label: string;
  frame: number;
  depth: number;
  durationMs: number;
  elapsed_ms: number;
  browser_bytes: number;
  browser_avg_bps: number;
  errors: number;
  rtt_us_avg?: number;
  rtt_us_min?: number;
  rtt_us_max?: number;
  device?: { sink_bytes: number; source_bytes: number; loop_bytes: number };
  reason: 'finished' | 'stopped' | 'error' | 'interrupted';
  message?: string;
  at: number;
};

export type BenchRunOptions = {
  test: BenchTest;
  label: string;
  frame: number;
  depth: number;
  durationMs: number;
};
