import { createFederationClient } from '@backyard-connect/federation';
import { mountRoomDemo } from '../rooms-demo/ui.mjs';

mountRoomDemo(createFederationClient({
  allowLoopbackHttp: globalThis.location.protocol === 'http:',
}), { federation: true });
