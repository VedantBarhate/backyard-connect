import process from 'node:process';
import { createVercelRoomsHandler } from '@backyard-connect/vercel/rooms';

export default { fetch: createVercelRoomsHandler(process.env, { httpsRelay: true }) };
