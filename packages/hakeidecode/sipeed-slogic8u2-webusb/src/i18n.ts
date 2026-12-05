import type { ComponentMessages } from '@hakei/sdk';

export const messages = {
  en: {
    'driver.slogic8u2.name': 'Sipeed SLogic8 U2',
    'driver.slogic8u2.error.browser': 'WebUSB requires Google Chrome on HTTPS or localhost',
    'driver.slogic8u2.error.unavailable': 'No authorized Sipeed SLogic8 U2 device is connected',
    'driver.slogic8u2.error.ambiguous': 'Multiple authorized Sipeed SLogic8 U2 devices found',
    'driver.slogic8u2.error.disconnected': 'Connect the Sipeed SLogic8 U2 before capture',
    'driver.slogic8u2.error.channels': 'Select 1 to 8 logic channels and 0 analog channels',
    'driver.slogic8u2.error.transfer': 'USB transfer failed; capture stopped',
  },
  'zh-CN': {
    'driver.slogic8u2.name': '矽速 SLogic8 U2',
    'driver.slogic8u2.error.browser': 'WebUSB 需要在 HTTPS 或 localhost 下使用谷歌浏览器',
    'driver.slogic8u2.error.unavailable': '未找到已授权并连接的 SLogic8 U2 设备',
    'driver.slogic8u2.error.ambiguous': '发现多个已授权的 SLogic8 U2 设备',
    'driver.slogic8u2.error.disconnected': '请先连接 SLogic8 U2 再开始采集',
    'driver.slogic8u2.error.channels': '请选择 1 到 8 个逻辑通道且不选择模拟通道',
    'driver.slogic8u2.error.transfer': 'USB 传输失败，已停止采集',
  },
} as const satisfies ComponentMessages;
