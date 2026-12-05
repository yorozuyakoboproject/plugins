export type ScopeSelector<T extends string | number> = '*' | readonly T[];

export type CapabilityGrant = {
  readonly hardware?: string;
  readonly instances?: ScopeSelector<number>;
  readonly pins?: ScopeSelector<string>;
  readonly addresses?: ScopeSelector<number>;
  readonly modes?: ScopeSelector<string>;
};

export type PluginPermissions = {
  readonly device?: boolean;
  readonly transport?: boolean;
  readonly managePlugins?: boolean;
  readonly capabilities?: Readonly<Record<string, CapabilityGrant>>;
};

export type PluginManifest = {
  schemaVersion: 2;
  apiVersion: 2;
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  homepage?: string;
  icon?: string;
  order?: number;
  entry: string;
  style?: string;
  assets?: string[];
  inject: string[];
  provides: string[];
  contracts: Record<string, number>;
  permissions?: PluginPermissions;
  optional?: string[];
};

export type PluginSource = 'builtin' | 'installed';

export type PluginState = 'discovered' | 'loading' | 'active' | 'disabled' | 'blocked' | 'error' | 'unloading';

export type PluginInfo = {
  manifest: Readonly<PluginManifest>;
  source: PluginSource;
  state: PluginState;
  overridden: boolean;
  granted: PluginPermissions;
  enabled: boolean;
  order: number;
  message?: string;
  installedAt?: number;
  updatedAt?: number;
  sourceUrl?: string;
};

export type PluginInstallResult = {
  id: string;
  version: string;
  updated: boolean;
};

export type PluginReplacePreview = {
  id: string;
  name: string;
  currentVersion: string;
  nextVersion: string;
  permissions: PluginPermissions;
  contracts: { current: Record<string, number>; next: Record<string, number> };
  inject: { added: string[]; removed: string[] };
  provides: { added: string[]; removed: string[] };
};

export type PluginChangeOptions = {
  confirmReplace?: (preview: PluginReplacePreview) => boolean | Promise<boolean>;
  expectedHashes?: Readonly<Record<string, string>>;
};

export type PluginInstallOutcome = PluginInstallResult | null;

export type ServiceBinding = {
  name: string;
  provider?: string;
  candidates: { id: string; version: number; enabled: boolean }[];
};
