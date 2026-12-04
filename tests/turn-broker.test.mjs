import { Buffer } from 'node:buffer';
import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createMemoryStore } from '@backyard-connect/memory';
import { MANAGED_TURN_TLS, MANAGED_TURN_UDP } from '@backyard-connect/signaling';
import { createTurnBroker } from '../examples/turn-broker/broker.mjs';
import { createProjectTokenVerifier } from '../examples/turn-broker/verify.mjs';

const projectId = 'prj_fixture';
const keyId = 'a'.repeat(32);
const keySecret = 'fixture-server-only-secret';
const token = 'fixture.signed.token';
const url = 'https://broker.example.com/api/turn';
const grant = { urls: [MANAGED_TURN_UDP, MANAGED_TURN_TLS], username: 'short-user', credential: 'short-password' };

function fixture() {
  const store = createMemoryStore();
  const verify = vi.fn(async () => ({ payload: { project_id: projectId, environment: 'production' } }));
  const fetchProvider = vi.fn(async () => globalThis.Response.json({
    iceServers: [
      { urls: ['stun:stun.cloudflare.com:3478'] },
      { ...grant, urls: [...grant.urls, 'turn:turn.cloudflare.com:80?transport=tcp'], privateField: 'discarded' },
    ],
  }, { status: 201 }));
  const handle = createTurnBroker({ projectIds: [projectId], store, keyId, keySecret, verify, fetchProvider });
  const request = (headers = { Authorization: 'Bearer ' + token }) =>
    handle(new globalThis.Request(url, { method: 'POST', headers }));
  return { store, verify, fetchProvider, request };
}

describe('shared TURN credential broker', () => {
  it('verifies real signatures, broker audience, issuer and expiry', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const verifier = createProjectTokenVerifier(url, publicKey);
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const jwt = (overrides = {}) => {
      const claims = {
        iss: 'https://oidc.vercel.com/fixture', aud: url, exp: Math.floor(Date.now() / 1000) + 30,
        project_id: projectId, environment: 'production', ...overrides,
      };
      const input = encode({ alg: 'RS256' }) + '.' + encode(claims);
      return input + '.' + sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url');
    };
    await expect(verifier(jwt())).resolves.toMatchObject({ payload: { project_id: projectId } });
    await expect(verifier(jwt({ aud: 'https://other.example.com' }))).rejects.toThrow();
    await expect(verifier(jwt({ iss: 'https://oidc.vercel.com.attacker.example' }))).rejects.toThrow();
    await expect(verifier(jwt({ exp: 1 }))).rejects.toThrow();
    const [head, claims, signature] = jwt().split('.');
    await expect(verifier([head, claims, (signature[0] === 'a' ? 'b' : 'a') + signature.slice(1)].join('.'))).rejects.toThrow();
  });
  it('gates issuance to verified production projects and ignores caller-controlled origins', async () => {
    const { store, verify, fetchProvider, request } = fixture();
    try {
      expect((await request({})).status).toBe(401);
      expect((await request({ Origin: 'https://browser.example.com', Authorization: 'Bearer ' + token })).status).toBe(400);
      expect(verify).not.toHaveBeenCalled();
      verify.mockRejectedValueOnce(new Error('bad signature'));
      expect((await request()).status).toBe(401);
      verify.mockResolvedValueOnce({ payload: { project_id: 'prj_unknown', environment: 'production' } });
      expect((await request()).status).toBe(401);
      verify.mockResolvedValueOnce({ payload: { project_id: projectId, environment: 'preview' } });
      expect((await request()).status).toBe(401);
      expect(fetchProvider).not.toHaveBeenCalled();
      const response = await request();
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(response.headers.has('Access-Control-Allow-Origin')).toBe(false);
      expect(await response.json()).toEqual({ iceServers: [grant] });
      expect(fetchProvider).toHaveBeenCalledWith(
        'https://rtc.live.cloudflare.com/v1/turn/keys/' + keyId + '/credentials/generate-ice-servers',
        expect.objectContaining({
          redirect: 'error', method: 'POST', body: JSON.stringify({ ttl: 1800 }),
          headers: { Authorization: 'Bearer ' + keySecret, 'Content-Type': 'application/json' },
        }),
      );
    } finally { store.dispose(); }
  });

  it('rejects incomplete provider results and rate-limits even failed mint attempts', async () => {
    const { store, fetchProvider, request } = fixture();
    try {
      fetchProvider.mockImplementation(async () => globalThis.Response.json({
        iceServers: [{ ...grant, urls: [MANAGED_TURN_UDP, 'turns:wrong.example:443?transport=tcp'] }],
      }));
      for (let attempt = 0; attempt < 12; attempt++) {
        const response = await request();
        expect(response.status).toBe(503);
        expect(await response.json()).toEqual({ error: 'turn-unavailable' });
      }
      const limited = await request();
      expect(limited.status).toBe(429);
      expect(limited.headers.has('Retry-After')).toBe(true);
      expect(fetchProvider).toHaveBeenCalledTimes(12);
    } finally { store.dispose(); }
  });
});
