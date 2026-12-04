import { URL } from 'node:url';
import { createRemoteJWKSet, decodeJwt, jwtVerify } from 'jose';

const keys = createRemoteJWKSet(new URL('https://oidc.vercel.com/.well-known/jwks'), { timeoutDuration: 2000 });

export function createProjectTokenVerifier(audience, keySet = keys) {
  return async (token) => {
    const { iss } = decodeJwt(token);
    // Vercel's global verification keys cover both team and global issuers.
    if (typeof iss !== 'string' || !/^https:\/\/oidc\.vercel\.com(?:\/[a-z0-9_-]+)?$/.test(iss)) {
      throw new Error('Invalid Vercel issuer');
    }
    return jwtVerify(token, keySet, {
      issuer: iss, audience, algorithms: ['RS256'], requiredClaims: ['exp', 'project_id', 'environment'],
    });
  };
}
