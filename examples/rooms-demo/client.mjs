import { createRoomsClient } from '@backyard-connect/rooms';
import { mountRoomDemo } from './ui.mjs';

const stun = globalThis.BACKYARD_ROOMS_STUN_URLS ?? [];
mountRoomDemo(createRoomsClient({ peer: { iceServers: stun.length ? [{ urls: stun }] : [] } }));
