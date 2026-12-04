import { afterEach, describe, expect, it, vi } from 'vitest';
import { MANAGED_TURN_TLS, MANAGED_TURN_UDP, managedTurnSchema } from '@backyard-connect/signaling';
import { deploymentTurnIssuer } from '../adapters/vercel/src/turn.js';

const config = {
  VERCEL_ENV: 'production',
  CLOUDFLARE_TURN_KEY_ID: 'a'.repeat(32),
  CLOUDFLARE_TURN_KEY_SECRET: 'fixture-server-secret',
};
const grant = { urls: [MANAGED_TURN_UDP, MANAGED_TURN_TLS], username: 'short-user', credential: 'short-password' };

const turnix = { VERCEL_ENV: 'production', TURNIX_API_TOKEN: 'fixture-turnix-key' };
const turnixUdp = 'turn:us-west.turnix.io:3478?transport=udp';
const turnixTls = 'turns:us-west.turnix.io:443?transport=tcp';
const turnixGrant = { ...grant, urls: [turnixUdp, turnixTls] };

afterEach(() => vi.unstubAllGlobals());

describe('per-deployment Turnix issuer', () => {
  it('prefers the Turnix token on Production and returns only a matching regional pair', async () => {
    const fetch = vi.fn(async () => Response.json({
      iceServers: [
        { urls: ['stun:stun.turnix.io:3478'] },
        {
          ...turnixGrant,
          urls: [turnixTls, 'turn:us-west.turnix.io:3478?transport=tcp', turnixUdp],
          ignored: 'provider-only',
        },
      ],
      expiresAt: new Date(Date.now() + 1800_000).toISOString(),
    }));
    vi.stubGlobal('fetch', fetch);
    expect(deploymentTurnIssuer({ ...turnix, VERCEL_ENV: 'preview' })).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
    expect(await deploymentTurnIssuer({ ...config, ...turnix })?.()).toEqual({ iceServers: [turnixGrant] });
    expect(fetch).toHaveBeenCalledExactlyOnceWith('https://turnix.io/api/v1/credentials/ice', expect.objectContaining({
      method: 'POST', redirect: 'error', cache: 'no-store', body: JSON.stringify({ ttl: 1800 }),
      headers: { Authorization: 'Bearer ' + turnix.TURNIX_API_TOKEN, 'Content-Type': 'application/json' },
    }));
  });

  it('rejects lookalike TURN hosts, mixed regions, and wrong transport ports in provider and browser grants', async () => {
    const rejectedUrls = [
      ['turn:us-west.turnix.io.evil.example:3478?transport=udp', 'turns:us-west.turnix.io.evil.example:443?transport=tcp'],
      [turnixUdp, 'turns:eu-west.turnix.io:443?transport=tcp'],
      [turnixUdp, 'turns:us-west.turnix.io:80?transport=tcp'],
      [turnixUdp, 'turns:us-west.turnix.io:443?transport=udp'],
      [MANAGED_TURN_UDP, MANAGED_TURN_TLS],
    ];
    for (const urls of rejectedUrls) {
      const input = { iceServers: [{ ...turnixGrant, urls }] };
      vi.stubGlobal('fetch', vi.fn(async () => Response.json(input)));
      await expect(deploymentTurnIssuer(turnix)?.()).rejects.toThrow('Turnix TURN response missing supported routes');
      if (urls[0] !== MANAGED_TURN_UDP) expect(managedTurnSchema.safeParse(input).success).toBe(false);
    }
  });

  it('fails safely on invalid tokens and provider quota errors', async () => {
    const fetch = vi.fn(async () => Response.json({ detail: 'private provider diagnostics' }, { status: 429 }));
    vi.stubGlobal('fetch', fetch);
    await expect(deploymentTurnIssuer({ ...turnix, TURNIX_API_TOKEN: 'bad\r\nheader' })?.()).rejects.toThrow('Invalid Turnix API token');
    expect(fetch).not.toHaveBeenCalled();
    await expect(deploymentTurnIssuer(turnix)?.()).rejects.toThrow('Turnix TURN unavailable');
  });
});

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
