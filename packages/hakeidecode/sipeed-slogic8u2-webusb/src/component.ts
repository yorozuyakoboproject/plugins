import type { DriverDefinition } from '@hakei/sdk';
import { descriptor } from './descriptor.js';
import { messages } from './i18n.js';
import { authorize } from './ui.js';

export const component = {
  descriptor,
  messages,
  connection: { autoRestore: true, authorize },
} satisfies DriverDefinition;
