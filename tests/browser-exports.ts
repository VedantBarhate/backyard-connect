import type { ConnectedSession } from '@backyard-connect/core';
import { signalMessageSchema } from '@backyard-connect/protocol';

// @ts-expect-error The server entry point requires the Node package condition.
export type { RoomAdmissionStore } from '@backyard-connect/core/server';

// @ts-expect-error The memory adapter is a Node-only entry point.
export type { MemoryStore } from '@backyard-connect/memory';
// @ts-expect-error The Redis adapter is a Node-only entry point.
export type { RedisOptions } from '@backyard-connect/redis';

// @ts-expect-error The Rooms server cannot be imported in a browser build.
export type { RoomsHandlerOptions } from '@backyard-connect/rooms/server';

export { createRoomsClient } from '@backyard-connect/rooms';
export type BrowserSession = ConnectedSession;
export const browserSignalSchema = signalMessageSchema;

// @ts-expect-error Federation server code is available only under the Node condition.
export type { FederationHandlerOptions } from '@backyard-connect/federation/server';
export { createFederationClient } from '@backyard-connect/federation';
