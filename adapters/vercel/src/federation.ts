import { createFederationHandlers } from '@backyard-connect/federation/server';
import { deploymentBackend, deploymentOrigin, lazyConfiguration, required, route } from './shared.js';
import type { VercelEnvironment } from './shared.js';

export function createVercelFederationHandlers(env: VercelEnvironment, { httpsRelay = false } = {}) {
  const configure = lazyConfiguration(async () => {
    const origin = deploymentOrigin(env, 'federation');
    const allowedRemoteOrigins = env.BACKYARD_FEDERATION_ALLOWED_ORIGINS?.split(',').map((value) => value.trim());
    return createFederationHandlers({
      origin, httpsRelay, ...(allowedRemoteOrigins === undefined ? {} : { allowedRemoteOrigins }),
      appId: required(env, 'BACKYARD_APPLICATION_ID'),
      appVersion: required(env, 'BACKYARD_APPLICATION_VERSION'),
      ...await deploymentBackend(env, origin, 'federation'),
    });
  });
  return { local: route(async () => (await configure()).local), remote: route(async () => (await configure()).remote) };
}
