import assert from 'node:assert/strict';
import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { pageHeaders, roomAssets } from '../../examples/rooms-demo/build.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const [first, second, ...extra] = process.argv.slice(2);
assert.ok(first && second && !extra.length, 'Pass two distinct exact HTTPS Federation origins');
function origin(input) {
  const url = new URL(input);
  assert.ok(url.origin === input && url.protocol === 'https:' && !url.port &&
    /^[a-z0-9.-]+\.[a-z]{2,}$/.test(url.hostname), 'Use an exact HTTPS DNS origin on the default port');
  return url.origin;
}
const a = origin(first);
const b = origin(second);
assert.notEqual(a, b, 'Supply distinct Federation origins');
const manifest = JSON.parse(await readFile(join(root, 'dist/sdk-package/package.json'), 'utf8'));
const archive = join(root, 'dist', manifest.name + '-' + manifest.version + '.tgz');

async function addFixtureHeaders(project, mode) {
  const routes = mode === 'rooms' ? ['rooms.mjs'] : ['federation.mjs', 'federation/peer.mjs'];
  for (const route of routes) {
    const path = join(project, 'api', route);
    const source = await readFile(path, 'utf8');
    const declaration = /^export default \{ fetch: (.+) \};$/m;
    assert.match(source, declaration, 'Expected one template fetch handler');
    await writeFile(path, "import { observe } from '" +
      (route.includes('/') ? '../../' : '../') + "fixture-worker.mjs';\n" +
      source.replace(declaration, 'export default { fetch: observe($1) };'));
  }
  await writeFile(join(project, 'fixture-worker.mjs'), `
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

const worker = randomUUID();
export function observe(handler) {
  return async (request) => {
    const start = performance.now();
    const response = await handler(request);
    const headers = new Headers(response.headers);
    headers.set('X-Backyard-Test-Worker', worker);
    headers.set('Server-Timing', 'backyard;dur=' + (performance.now() - start).toFixed(2));
    return new Response(response.body, { status: response.status, headers });
  };
}
`);
}

async function prepare(name, mode, remote) {
  const project = join(root, 'dist/stage-07', name);
  await mkdir(project, { recursive: true });
  await cp(join(root, 'templates', mode + '-vercel'), project, { recursive: true });
  await addFixtureHeaders(project, mode);
  await copyFile(archive, join(project, 'backyard-connect.tgz'));
  const publicDir = join(project, 'public');
  await mkdir(publicDir, { recursive: true });
  const assets = await roomAssets(remote ? { federationOrigins: [remote] } : {});
  await Promise.all(Object.entries(assets).map(([name, { bytes }]) => writeFile(join(publicDir, name), bytes)));
  const headers = { ...pageHeaders };
  if (remote) headers['Content-Security-Policy'] =
    headers['Content-Security-Policy'].replace("connect-src 'self'", "connect-src 'self' " + remote);
  const config = JSON.parse(await readFile(join(project, 'vercel.json'), 'utf8'));
  await writeFile(join(project, 'vercel.json'), JSON.stringify({
    ...config,
    outputDirectory: 'public',
    headers: [{
      source: '/(.*)',
      headers: Object.entries(headers).map(([key, value]) => ({ key, value })),
    }],
  }, null, 2) + '\n');
  process.stdout.write(project + '\n');
}

await Promise.all([
  prepare('rooms', 'rooms'),
  prepare('federation-a', 'federation', b),
  prepare('federation-b', 'federation', a),
]);
