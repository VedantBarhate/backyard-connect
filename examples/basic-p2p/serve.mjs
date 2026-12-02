import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';
import { build } from 'esbuild';

export async function serveDemo(port = 0) {
  const [page, client, bundle] = await Promise.all([
    readFile(new URL('./index.html', import.meta.url)),
    readFile(new URL('./client.mjs', import.meta.url)),
    build({
      stdin: {
        contents: "export { createPeer, PeerError } from '@backyard-connect/core';",
        resolveDir: fileURLToPath(new URL('.', import.meta.url)),
      },
      bundle: true,
      platform: 'browser',
      format: 'esm',
      write: false,
    }),
  ]);
  const assets = new Map([
    ['/', ['text/html; charset=utf-8', page]],
    ['/client.mjs', ['text/javascript; charset=utf-8', client]],
    ['/core.js', ['text/javascript; charset=utf-8', bundle.outputFiles[0].contents]],
  ]);
  const server = createServer((request, response) => {
    const asset = assets.get(request.url);
    if (request.method !== 'GET' || !asset) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': asset[0],
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }).end(asset[1]);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    close: () => new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const demo = await serveDemo(4173);
  process.stdout.write('Open ' + demo.url + ' in two browser tabs.\n');
}
