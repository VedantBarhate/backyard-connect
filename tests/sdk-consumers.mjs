import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, cp, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';
import { build } from 'esbuild';
import { launchBrowser } from './browser-launch.mjs';
import { openDemoHost } from '../examples/rooms-demo/host.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const temp = await realpath(tmpdir());
const repo = await realpath(root);
const outside = relative(repo, temp);
assert.ok(isAbsolute(outside) || outside === '..' || outside.startsWith('../') || outside.startsWith('..\\'));
const typescript = fileURLToPath(import.meta.resolve('typescript/bin/tsc'));
const manifest = JSON.parse(await readFile(join(root, 'dist/sdk-package/package.json'), 'utf8'));
const archive = join(root, 'dist', manifest.name + '-' + manifest.version + '.tgz');
const passphrases = ['local SDK fixture passphrase A', 'local SDK fixture passphrase B'];
const pageErrors = [];
let browser;

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: 120_000 });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stdout + result.stderr);
}

function npmInstall(cwd) {
  const args = ['install', '--ignore-scripts', '--no-audit', '--no-fund'];
  if (process.platform === 'win32') run(process.env.ComSpec, ['/d', '/c', 'npm.cmd', ...args], cwd);
  else run('npm', args, cwd);
}

async function externalProject(mode, directory) {
  if (mode !== 'core') await cp(join(root, 'templates', mode + '-vercel'), directory, { recursive: true });
  const dependency = { 'backyard-connect': 'file:./backyard-connect.tgz' };
  await writeFile(join(directory, 'package.json'), JSON.stringify({
    name: 'external-backyard-' + mode, private: true, type: 'module',
    dependencies: dependency, devDependencies: { '@types/node': '24.10.1' },
  }));
  await copyFile(archive, join(directory, 'backyard-connect.tgz'));
  const examples = ['session.ts', mode + '.ts', ...(mode === 'core' ? [] : ['managed.ts'])];
  for (const file of examples) await copyFile(join(root, 'examples/sdk', file), join(directory, file));
  if (mode !== 'core') await copyFile(join(root, 'tests/sdk/managed-server.mjs'), join(directory, 'server.mjs'));
  await copyFile(join(root, 'tests/sdk/verify-node.mjs'), join(directory, 'verify-node.mjs'));
  if (mode !== 'core') {
    for (const file of [mode + '-vercel.mjs', 'redis-rest-response.mjs']) {
      await copyFile(join(root, 'tests/sdk', file), join(directory, file));
    }
  }
  npmInstall(directory);
  const installed = join(directory, 'node_modules/backyard-connect');
  assert.equal(await realpath(installed), installed);
  const actualManifest = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8'));
  assert.deepEqual(actualManifest, manifest);
  assert.deepEqual(Object.keys(actualManifest.dependencies).sort(), ['@vercel/oidc', 'zod']);
  assert.equal(Object.keys(actualManifest.exports).length, 10);
  await writeFile(join(directory, 'server-types.ts'), mode === 'core' ? `
import { createBackend, type BackendOptions } from 'backyard-connect/core/server';
import { createMemoryStore } from 'backyard-connect/adapters/memory';
import { createRedisStore } from 'backyard-connect/adapters/redis';
const store: BackendOptions['store'] = createMemoryStore();
void [store, createBackend, createRedisStore];
` : `
import * as model from 'backyard-connect/${mode}/server';
import * as adapter from 'backyard-connect/adapters/vercel/${mode}';
void [model, adapter];
`);
  const flags = ['--strict', '--noEmit', '--target', 'ES2022'];
  await writeFile(join(directory, 'tsconfig.browser.json'), JSON.stringify({
    files: [mode + '.ts'], compilerOptions: { types: [], lib: ['ES2022', 'DOM'] },
  }));
  run(process.execPath, [typescript, ...flags, '--module', 'ESNext', '--moduleResolution', 'Bundler',
    '--project', 'tsconfig.browser.json'], directory);
  run(process.execPath, [typescript, ...flags, '--module', 'NodeNext', mode + '.ts', 'server-types.ts'], directory);
  run(process.execPath, ['verify-node.mjs', mode], directory);

  const browserOptions = { absWorkingDir: directory, platform: 'browser', bundle: true, format: 'esm', write: false, logLevel: 'silent' };
  const { outputFiles, metafile } = await build({
    ...browserOptions,
    stdin: { contents: 'export { app } from "./' + mode + '.ts";', resolveDir: directory },
    metafile: true,
  });
  const inputs = Object.keys(metafile.inputs).map((input) => input.replaceAll('\\', '/'));
  assert.ok(inputs.some((input) => input.includes('/internal/' + mode + '/')));
  assert.ok(inputs.some((input) => input.includes('/internal/core/')));
  for (const other of ['rooms', 'federation'].filter((name) => name !== mode)) {
    assert.ok(inputs.every((input) => !input.includes('/internal/' + other + '/')), other + ' leaked into ' + mode);
  }
  assert.ok(inputs.every((input) => !/\/internal\/(redis|memory|vercel)\/|\/server[^/]*\.js$/.test(input)));
  assert.ok(inputs.every((input) => !input.includes('/@vercel/oidc/')), 'Vercel workload auth leaked into the browser bundle');
  if (mode === 'core') assert.ok(inputs.every((input) => !input.includes('/internal/signaling/')));
  const serverSubpaths = Object.entries(manifest.exports).filter(([, entry]) => entry.node).map(([key]) => key.slice(1));
  for (const subpath of serverSubpaths) {
    const specifier = 'backyard-connect' + subpath;
    await assert.rejects(build({
      ...browserOptions,
      stdin: { contents: 'import ' + JSON.stringify(specifier), resolveDir: directory },
    }), /Could not resolve "backyard-connect\//);
  }

  const html = `<!doctype html><meta charset="utf-8"><title>SDK fixture</title>
<script type="module" src="/client.js"></script>`;
  const assets = {
    'index.html': { bytes: html, type: 'text/html; charset=utf-8' },
    'client.js': { bytes: outputFiles[0].text + '\nglobalThis.example = app;\n', type: 'text/javascript' },
  };
  return {
    assets,
    server: mode === 'core' ? undefined : await import(pathToFileURL(join(directory, 'server.mjs')).href),
  };
}

async function open(origin) {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(origin);
  await page.waitForFunction(() => globalThis.example !== undefined);
  return page;
}

async function connectedAndExchanging(a, b) {
  await Promise.all([a, b].map((page) => page.waitForFunction(
    () => globalThis.connection.state() === 'connected', undefined, { timeout: 20_000 },
  )));
  for (const [sender, receiver, text] of [[a, b, 'SDK owner payload'], [b, a, 'SDK guest payload']]) {
    assert.deepEqual(await sender.evaluate((value) => globalThis.connection.send({ kind: 'text', value }), text), { ok: true });
    await receiver.waitForFunction((value) => globalThis.connection.latest()?.value === value, text);
  }
  await Promise.all([a, b].map((page) => page.evaluate(() => globalThis.connection.disconnect())));
}

async function exercise(mode, { assets, server }) {
  const hosts = [];
  const stores = [];
  try {
    hosts.push(await openDemoHost());
    if (mode === 'federation') hosts.push(await openDemoHost());
    for (const [i, host] of hosts.entries()) {
      let routes = new Map();
      if (server) {
        const result = await server.install({
          mode, host, passphrase: passphrases[i],
        });
        routes = result.routes;
        stores.push(result.store);
      }
      const headers = mode === 'federation'
        ? { 'Content-Security-Policy': "default-src 'self'; connect-src 'self' http://127.0.0.1:*" } : {};
      host.install({ assets, routes, headers });
    }
    if (mode === 'federation') {
      assert.notEqual(hosts[0].url, hosts[1].url);
      assert.notEqual(stores[0], stores[1]);
    }
    const [owner, guest] = await Promise.all([open(hosts[0].url), open(hosts.at(-1).url)]);
    if (mode === 'core') {
      await owner.exposeFunction('forwardSignal', (signal) => guest.evaluate((value) => globalThis.example.accept(value), signal));
      await guest.exposeFunction('forwardSignal', (signal) => owner.evaluate((value) => globalThis.example.accept(value), signal));
      await Promise.all([owner, guest].map((page) => page.evaluate(() => {
        globalThis.connection = globalThis.example;
        globalThis.example.onSignal((signal) => { void globalThis.forwardSignal(signal); });
      })));
      await owner.evaluate(() => globalThis.example.start());
    } else {
      await owner.evaluate(({ federated, passphrase }) => {
        globalThis.client = globalThis.example(federated);
        return globalThis.client.login(passphrase);
      }, { federated: mode === 'federation', passphrase: passphrases[0] });
      const code = await owner.evaluate(async () => {
        const result = await globalThis.client.create();
        globalThis.connection = result.connection;
        return result.code;
      });
      await guest.evaluate(async ({ federated, passphrase, code }) => {
        const app = globalThis.example(federated);
        if (federated) await app.login(passphrase);
        globalThis.connection = await app.join(code);
      }, { federated: mode === 'federation', passphrase: passphrases[1], code });
    }
    await connectedAndExchanging(owner, guest);
    await Promise.all([owner.context().close(), guest.context().close()]);
  } finally {
    await Promise.all(hosts.map((host) => host.close()));
    for (const store of stores) store.dispose();
  }
}

try {
  browser = await launchBrowser();
  for (const mode of ['core', 'rooms', 'federation']) {
    const directory = await mkdtemp(join(temp, 'backyard-sdk-' + mode + '-'));
    try {
      await exercise(mode, await externalProject(mode, directory));
      process.stdout.write(mode + ': npm install, TypeScript, browser exports and real peer exchange passed\n');
    } finally {
      // Only the freshly allocated fixture directory is removed.
      assert.equal(await realpath(directory), directory);
      await rm(directory, { recursive: true, force: true });
    }
  }
  assert.deepEqual(pageErrors, []);
} finally {
  await browser?.close();
}
