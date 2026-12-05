import type { PluginContext, PluginModule, UiService } from '@yorozuyakobo/sdk';

export function apply(ctx: PluginContext): void {
  const ui = ctx.get<UiService>('ui');
  ctx.effect(
    ui.registerPage({
      id: 'example.yorozuya-tool.page',
      path: '/example-tool',
      title: 'Example Tool',
      order: 200,
      surface: {
        mount(target) {
          const el = document.createElement('div');
          el.className = 'yk-example-page';
          el.textContent = 'Hello from YorozuyaKobo plugin template!';
          target.append(el);
          return () => el.remove();
        },
      },
    }),
  );
}

const plugin: PluginModule = { apply };
export default plugin;
