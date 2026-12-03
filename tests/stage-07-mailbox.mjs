import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { createClient } from 'redis';
import { createRedisRestCommand, createRedisStore } from '@backyard-connect/redis';
import { launchBrowser } from './browser-launch.mjs';
import { serveRoomsDemo } from '../examples/rooms-demo/serve.mjs';

const passphrase = 'disposable local mailbox benchmark passphrase';
const { BACKYARD_TEST_REDIS_URL: tcp, BACKYARD_TEST_REDIS_REST_URL: rest, BACKYARD_TEST_REDIS_REST_TOKEN: token } = process.env;
assert.ok(tcp || (rest && token), 'Configure a disposable Redis test endpoint');
const samples = [];
let current;
const httpPending = new Set();
const size = (value) => Buffer.byteLength(value, 'utf8');
const counter = () => ({ commands: 0, argJsonBytes: 0, resultJsonBytes: 0 });
const phase = () => ({ http: {}, httpRequestBytes: 0, httpResponseBytes: 0, redis: counter(), mailboxRedis: counter() });
const client = tcp ? createClient({ url: tcp, socket: { connectTimeout: 5000, reconnectStrategy: false } }) : undefined;
let browser;
let demo;

async function open() {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('request', (request) => {
    if (!current || request.method() !== 'POST' || request.url() !== demo.url + '/api/rooms') return;
    const totals = current;
    const body = request.postData() ?? '';
    const action = JSON.parse(body).action;
    totals.http[action] = (totals.http[action] ?? 0) + 1;
    totals.httpRequestBytes += size(body);
    const done = request.response().then(async (response) => {
      if (response) totals.httpResponseBytes += (await response.body()).byteLength;
    }).catch(() => {}).finally(() => httpPending.delete(done));
    httpPending.add(done);
  });
  await page.goto(demo.url);
  return page;
}

try {
  if (client) {
    client.on('error', () => {});
    await client.connect();
  }
  const execute = client ? (args) => client.sendCommand([...args]) : createRedisRestCommand({ url: rest, token });
  const store = createRedisStore({
    namespace: 'stage7-bench-' + randomUUID(),
    async command(args) {
      const totals = current;
      const groups = totals ? [totals.redis] : [];
      if (totals && args[3]?.includes(':rooms-signal:')) groups.push(totals.mailboxRedis);
      for (const group of groups) {
        group.commands++;
        group.argJsonBytes += size(JSON.stringify(args));
      }
      const result = await execute(args);
      for (const group of groups) group.resultJsonBytes += size(JSON.stringify(result));
      return result;
    },
  });
  demo = await serveRoomsDemo({ passphrase, store });
  browser = await launchBrowser();
  const owner = await open();
  await owner.getByLabel('Owner passphrase').fill(passphrase);
  await owner.getByRole('button', { name: 'Sign in', exact: true }).click();
  await owner.getByText('Signed in.', { exact: true }).waitFor();
  for (let i = 0; i < 3; i++) {
    const guest = await open();
    await owner.getByRole('button', { name: 'Create room', exact: true }).click();
    const share = owner.getByLabel('Share invitation');
    await share.waitFor();
    await guest.getByLabel('Invitation code').fill(await share.inputValue());
    const setup = current = phase();
    const start = globalThis.performance.now();
    await guest.getByRole('button', { name: 'Join room', exact: true }).click();
    for (const page of [owner, guest]) {
      await page.waitForFunction(
        () => globalThis.document.querySelector('output[aria-label="Connection state"]').textContent === 'connected',
      );
    }
    const readyMs = +(globalThis.performance.now() - start).toFixed(1);
    const idle = current = phase();
    const idleStart = globalThis.performance.now();
    await new Promise((resolve) => globalThis.setTimeout(resolve, 10_000));
    const idleMs = +(globalThis.performance.now() - idleStart).toFixed(1);
    current = undefined;
    await Promise.all(httpPending);
    assert.ok(setup.http.join === 1 && setup.mailboxRedis.commands > 0 && idle.http.sync > 0);
    samples.push({ readyMs, setup, idleMs, idle });
    await owner.getByRole('button', { name: 'Leave room', exact: true }).click();
    await owner.getByRole('button', { name: 'Create room', exact: true }).waitFor();
    await guest.context().close();
  }
  process.stdout.write(JSON.stringify({ transport: tcp ? 'TCP' : 'REST', samples }, null, 2) + '\n');
} finally {
  await browser?.close();
  await demo?.close();
  if (client?.isOpen) client.destroy();
}
