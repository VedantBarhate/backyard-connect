import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { createBackend, createGuestTokenKey, createPassphraseVerifier } from '@backyard-connect/core/server';
import { createMemoryStore } from '@backyard-connect/memory';
import { createFederationHandlers } from '@backyard-connect/federation/server';
import { pageHeaders, roomAssets } from '../rooms-demo/build.mjs';
import { openDemoHost } from '../rooms-demo/host.mjs';

export async function serveFederationPair({ passphrases, ports = [0, 0], versions = ['1.0.0', '1.0.0'] }) {
  if (passphrases[0] === passphrases[1]) throw new Error('Supply different owner passphrases for A and B');
  const verifiers = await Promise.all(passphrases.map(createPassphraseVerifier));
  const hosts = [];
  const stores = [];
  async function close() {
    try { await Promise.all(hosts.map((host) => host.close())); }
    finally { for (const store of stores) store.dispose(); }
  }
  try {
    for (const port of ports) hosts.push(await openDemoHost(port));
    const backends = hosts.map((_host, i) => {
      const store = createMemoryStore();
      stores.push(store);
      return createBackend({ store, ownerPassphraseVerifier: verifiers[i], guestTokenKey: createGuestTokenKey() });
    });
    await Promise.all(hosts.map(async (host, i) => {
      const other = hosts[1 - i].url;
      const handlers = createFederationHandlers({
        backend: backends[i], store: stores[i], origin: host.url, allowedRemoteOrigins: [other],
        appId: 'backyard-demo', appVersion: versions[i], allowLoopbackHttp: true,
        rateLimitSubject: host.rateLimitSubject,
      });
      host.install({
        assets: await roomAssets({ federationOrigins: [other] }),
        routes: new Map([['/api/federation', handlers.local], ['/api/federation/peer', handlers.remote]]),
        headers: { 'Content-Security-Policy': pageHeaders['Content-Security-Policy'].replace(
          "connect-src 'self'", "connect-src 'self' " + other,
        ) },
      });
    }));
    return { instances: hosts.map((host, i) => ({ origin: host.url, store: stores[i] })), close };
  } catch (error) {
    await close();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const passphrases = [process.env.BACKYARD_FEDERATION_A_PASSPHRASE, process.env.BACKYARD_FEDERATION_B_PASSPHRASE];
  if (!passphrases.every(Boolean)) {
    process.stderr.write('Set separate BACKYARD_FEDERATION_A_PASSPHRASE and BACKYARD_FEDERATION_B_PASSPHRASE values locally.\n');
    process.exitCode = 1;
  } else {
    const demo = await serveFederationPair({ passphrases, ports: [4181, 4182] });
    process.stdout.write('A: ' + demo.instances[0].origin + '\nB: ' + demo.instances[1].origin + '\n');
  }
}
