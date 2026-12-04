import { createRoomsHandler } from '@backyard-connect/rooms/server';
import { deploymentBackend, deploymentOrigin, lazyConfiguration, route } from './shared.js';
import type { VercelEnvironment } from './shared.js';

export function createVercelRoomsHandler(env: VercelEnvironment, { httpsRelay = false } = {}) {
  const configure = lazyConfiguration(async () => {
    const origin = deploymentOrigin(env, 'rooms');
    return createRoomsHandler({ origin, httpsRelay, ...await deploymentBackend(env, origin, 'rooms') });
  });
  return route(configure);
}
