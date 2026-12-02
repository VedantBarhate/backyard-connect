import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { createBackend, createGuestTokenKey, createPassphraseVerifier } from '@backyard-connect/core/server';
import { createMemoryStore } from '@backyard-connect/memory';
import { createRoomsHandler } from '@backyard-connect/rooms/server';
import { pageHeaders, roomAssets } from './build.mjs';

export async function serveRoomsDemo({ passphrase, port = 0, policy, store, now = Date.now } = {}) {
  const [ownerPassphraseVerifier, assets] = await Promise.all([createPassphraseVerifier(passphrase), roomAssets()]);
  const memory = store ? undefined : createMemoryStore(now);
  const storage = store ?? memory;
  const backend = createBackend({ store: storage, ownerPassphraseVerifier, guestTokenKey: createGuestTokenKey(), policy, now });
  let handler;
  let origin;
  const subjects = new WeakMap();
  const server = createServer(async (req, res) => {
    if (req.url === '/api/rooms') {
      try {
        const request = new globalThis.Request(origin + req.url, {
          method: req.method,
          headers: req.headers,
          ...(req.method !== 'GET' && req.method !== 'HEAD' ? { body: Readable.toWeb(req), duplex: 'half' } : {}),
        });
        subjects.set(request, req.socket.remoteAddress ?? 'unavailable');
        const response = await handler(request);
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(new Uint8Array(await response.arrayBuffer()));
      } catch {
        if (!res.headersSent) res.writeHead(400, { 'Cache-Control': 'no-store' });
        res.end();
      }
      return;
    }
    const name = { '/': 'index.html', '/client.js': 'client.js', '/style.css': 'style.css' }[req.url];
    const asset = name && Object.hasOwn(assets, name) ? assets[name] : undefined;
    if (req.method !== 'GET' || !asset) { res.writeHead(404).end(); return; }
    res.writeHead(200, { ...pageHeaders, 'Content-Type': asset.type, 'Cache-Control': 'no-store' }).end(asset.bytes);
  });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
  } catch (error) {
    memory?.dispose();
    throw error;
  }
  origin = 'http://127.0.0.1:' + server.address().port;
  handler = createRoomsHandler({ backend, store: storage, origin, now, rateLimitSubject: (request) => subjects.get(request) });
  return {
    url: origin,
    close: async () => {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      memory?.dispose();
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const passphrase = process.env.BACKYARD_OWNER_PASSPHRASE;
  if (!passphrase) {
    process.stderr.write('Set BACKYARD_OWNER_PASSPHRASE in your local environment to start the loopback demo.\n');
    process.exitCode = 1;
  } else {
    const demo = await serveRoomsDemo({ passphrase, port: 4174 });
    process.stdout.write('Open ' + demo.url + ' in separate owner and guest browser contexts.\n');
  }
}
