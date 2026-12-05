import type { PluginManifest, PluginPermissions } from './manifest';

export type Disposer = () => void | Promise<void>;

export type PluginModule = {
  apply(ctx: PluginContext): void | Disposer | Promise<void | Disposer>;
};

export type Surface = {
  mount(target: HTMLElement, ctx: PluginContext): void | Disposer;
};

export type PluginLogger = {
  debug(...values: unknown[]): void;
  info(...values: unknown[]): void;
  warn(...values: unknown[]): void;
  error(...values: unknown[]): void;
};

export type PluginStorage = {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set<T = unknown>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
};

export type PluginAssets = {
  url(relativePath: string): string;
};

export type PluginContext = {
  readonly manifest: Readonly<PluginManifest>;
  readonly permissions: Readonly<PluginPermissions>;
  readonly signal: AbortSignal;
  readonly storage: PluginStorage;
  readonly assets: PluginAssets;
  readonly logger: PluginLogger;
  effect(dispose: Disposer): Disposer;
  provide<T>(name: string, value: T): void;
  get<T = unknown>(name: string): T;
  has(name: string): boolean;
  readonly [service: string]: unknown;
};

export type { PluginManifest } from './manifest';
