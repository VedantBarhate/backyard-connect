import { createFederationClient } from 'backyard-connect/federation';
import { managed } from './managed.js';

export const app = (trustedOrigins: string[], allowLoopbackHttp = false) =>
  managed(createFederationClient({ trustedOrigins, allowLoopbackHttp }));
