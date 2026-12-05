export type I2cRoute = {
  id: number;
  instance: number;
  signal: 'scl' | 'sda';
  pin: string;
  af: number;
};

export type I2cCapabilities = {
  version: number;
  maxMessages: number;
  queueDepth: number;
  maxBytes: number;
  routes: I2cRoute[];
};

export type I2cConfig = {
  instance: number;
  scl: string;
  sda: string;
  frequency: number;
  backend?: 'auto' | 'interrupt' | 'dma';
};

export type I2cMessage = { write: Uint8Array; stop?: boolean } | { read: number; stop?: boolean };
export type I2cResult = { requestId: number; data: Uint8Array; backend: 'interrupt' | 'dma' };
export type I2cRequest = { id: number; done: Promise<I2cResult>; cancel(): Promise<void> };

export type I2cHandle = {
  readonly config: Readonly<I2cConfig>;
  readonly backend: 'interrupt' | 'dma';
  submit(address: number, messages: readonly I2cMessage[], timeoutMs?: number): Promise<I2cRequest>;
  close(): Promise<void>;
};

export type I2cService = {
  discover(): Promise<I2cCapabilities>;
  open(config: I2cConfig): Promise<I2cHandle>;
};
