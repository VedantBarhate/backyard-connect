import { createRoomsHandler } from '@backyard-connect/rooms/server';
import { deploymentBackend, deploymentOrigin, lazyConfiguration, route } from './shared.js';
import type { VercelEnvironment } from './shared.js';

export function createVercelRoomsHandler(env: VercelEnvironment) {
  const configure = lazyConfiguration(() => createRoomsHandler({
    origin: deploymentOrigin(env, 'BACKYARD_ROOMS_ORIGIN'),
    ...deploymentBackend(env),
  }));
  return route(configure);
}
