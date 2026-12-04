import process from 'node:process';
import { createVercelFederationHandlers } from '@backyard-connect/vercel/federation';
import { federationDemo } from './config.mjs';

export const handlers = createVercelFederationHandlers({
  BACKYARD_APPLICATION_ID: federationDemo.appId,
  BACKYARD_APPLICATION_VERSION: federationDemo.appVersion,
  ...process.env,
}, { httpsRelay: true });
