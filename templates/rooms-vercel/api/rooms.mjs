import process from 'node:process';
import { createVercelRoomsHandler } from 'backyard-connect/adapters/vercel/rooms';

export default { fetch: createVercelRoomsHandler(process.env) };
