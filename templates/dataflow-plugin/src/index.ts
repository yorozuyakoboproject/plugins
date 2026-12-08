import { definePlugin, type ColumnarBlock, type PluginContext } from '@workbench/sdk';

export default definePlugin({
  manifest: {
    id: 'ext.example.dataflow-widget',
    name: 'Example DataFlow Widget',
    version: '1.0.0',
    description: 'Minimal YorozuyaKobo DataFlow widget plugin template.',
    sdkVersion: '^1.0.0',
    runtime: 'main',
    contributes: { widgets: ['example-dataflow-widget'] },
    docs: {
      summary: 'Minimal template demonstrating how to receive multi-channel blocks in a custom DataFlow widget.',
      usage:
        '### Usage\n1. Add **Example DataFlow Widget** from the canvas toolbar.\n2. Wire any channels output into its `in` port.',
    },
  },
  setup(ctx: PluginContext) {
    ctx.registerWidget({
      type: 'example-dataflow-widget',
      title: 'Example DataFlow Widget',
      renderSurface: 'dom',
      ports: [
        {
          id: 'in',
          label: 'Channels IN',
          description: 'Consumes multi-channel columnar float blocks.',
          direction: 'in',
          kinds: ['channels'],
        },
      ],
      defaultConfig: {},
      defaultSize: { colSpan: 4, rowSpan: 1, heightPx: 260 },
      mount(container, props) {
        const root = document.createElement('div');
        root.className = 'df-example-widget';
        const readout = document.createElement('strong');
        readout.className = 'wb-mono';
        readout.textContent = 'Waiting for channel data…';
        root.append(readout);
        container.replaceChildren(root);

        const unsub = props.onPacket('in', (pkt) => {
          const blk = pkt.payload as ColumnarBlock | null;
          if (!blk || !blk.sampleCount || !blk.columns.length) return;
          const last = blk.sampleCount - 1;
          readout.textContent = blk.channelIds
            .map((ch, idx) => `${ch}: ${blk.columns[idx]?.[last]?.toFixed(3) ?? '--'}`)
            .join(' | ');
        });
        return () => {
          unsub();
          container.replaceChildren();
        };
      },
    });
  },
});
