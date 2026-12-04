import { createRoomsClient } from '@backyard-connect/rooms';
import { mountRoomDemo } from './ui.mjs';

const stun = globalThis.BACKYARD_DEMO_STUN_URLS ?? [];
mountRoomDemo(createRoomsClient({ httpsRelay: true, peer: { iceServers: stun.length ? [{ urls: stun }] : [] } }));
