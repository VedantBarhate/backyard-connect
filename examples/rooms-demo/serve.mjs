import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { createBackend, createGuestTokenKey, createPassphraseVerifier } from '@backyard-connect/core/server';
import { createMemoryStore } from '@backyard-connect/memory';
import { createRoomsHandler } from '@backyard-connect/rooms/server';
import { roomAssets } from './build.mjs';
import { openDemoHost } from './host.mjs';

export async function serveRoomsDemo({ passphrase, port = 0, policy, store, now = Date.now } = {}) {
  const [ownerPassphraseVerifier, assets] = await Promise.all([createPassphraseVerifier(passphrase), roomAssets()]);
  const memory = store ? undefined : createMemoryStore(now);
  const storage = store ?? memory;
  const backend = createBackend({ store: storage, ownerPassphraseVerifier, guestTokenKey: createGuestTokenKey(), policy, now });
  let host;
  try {
    host = await openDemoHost(port);
    const handler = createRoomsHandler({ backend, store: storage, origin: host.url, now, httpsRelay: true, rateLimitSubject: host.rateLimitSubject });
    host.install({ assets, routes: new Map([['/api/rooms', handler]]) });
  } catch (error) {
    try { await host?.close(); } finally { memory?.dispose(); }
    throw error;
  }
  return {
    url: host.url,
    close: async () => {
      try { await host.close(); } finally { memory?.dispose(); }
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const passphrase = process.env.BACKYARD_OWNER_PASSPHRASE;
  if (!passphrase) {
    process.stderr.write('Set BACKYARD_OWNER_PASSPHRASE in your local environment to start the loopback demo.\n');
    process.exitCode = 1;
  } else {
    const demo = await serveRoomsDemo({ passphrase, port: 4174 });
    process.stdout.write('Open ' + demo.url + ' in separate owner and guest browser contexts.\n');
  }
}
