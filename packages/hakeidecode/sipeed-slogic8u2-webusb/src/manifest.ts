import type { PluginManifest } from '@hakei/sdk';

export const manifest: PluginManifest = {
  schemaVersion: 1,
  apiVersion: 1,
  id: 'driver.slogic8u2',
  name: 'Sipeed SLogic8 U2',
  version: '1.1.6',
  kind: 'driver',
  entry: 'slogic8u2.js',
  workerEntry: 'slogic8u2.js',
  inject: ['componentRegistry'],
  optional: [],
  provides: [],
  contracts: { componentRegistry: 1 },
  order: 30,
  description: 'Native WebUSB capture for the Sipeed SLogic8 U2 logic analyzer.',
};
