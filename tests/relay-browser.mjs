import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { decodeSmartRoomCode } from '@backyard-connect/federation';
import { launchBrowser } from './browser-launch.mjs';
import { serveRoomsDemo } from '../examples/rooms-demo/serve.mjs';
import { serveFederationPair } from '../examples/federation-demo/serve.mjs';

const passphrases = ['relay fixture alpha passphrase', 'relay fixture bravo passphrase'];

async function pageAt(browser, origin, forceFailure, errors) {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  if (forceFailure) {
    await page.addInitScript(() => {
      const Native = globalThis.RTCPeerConnection;
      globalThis.forcedFailures = 0;
      globalThis.RTCPeerConnection = class extends Native {
        #failed = false;
        constructor(options) {
          super(options);
          globalThis.setTimeout(() => {
            if (super.connectionState === 'closed') return;
            this.#failed = true;
            globalThis.forcedFailures++;
            this.dispatchEvent(new globalThis.Event('connectionstatechange'));
          }, 0);
        }

        get connectionState() {
          return super.connectionState === 'closed' || !this.#failed ? super.connectionState : 'failed';
        }
      };
    });
  }
  await page.goto(origin);
  return page;
}

async function status(page, label, expected) {
  await page.waitForFunction(({ label, expected }) =>
    globalThis.document.querySelector('output[aria-label="' + label + '"]')?.textContent === expected,
  { label, expected }, { timeout: 15_000 });
}

async function login(page, passphrase) {
  await page.getByLabel('Owner passphrase').fill(passphrase);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await status(page, 'Activity', 'Signed in.');
}

async function ready(owner, guest) {
  await Promise.all([owner, guest].map(async (page) => {
    await status(page, 'Connection state', 'connected');
    await status(page, 'Connection transport', 'HTTPS relay');
  }));
}

async function send(page, message) {
  await page.getByLabel('Message').fill(message);
  await page.getByRole('button', { name: 'Send text', exact: true }).click();
}

async function check(browser, mode, origins, stores) {
  const errors = [];
  const [owner, guest] = await Promise.all([
    pageAt(browser, origins[0], true, errors), pageAt(browser, origins[1], false, errors),
  ]);
  try {
    const seen = [];
    guest.on('request', (request) => {
      if (request.method() === 'POST' && request.resourceType() === 'fetch' && request.postData()) {
        const body = request.postDataJSON();
        if (body?.relay) seen.push(request);
      }
    });
    await login(owner, passphrases[0]);
    if (mode === 'Federation') await login(guest, passphrases[1]);

    let dropped = false;
    await owner.route('**/api/**', async (route) => {
      const batch = route.request().postDataJSON()?.relay?.frames;
      if (dropped || !batch?.length) return route.continue();
      const response = await route.fetch();
      assert.equal(response.ok(), true);
      dropped = true;
      await route.abort();
    });

    await owner.getByRole('button', { name: 'Create room', exact: true }).click();
    await status(owner, 'Guest seat', 'Waiting for a guest');
    const code = await owner.getByLabel('Share invitation').inputValue();
    await guest.getByLabel('Invitation code').fill(code);
    const started = performance.now();
    await guest.getByRole('button', { name: 'Join room', exact: true }).click();
    await ready(owner, guest);
    const setupMs = performance.now() - started;
    assert.equal(await owner.evaluate(() => globalThis.forcedFailures), 1);
    assert.ok(seen.length);
    if (mode === 'Federation') {
      assert.notEqual(stores[0], stores[1]);
      const { roomId } = decodeSmartRoomCode(code, true);
      assert.ok(await stores[0].read('room:' + roomId));
      assert.equal(await stores[1].read('room:' + roomId), null);
      assert.equal(seen[0].url(), origins[0] + '/api/federation/peer');
      const headers = await seen[0].allHeaders();
      assert.equal(headers.cookie, undefined);
      assert.ok(headers.authorization?.startsWith('Bearer bg1_'));
    }

    await send(owner, 'first via relay');
    await send(owner, 'second via relay');
    const first = guest.getByText('first via relay', { exact: true });
    const second = guest.getByText('second via relay', { exact: true });
    await second.waitFor({ timeout: 6000 });
    assert.equal(dropped, true);
    assert.equal(await first.count(), 1);
    assert.equal(await second.count(), 1);
    assert.ok(await first.evaluate((node) => node.nextElementSibling?.textContent === 'second via relay'));

    await send(guest, 'reply via relay');
    await owner.getByText('reply via relay', { exact: true }).waitFor({ timeout: 6000 });
    await guest.getByRole('button', { name: 'Send sample bytes' }).click();
    await owner.getByText('Bytes 0, 128, 255', { exact: true }).waitFor({ timeout: 6000 });

    const pings = [];
    for (const sender of [owner, guest, owner]) {
      await sender.getByRole('button', { name: 'Ping', exact: true }).click();
      await sender.waitForFunction(() => {
        const button = globalThis.document.getElementById('ping');
        const notice = globalThis.document.getElementById('notice');
        return !button.disabled && /^Round trip [0-9.]+ ms$/.test(notice.textContent);
      }, undefined, { timeout: 6000 });
      pings.push(parseFloat((await sender.locator('#notice').textContent()).split(' ')[2]));
    }
    assert.equal(await first.count(), 1);
    assert.equal(await second.count(), 1);

    await Promise.all([owner, guest].map((page) => page.getByRole('button', { name: 'Mark ready' }).click()));
    await status(owner, 'Readiness', 'Both ready');
    await guest.reload();
    await ready(owner, guest);
    await status(owner, 'Readiness', 'Waiting for readiness');
    await status(guest, 'Readiness', 'Waiting for readiness');
    await send(owner, 'new generation');
    await guest.getByText('new generation', { exact: true }).waitFor({ timeout: 6000 });
    assert.equal(await guest.getByText('first via relay', { exact: true }).count(), 0);
    await guest.getByRole('button', { name: 'Leave room', exact: true }).click();
    await status(owner, 'Guest seat', 'Waiting for a guest');
    assert.deepEqual(errors, []);
    process.stdout.write(mode + ' HTTPS fallback passed on ' + browser.browserType().name() + ' ' + browser.version() +
      ' (loopback, one injected WebRTC failure). Setup ' + setupMs.toFixed(1) + ' ms. Ping samples ' + pings.join(', ') + ' ms' +
      '. Ordered text, retry after a lost HTTP response, binary, readiness, reload and leave passed.\n');
  } finally {
    await Promise.all([owner.context().close(), guest.context().close()]);
  }
}

const browser = await launchBrowser();
try {
  const rooms = await serveRoomsDemo({ passphrase: passphrases[0] });
  try { await check(browser, 'Rooms', [rooms.url, rooms.url]); } finally { await rooms.close(); }
  const federation = await serveFederationPair({ passphrases });
  try {
    await check(browser, 'Federation', federation.instances.map(({ origin }) => origin), federation.instances.map(({ store }) => store));
  } finally {
    await federation.close();
  }
} finally {
  await browser.close();
}
