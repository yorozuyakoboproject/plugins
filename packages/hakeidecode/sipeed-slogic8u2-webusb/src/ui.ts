import { USB_PIDS, USB_VID } from './descriptor.js';
import type { UsbApi } from './transport.js';

export interface SlogicInitialization {
  readonly vendorId: number;
  readonly productId: number;
  readonly serialNumber?: string;
}

export async function authorize(_initialization?: unknown): Promise<unknown> {
  const usb = (globalThis.navigator as (Navigator & { usb?: UsbApi }) | undefined)?.usb;
  if (!usb) throw new Error('WebUSB is unavailable');
  const device = await usb.requestDevice({
    filters: USB_PIDS.map((productId) => ({ vendorId: USB_VID, productId })),
  });
  return {
    vendorId: device.vendorId,
    productId: device.productId,
    ...(device.serialNumber ? { serialNumber: device.serialNumber } : {}),
  } satisfies SlogicInitialization;
}
