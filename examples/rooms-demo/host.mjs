import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pageHeaders } from './build.mjs';

export async function openDemoHost(port = 0) {
  const subjects = new WeakMap();
  let config;
  let url;
  const server = createServer(async (req, res) => {
    if (!config) { res.writeHead(503).end(); return; }
    const handler = config.routes.get(req.url);
    if (handler) {
      try {
        const request = new globalThis.Request(url + req.url, {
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
    const asset = name && Object.hasOwn(config.assets, name) ? config.assets[name] : undefined;
    if (req.method !== 'GET' || !asset) { res.writeHead(404).end(); return; }
    res.writeHead(200, { ...pageHeaders, ...config.headers, 'Content-Type': asset.type, 'Cache-Control': 'no-store' }).end(asset.bytes);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  url = 'http://127.0.0.1:' + server.address().port;
  return {
    url,
    install(configuration) { config = configuration; },
    rateLimitSubject: (request) => subjects.get(request) ?? 'unavailable',
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}
