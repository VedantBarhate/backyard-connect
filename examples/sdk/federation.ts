import { createFederationClient } from 'backyard-connect/federation';
import { managed } from './managed.js';

export const app = (allowLoopbackHttp = false) =>
  managed(createFederationClient({ allowLoopbackHttp }));
