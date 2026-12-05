import type { PluginContext } from './types';

export const SCOPED_SERVICE = Symbol.for('yorozuya.plugin.scoped-service');

export type ScopedService<T> = T & {
  [SCOPED_SERVICE](owner: PluginContext): T;
};

export function isScopedService<T>(value: T): value is ScopedService<T> {
  if (!value || (typeof value !== 'object' && typeof value !== 'function')) return false;
  return typeof (value as Record<PropertyKey, unknown>)[SCOPED_SERVICE] === 'function';
}
