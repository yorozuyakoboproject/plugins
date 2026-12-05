import type { PluginContext } from './types';

export type PluginHostSource = 'builtin' | 'installed';

export const PLUGIN_CONTEXT_SOURCE = Symbol.for('yorozuya.plugin.source');

export function pluginContextSource(context: PluginContext): PluginHostSource {
  return (
    (
      context as PluginContext & {
        [PLUGIN_CONTEXT_SOURCE]?: PluginHostSource;
      }
    )[PLUGIN_CONTEXT_SOURCE] ?? 'builtin'
  );
}
