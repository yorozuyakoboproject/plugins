import { definePlugin, isEnglishLang, type ColumnarBlock, type PluginContext } from '@workbench/sdk';

interface ChannelStat {
  id: string;
  last: number;
  min: number;
  max: number;
}

export default definePlugin({
  manifest: {
    id: 'official.dataflow.numeric-gauge',
    name: 'Multi-Channel Numeric Gauge',
    version: '1.0.0',
    description: 'Live multi-channel numeric readout card with per-channel min/max peak tracking and bilingual UI.',
    sdkVersion: '^1.0.0',
    runtime: 'main',
    contributes: { widgets: ['official-numeric-gauge'] },
    capabilities: { sharedArrayBuffer: 'optional' },
    docs: {
      summary: 'Real-time multi-channel numeric readout widget with per-channel min/max peak tracking.',
      usage:
        '### Quick Start\n1. Add **Numeric Gauge** from the canvas widget dropdown.\n2. Open the card routing menu (`⇄`) or wire any `channels` output (Binary Frame Codec, CSV Codec, Virtual Signal Source, or System Telemetry) into `in`.\n3. Click **Reset Peaks** anytime to clear recorded min/max envelopes.',
      examples: [
        {
          title: 'Monitor System Telemetry as Gauges',
          description:
            'Wire `System Telemetry.Metrics Channels` into `Numeric Gauge.in` to view live FPS, frame time, throughput, drops, and heap MB.',
        },
      ],
      notes: ['DOM updates are throttled to ~10 Hz while peak min/max scanning covers every incoming sample.'],
    },
  },
  setup(ctx: PluginContext) {
    ctx.registerI18n('zh-CN', {
      'pluginName.official.dataflow.numeric-gauge': '多通道数字仪表卡',
      'pluginSummary.official.dataflow.numeric-gauge':
        '实时多通道数字仪表控件，支持逐通道当前值、最小/最大峰值追踪与一键清零。',
      'widgetDef.official-numeric-gauge': '多通道数字仪表卡',
      'nodeDef.widget.official-numeric-gauge': '多通道数字仪表卡',
      'text.多通道数字仪表卡': '多通道数字仪表卡',
      'text.Multi-Channel Numeric Gauge': '多通道数字仪表卡',
      'port.widget.official-numeric-gauge.in': '多通道输入',
      'portDesc.widget.official-numeric-gauge.in': '接收多通道浮点列式数据块并实时更新数值与峰值。',
    });
    ctx.registerI18n('en-US', {
      'pluginName.official.dataflow.numeric-gauge': 'Multi-Channel Numeric Gauge',
      'pluginSummary.official.dataflow.numeric-gauge':
        'Real-time multi-channel numeric readout widget with per-channel min/max peak tracking and reset.',
      'widgetDef.official-numeric-gauge': 'Multi-Channel Numeric Gauge',
      'nodeDef.widget.official-numeric-gauge': 'Multi-Channel Numeric Gauge',
      'text.多通道数字仪表卡': 'Multi-Channel Numeric Gauge',
      'text.Multi-Channel Numeric Gauge': 'Multi-Channel Numeric Gauge',
      'port.widget.official-numeric-gauge.in': 'Channels IN',
      'portDesc.widget.official-numeric-gauge.in':
        'Consumes multi-channel columnar float blocks and tracks live peaks.',
    });

    ctx.registerWidget({
      type: 'official-numeric-gauge',
      title: '多通道数字仪表卡',
      renderSurface: 'dom',
      ports: [
        {
          id: 'in',
          label: '多通道输入',
          description: '接收多通道浮点列式数据块并实时更新数值与峰值。',
          direction: 'in',
          kinds: ['channels'],
        },
      ],
      defaultConfig: {},
      defaultSize: { colSpan: 4, rowSpan: 1, heightPx: 300 },
      mount(container, props) {
        const root = document.createElement('div');
        root.className = 'df-gauge-root';

        const bar = document.createElement('div');
        bar.className = 'df-gauge-bar';
        const statusEl = document.createElement('span');
        statusEl.className = 'wb-muted wb-mono';
        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'wb-btn-ghost';
        bar.append(statusEl, resetBtn);

        const grid = document.createElement('div');
        grid.className = 'df-gauge-grid';
        root.append(bar, grid);
        container.replaceChildren(root);

        const stats = new Map<string, ChannelStat>();
        let sampleTotal = 0;
        let dirty = true;
        let lastRender = 0;
        let rafId = 0;

        const render = () => {
          const en = isEnglishLang(props.ctx.ui.language());
          resetBtn.textContent = en ? 'Reset Peaks' : '重置峰值';
          statusEl.textContent =
            sampleTotal > 0
              ? en
                ? `${stats.size} ch · ${sampleTotal.toLocaleString()} pts`
                : `${stats.size} 通道 · ${sampleTotal.toLocaleString()} 点`
              : en
                ? 'Waiting for channels…'
                : '等待通道数据…';

          grid.replaceChildren();
          for (const item of stats.values()) {
            const tile = document.createElement('div');
            tile.className = 'df-gauge-tile';

            const chEl = document.createElement('small');
            chEl.className = 'df-gauge-ch';
            chEl.textContent = item.id;

            const valEl = document.createElement('strong');
            valEl.className = 'df-gauge-val';
            valEl.textContent = Number.isFinite(item.last) ? item.last.toFixed(3) : '--';

            const mmEl = document.createElement('span');
            mmEl.className = 'df-gauge-minmax';
            mmEl.textContent =
              Number.isFinite(item.min) && Number.isFinite(item.max)
                ? `min ${item.min.toFixed(2)} · max ${item.max.toFixed(2)}`
                : '--';

            tile.append(chEl, valEl, mmEl);
            grid.append(tile);
          }
          dirty = false;
        };

        const tick = () => {
          rafId = requestAnimationFrame(tick);
          const now = performance.now();
          if (dirty && now - lastRender >= 100) {
            lastRender = now;
            render();
          }
        };

        resetBtn.addEventListener('click', () => {
          stats.clear();
          sampleTotal = 0;
          dirty = true;
          render();
        });

        const unsubPacket = props.onPacket('in', (pkt) => {
          const blk = pkt.payload as ColumnarBlock | null;
          if (!blk || !blk.sampleCount || !Array.isArray(blk.channelIds)) return;
          sampleTotal += blk.sampleCount;
          for (let c = 0; c < blk.channelIds.length; c += 1) {
            const col = blk.columns[c];
            if (!col || col.length === 0) continue;
            const id = blk.channelIds[c];
            let entry = stats.get(id);
            if (!entry) {
              entry = { id, last: Number.NaN, min: Infinity, max: -Infinity };
              stats.set(id, entry);
            }
            for (let i = 0; i < blk.sampleCount; i += 1) {
              const v = col[i];
              if (!Number.isFinite(v)) continue;
              if (v < entry.min) entry.min = v;
              if (v > entry.max) entry.max = v;
              entry.last = v;
            }
          }
          dirty = true;
        });

        const unsubLang = props.ctx.ui.language.subscribe(() => render());
        render();
        rafId = requestAnimationFrame(tick);

        return () => {
          cancelAnimationFrame(rafId);
          unsubPacket();
          unsubLang();
          container.replaceChildren();
        };
      },
    });
  },
});
