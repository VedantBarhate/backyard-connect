import { describe, expect, it, vi } from 'vitest';
import { createGuestTokenKey, createPassphraseVerifier, verifyPassphrase } from '@backyard-connect/core/server';
import { createRedisRestCommand, createRedisStore } from '@backyard-connect/redis';

describe('Node server helpers', () => {
  it('salts passphrase verifiers and verifies only the original Unicode passphrase', async () => {
    const passphrase = 'fixture café passphrase';
    const first = await createPassphraseVerifier(passphrase);
    const second = await createPassphraseVerifier(passphrase);
    expect(first).not.toBe(second);
    expect(first).not.toContain(passphrase);
    expect(await verifyPassphrase(passphrase, first)).toBe(true);
    expect(await verifyPassphrase(passphrase.normalize('NFD'), first)).toBe(false);
  }, 15_000);

  it('validates verifier format, passphrase bounds, and key shape', async () => {
    await expect(createPassphraseVerifier('short')).rejects.toMatchObject({ code: 'invalid-input' });
    await expect(createPassphraseVerifier('🌱'.repeat(257))).rejects.toMatchObject({ code: 'invalid-input' });
    await expect(createPassphraseVerifier('malformed surrogate \ud800')).rejects.toMatchObject({ code: 'invalid-input' });
    await expect(verifyPassphrase('any value', 'malformed verifier')).rejects.toMatchObject({ code: 'invalid-input' });
    expect(createGuestTokenKey()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('uses one namespaced Redis key, absolute expiry, and rejects unexpected responses', async () => {
    const command = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(1).mockResolvedValueOnce('unexpected');
    const store = createRedisStore({ command, namespace: 'fixture' });
    expect(await store.read('test')).toBeNull();
    expect(await store.compareExchange('test', null, { value: 'entry', expiresAtMs: 12345 })).toBe(true);
    expect(command.mock.calls[0]?.[0]).toEqual(['EVAL', expect.any(String), '1', 'backyard:v1:fixture:test']);
    expect(command.mock.calls[1]?.[0]).toEqual([
      'EVAL', expect.stringContaining('PXAT'), '1', 'backyard:v1:fixture:test', 'missing', '', 'write', 'entry', '12345', '12345',
    ]);
    await expect(store.compareExchange('test', 'entry', null)).rejects.toMatchObject({ code: 'storage' });
    const bad = createRedisStore({ command: async () => { throw new Error('remote credential in error'); }, namespace: 'fixture' });
    await expect(bad.read('test')).rejects.toMatchObject({
      code: 'storage', message: 'Redis command failed or its outcome is unknown',
    });
  });

  it('validates the REST endpoint and does not follow redirects or expose provider errors', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ result: 1 }))
      .mockResolvedValueOnce(Response.json({ error: 'private provider detail' }));
    expect(() => createRedisRestCommand({ url: 'http://redis.example', token: 'fixture' })).toThrow('HTTPS origin');
    expect(() => createRedisRestCommand({ url: 'https://redis.example/?token=fixture', token: 'fixture' })).toThrow('HTTPS origin');
    const command = createRedisRestCommand({ url: 'https://redis.example', token: 'fixture', fetch });
    expect(await command(['EVAL', 'return 1', '1', 'fixture'])).toBe(1);
    const [url, request] = fetch.mock.calls[0] ?? [];
    expect(String(url)).toBe('https://redis.example/');
    expect(request).toMatchObject({
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fixture' },
      redirect: 'error',
      body: '["EVAL","return 1","1","fixture"]',
    });
    await expect(command(['EVAL', 'return 1', '1', 'fixture'])).rejects.toMatchObject({
      code: 'storage', message: 'Redis REST command failed or its outcome is unknown',
    });
  });
});
