import { getContext, mount, setContext, unmount, type Component } from 'svelte';
import { readable, type Readable } from 'svelte/store';
import type { ReactivityService } from './services';
import type { PluginContext, Surface } from './types';

const PLUGIN_CONTEXT = Symbol('yorozuya.plugin-context');

export function providePluginContext(ctx: PluginContext): void {
  setContext(PLUGIN_CONTEXT, ctx);
}

export function usePluginContext(): PluginContext {
  const ctx = getContext<PluginContext | undefined>(PLUGIN_CONTEXT);
  if (!ctx) throw new Error('Plugin Svelte surface is missing its plugin context.');
  return ctx;
}

export function useService<T>(ctx: PluginContext, name: string): T {
  return ctx.get<T>(name);
}

export function observe<T>(ctx: PluginContext, read: () => T): Readable<T> {
  const reactivity = ctx.get<ReactivityService>('reactivity');
  return readable(read(), (set) => {
    const dispose = reactivity.watch(read, set);
    return () => {
      void dispose();
    };
  });
}

export function componentSurface<Props extends Record<string, unknown>>(
  component: Component<Props>,
  buildProps?: (ctx: PluginContext) => Record<string, unknown>,
): Surface {
  return {
    mount(target, ctx) {
      const instance = mount(component, {
        target,
        props: {
          ...(buildProps?.(ctx) ?? {}),
          pluginContext: ctx,
        } as unknown as Props,
      });
      return () => unmount(instance);
    },
  };
}
