import type { Disposer, PluginContext, PluginModule, Surface } from './types';

export function definePlugin(module: PluginModule): PluginModule {
  return module;
}

export function defineSurface(mount: (target: HTMLElement, ctx: PluginContext) => void | Disposer): Surface {
  return { mount };
}
