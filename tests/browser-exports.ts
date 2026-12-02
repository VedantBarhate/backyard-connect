import type { ConnectedSession } from '@backyard-connect/core';
import { signalMessageSchema } from '@backyard-connect/protocol';

// @ts-expect-error The server entry point requires the Node package condition.
export type { RoomAdmissionStore } from '@backyard-connect/core/server';

// @ts-expect-error The memory adapter is a Node-only entry point.
export type { MemoryStore } from '@backyard-connect/memory';
// @ts-expect-error The Redis adapter is a Node-only entry point.
export type { RedisOptions } from '@backyard-connect/redis';

export type BrowserSession = ConnectedSession;
export const browserSignalSchema = signalMessageSchema;
