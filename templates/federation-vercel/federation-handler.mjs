import process from 'node:process';
import { createVercelFederationHandlers } from 'backyard-connect/adapters/vercel/federation';

export const handlers = createVercelFederationHandlers(process.env);
