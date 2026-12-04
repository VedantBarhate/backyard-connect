import process from 'node:process';
import { createVercelRoomsHandler } from '@backyard-connect/vercel/rooms';

import { turnBrokerUrl } from '../turn-config.mjs';

export default { fetch: createVercelRoomsHandler({ BACKYARD_TURN_BROKER_URL: turnBrokerUrl, ...process.env }) };
