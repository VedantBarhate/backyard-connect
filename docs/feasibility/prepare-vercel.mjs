import assert from 'node:assert/strict';
import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { federationPageHeaders, pageHeaders, roomAssets } from '../../examples/rooms-demo/build.mjs';
import { federationDemo } from '../../examples/federation-demo/config.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
assert.equal(process.argv.length, 2, 'Run this command without peer URLs');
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

async function prepare(name, mode) {
  const federation = mode === 'federation';
  const project = join(root, 'dist/stage-07', name);
  await mkdir(project, { recursive: true });
  await cp(join(root, 'templates', mode + '-vercel'), project, { recursive: true });
  // Match the Git-import demos when testing the packaged handlers.
  const handlerPath = join(project, federation ? 'federation-handler.mjs' : 'api/rooms.mjs');
  const handler = await readFile(handlerPath, 'utf8');
  const args = federation ? '{ ...federationConfig, ...process.env }' : 'process.env';
  assert.ok(handler.includes('(' + args + ')'), 'Expected the template adapter call');
  await writeFile(handlerPath, handler.replace('(' + args + ')', '(' + args + ', { httpsRelay: true })'));
  if (federation) {
    const settings = {
      BACKYARD_APPLICATION_ID: federationDemo.appId,
      BACKYARD_APPLICATION_VERSION: federationDemo.appVersion,
    };
    await writeFile(join(project, 'federation-config.mjs'),
      'export const federationConfig = ' + JSON.stringify(settings, null, 2) + ';\n');
    await writeFile(join(project, '.env.example'),
      '# Connect Upstash through Vercel Marketplace and set this Production secret.\nBACKYARD_OWNER_PASSPHRASE=\n');
  }
  await addFixtureHeaders(project, mode);
  await copyFile(archive, join(project, 'backyard-connect.tgz'));
  const publicDir = join(project, 'public');
  await mkdir(publicDir, { recursive: true });
  const assets = await roomAssets({ federation, hosted: true });
  await Promise.all(Object.entries(assets).map(([name, { bytes }]) => writeFile(join(publicDir, name), bytes)));
  const headers = federation ? federationPageHeaders() : pageHeaders;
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
  prepare('federation-a', 'federation'),
  prepare('federation-b', 'federation'),
]);
