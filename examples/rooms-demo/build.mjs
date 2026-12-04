import { mkdir, readFile, writeFile } from 'node:fs/promises';
import process from 'node:process';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';
import { build } from 'esbuild';

export const pageHeaders = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

export function federationPageHeaders({ allowLoopbackHttp = false } = {}) {
  const targets = "connect-src 'self' https:" + (allowLoopbackHttp ? ' http://127.0.0.1:*' : '');
  return { ...pageHeaders, 'Content-Security-Policy': pageHeaders['Content-Security-Policy'].replace("connect-src 'self'", targets) };
}

export async function roomAssets({ federation = false, hosted = false } = {}) {
  const setting = federation ? 'BACKYARD_FEDERATION_STUN_URLS' : 'BACKYARD_ROOMS_STUN_URLS';
  const defaultStun = hosted ? 'stun:stun.l.google.com:19302' : '';
  const stun = (process.env[setting] ?? defaultStun).split(',').map((value) => value.trim()).filter(Boolean);
  if (stun.length > 8 || stun.some((value) => !/^stuns?:[A-Za-z0-9.:[\]-]+$/.test(value))) {
    throw new Error(setting + ' accepts public STUN URLs only');
  }
  const [index, style, script] = await Promise.all([
    readFile(new URL('index.html', import.meta.url)),
    readFile(new URL('style.css', import.meta.url)),
    build({
      entryPoints: [fileURLToPath(new URL(federation ? '../federation-demo/client.mjs' : 'client.mjs', import.meta.url))],
      platform: 'browser', bundle: true, format: 'esm', write: false,
      define: {
        'globalThis.BACKYARD_DEMO_STUN_URLS': JSON.stringify(stun),
      },
    }),
  ]);
  return {
    'index.html': {
      type: 'text/html; charset=utf-8',
      bytes: federation ? index.toString('utf8')
        .replaceAll('Backyard Rooms', 'Backyard Federation')
        .replace('Host a private room or join with an invitation from its owner.',
          'Sign in on your own instance, then host or join with a Smart Room Code.') : index,
    },
    'style.css': { type: 'text/css; charset=utf-8', bytes: style },
    'client.js': { type: 'text/javascript; charset=utf-8', bytes: script.outputFiles[0].contents },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dist = new URL('dist/', import.meta.url);
  await mkdir(dist, { recursive: true });
  for (const [name, { bytes }] of Object.entries(await roomAssets({ hosted: true }))) await writeFile(new URL(name, dist), bytes);
}
