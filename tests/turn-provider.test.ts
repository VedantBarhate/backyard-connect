import { afterEach, describe, expect, it, vi } from 'vitest';
import { MANAGED_TURN_TLS, MANAGED_TURN_UDP } from '@backyard-connect/signaling';
import { deploymentTurnIssuer } from '../adapters/vercel/src/turn.js';

const config = {
  VERCEL_ENV: 'production',
  CLOUDFLARE_TURN_KEY_ID: 'a'.repeat(32),
  CLOUDFLARE_TURN_KEY_SECRET: 'fixture-server-secret',
};
const grant = { urls: [MANAGED_TURN_UDP, MANAGED_TURN_TLS], username: 'short-user', credential: 'short-password' };

afterEach(() => vi.unstubAllGlobals());

describe('per-deployment Cloudflare TURN issuer', () => {
  it('skips provider calls for disabled TURN, previews and invalid key pairs', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(deploymentTurnIssuer({ VERCEL_ENV: 'production' })).toBeUndefined();
    expect(deploymentTurnIssuer({ ...config, VERCEL_ENV: 'preview' })).toBeUndefined();
    for (const env of [
      { ...config, CLOUDFLARE_TURN_KEY_SECRET: undefined },
      { ...config, CLOUDFLARE_TURN_KEY_ID: '../../../unexpected' },
      { ...config, CLOUDFLARE_TURN_KEY_SECRET: 'invalid\r\nsecret' },
    ]) {
      await expect(deploymentTurnIssuer(env)?.()).rejects.toThrow('Invalid Cloudflare TURN configuration');
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses the configured project key pair and returns only the temporary UDP and TLS grant', async () => {
    const fetch = vi.fn(async () => Response.json({
      iceServers: [
        { urls: ['stun:stun.cloudflare.com:3478'] },
        { ...grant, urls: [...grant.urls, 'turn:turn.cloudflare.com:80?transport=tcp'], ignored: 'provider-only' },
      ],
    }, { status: 201 }));
    vi.stubGlobal('fetch', fetch);
    const otherKey = 'b'.repeat(32);
    for (const env of [config, { ...config, CLOUDFLARE_TURN_KEY_ID: otherKey, CLOUDFLARE_TURN_KEY_SECRET: 'other-secret' }]) {
      expect(await deploymentTurnIssuer(env)?.()).toEqual({ iceServers: [grant] });
      expect(fetch).toHaveBeenLastCalledWith(
        'https://rtc.live.cloudflare.com/v1/turn/keys/' + env.CLOUDFLARE_TURN_KEY_ID + '/credentials/generate-ice-servers',
        expect.objectContaining({
          redirect: 'error', method: 'POST', body: JSON.stringify({ ttl: 1800 }),
          headers: { Authorization: 'Bearer ' + env.CLOUDFLARE_TURN_KEY_SECRET, 'Content-Type': 'application/json' },
        }),
      );
    }
  });

  it('rejects missing routes and bounds untrusted provider JSON', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ iceServers: [{ ...grant, urls: [MANAGED_TURN_UDP] }] }))
      .mockResolvedValueOnce(Response.json({ iceServers: [{ ...grant, ignored: 'x'.repeat(17_000) }] }))
      .mockResolvedValueOnce(Response.json({ error: 'private provider diagnostic' }, { status: 401 }));
    vi.stubGlobal('fetch', fetch);
    const issue = deploymentTurnIssuer(config);
    await expect(issue?.()).rejects.toThrow('missing supported routes');
    await expect(issue?.()).rejects.toThrow();
    await expect(issue?.()).rejects.toThrow('Cloudflare TURN unavailable');
  });
});
