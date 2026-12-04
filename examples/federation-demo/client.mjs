import { createFederationClient } from '@backyard-connect/federation';
import { mountRoomDemo } from '../rooms-demo/ui.mjs';

const stun = globalThis.BACKYARD_DEMO_STUN_URLS ?? [];
mountRoomDemo(createFederationClient({
  allowLoopbackHttp: globalThis.location.protocol === 'http:',
  httpsRelay: true,
  peer: { iceServers: stun.length ? [{ urls: stun }] : [] },
}), { federation: true });
