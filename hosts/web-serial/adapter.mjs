export const hostId = 'web-serial';

export async function build() {
  throw new Error('web-serial host adapter is currently planned and does not accept plugin builds yet.');
}

export async function verifyPackage() {
  throw new Error('web-serial host adapter is currently planned and does not accept packages yet.');
}

export function extractHostMeta({ manifest }) {
  return {
    kind: typeof manifest?.kind === 'string' ? manifest.kind : 'tool',
    apiVersion: Number(manifest?.apiVersion ?? 1),
    manifestSchemaVersion: Number(manifest?.schemaVersion ?? 1),
    hostMeta: {},
  };
}
