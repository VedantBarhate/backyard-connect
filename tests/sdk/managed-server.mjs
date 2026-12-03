import { createBackend, createGuestTokenKey, createPassphraseVerifier } from 'backyard-connect/core/server';
import { createMemoryStore } from 'backyard-connect/adapters/memory';

export async function install({ mode, host, remoteOrigin, passphrase }) {
  const model = mode === 'rooms' ? await import('backyard-connect/rooms/server') : await import('backyard-connect/federation/server');
  const store = createMemoryStore();
  try {
    const backend = createBackend({
      store,
      ownerPassphraseVerifier: await createPassphraseVerifier(passphrase),
      guestTokenKey: createGuestTokenKey(),
    });
    const config = { backend, store, origin: host.url, rateLimitSubject: host.rateLimitSubject };
    if (mode === 'rooms') return { store, routes: new Map([['/api/rooms', model.createRoomsHandler(config)]]) };
    const handlers = model.createFederationHandlers({
      ...config, allowedRemoteOrigins: [remoteOrigin], appId: 'sdk-fixture', appVersion: '1.0.0', allowLoopbackHttp: true,
    });
    return {
      store,
      routes: new Map([['/api/federation', handlers.local], ['/api/federation/peer', handlers.remote]]),
    };
  } catch (error) {
    store.dispose();
    throw error;
  }
}
