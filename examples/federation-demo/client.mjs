import { createFederationClient } from '@backyard-connect/federation';
import { mountRoomDemo } from '../rooms-demo/ui.mjs';

mountRoomDemo(createFederationClient({
  trustedOrigins: globalThis.BACKYARD_FEDERATION_ORIGINS,
  allowLoopbackHttp: true,
}), { federation: true });
