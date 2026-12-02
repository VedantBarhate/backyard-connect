import type { ConnectedSession } from '@backyard-connect/core';
import { signalMessageSchema } from '@backyard-connect/protocol';

// @ts-expect-error The server entry point requires the Node package condition.
export type { RoomAdmissionStore } from '@backyard-connect/core/server';

export type BrowserSession = ConnectedSession;
export const browserSignalSchema = signalMessageSchema;
