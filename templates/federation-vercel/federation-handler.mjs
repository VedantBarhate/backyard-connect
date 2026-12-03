import process from 'node:process';
import { createVercelFederationHandlers } from 'backyard-connect/adapters/vercel/federation';

import { federationConfig } from './federation-config.mjs';

export const handlers = createVercelFederationHandlers({ ...federationConfig, ...process.env });
