import process from 'node:process';
import { createVercelFederationHandlers } from '@backyard-connect/vercel/federation';
import { turnBrokerUrl } from '../rooms-demo/turn-config.mjs';
import { federationDemo } from './config.mjs';

export const handlers = createVercelFederationHandlers({
  BACKYARD_TURN_BROKER_URL: turnBrokerUrl,
  BACKYARD_APPLICATION_ID: federationDemo.appId,
  BACKYARD_APPLICATION_VERSION: federationDemo.appVersion,
  ...process.env,
});
