import { createFederationHandlers } from '@backyard-connect/federation/server';
import { deploymentBackend, deploymentOrigin, lazyConfiguration, required, route } from './shared.js';
import type { VercelEnvironment } from './shared.js';

export function createVercelFederationHandlers(env: VercelEnvironment) {
  const configure = lazyConfiguration(() => {
    const origin = deploymentOrigin(env, 'BACKYARD_FEDERATION_ORIGIN');
    const allowedRemoteOrigins = required(env, 'BACKYARD_FEDERATION_ALLOWED_ORIGINS').split(',').map((value) => value.trim());
    return createFederationHandlers({
      origin, allowedRemoteOrigins,
      appId: required(env, 'BACKYARD_APPLICATION_ID'),
      appVersion: required(env, 'BACKYARD_APPLICATION_VERSION'),
      ...deploymentBackend(env),
    });
  });
  return { local: route(async () => (await configure()).local), remote: route(async () => (await configure()).remote) };
}
