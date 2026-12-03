import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { launchBrowser } from './browser-launch.mjs';
import { createClient } from 'redis';
import { createRedisStore } from '@backyard-connect/redis';
import { serveRoomsDemo } from '../examples/rooms-demo/serve.mjs';

const live = process.env.BACKYARD_ROOMS_TEST_ORIGIN;
const redisUrl = process.env.BACKYARD_TEST_REDIS_URL;
const passphrase = live ? process.env.BACKYARD_OWNER_PASSPHRASE : 'local Rooms browser fixture passphrase';
if (!passphrase) throw new Error('Set a disposable owner passphrase for the hosted Rooms check');
if (live && (!live.startsWith('https://') || new globalThis.URL(live).origin !== live)) {
  throw new Error('Use the exact disposable HTTPS origin for the hosted Rooms check');
}

let demo;
let redis;
let browser;
let clockOffset = 0;
const pageErrors = [];

async function openBrowserPage() {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.addInitScript(() => {
    const Native = globalThis.RTCPeerConnection;
    globalThis.nativeRoomConnections = [];
    globalThis.RTCPeerConnection = class extends Native {
      constructor(options) {
        super(options);
        globalThis.nativeRoomConnections.push(this);
      }
    };
  });
  await page.goto(live ?? demo.url);
  return { page, context };
}

async function match(page, label, value, timeout = 15_000) {
  await page.waitForFunction(({ label, value }) => {
    const node = [...globalThis.document.querySelectorAll('output')].find((out) => out.getAttribute('aria-label') === label);
    return node?.textContent === value;
  }, { label, value }, { timeout });
}

async function join(page, invitation) {
  await page.getByLabel('Invitation code').fill(invitation);
  await page.getByRole('button', { name: 'Join room', exact: true }).click();
}

async function send(page, message) {
  await page.getByLabel('Message').fill(message);
  await page.getByRole('button', { name: 'Send text' }).click();
}

async function connected(first, second) {
  await Promise.all([match(first, 'Connection state', 'connected'), match(second, 'Connection state', 'connected')]);
}

async function allNativeClosed(page) {
  await page.waitForFunction(() => globalThis.nativeRoomConnections.length > 0 && globalThis.nativeRoomConnections.every(
    (connection) => connection.connectionState === 'closed',
  ), undefined, { timeout: 6000 });
}

function observeExpiredSync(page) {
  return page.waitForResponse(async (response) => {
    const request = response.request();
    return response.ok() && request.url().endsWith('/api/rooms') &&
      request.postDataJSON()?.action === 'sync' && (await response.json()).signalingExpired === true;
  }, { timeout: 15_000 });
}

async function checkSignalingExpiry(owner) {
  const { page: waitingGuest } = await openBrowserPage();
  // Hold the owner's polls so the guest can miss its offer, without faking signaling or WebRTC.
  const holdOwnerSync = (route) => route.request().postDataJSON()?.action === 'sync'
    ? route.abort() : route.continue();
  await owner.route('**/api/rooms', holdOwnerSync);
  await owner.getByRole('button', { name: 'Create room', exact: true }).click();
  await match(owner, 'Guest seat', 'Waiting for a guest');
  await join(waitingGuest, await owner.getByLabel('Share invitation').inputValue());
  await match(waitingGuest, 'Activity', 'Joined room.');
  await match(waitingGuest, 'Connection state', 'connecting');
  const expires = observeExpiredSync(waitingGuest);
  clockOffset += 120_000;
  await expires;
  await match(waitingGuest, 'Connection state', 'failed');
  await match(waitingGuest, 'Activity', 'Connection setup expired. Select Reconnect to try again.');
  await allNativeClosed(waitingGuest);
  await observeExpiredSync(waitingGuest);
  assert.equal(await waitingGuest.evaluate(() => globalThis.nativeRoomConnections.length), 1);

  await owner.unroute('**/api/rooms', holdOwnerSync);
  await waitingGuest.getByRole('button', { name: 'Reconnect', exact: true }).click();
  await connected(owner, waitingGuest);
  assert.equal(await waitingGuest.evaluate(() => globalThis.nativeRoomConnections.length), 2);
  await send(waitingGuest, 'after signaling expiry recovery');
  await owner.getByText('after signaling expiry recovery', { exact: true }).waitFor({ timeout: 5000 });

  await Promise.all([owner, waitingGuest].map((page) => page.getByRole('button', { name: 'Mark ready' }).click()));
  await Promise.all([owner, waitingGuest].map((page) => match(page, 'Readiness', 'Both ready')));
  const normalExpiry = Promise.all([observeExpiredSync(owner), observeExpiredSync(waitingGuest)]);
  clockOffset += 120_000;
  await normalExpiry;
  await connected(owner, waitingGuest);
  await Promise.all([owner, waitingGuest].map((page) => match(page, 'Readiness', 'Both ready')));
  assert.equal(await waitingGuest.evaluate(() => globalThis.nativeRoomConnections.length), 2);
  await send(owner, 'after established mailbox expiry');
  await waitingGuest.getByText('after established mailbox expiry', { exact: true }).waitFor({ timeout: 5000 });

  await owner.getByRole('button', { name: 'Leave room', exact: true }).click();
  await match(owner, 'Activity', 'Left room.');
  await allNativeClosed(waitingGuest);
  process.stdout.write('Rooms signaling expiry regression passed: missing offer, explicit reconnect, and normal expiry after connection.\n');
}

try {
  let store;
  if (!live && redisUrl) {
    redis = createClient({ url: redisUrl, socket: { connectTimeout: 5000, reconnectStrategy: false } });
    redis.on('error', () => {});
    await redis.connect();
    store = createRedisStore({ command: (args) => redis.sendCommand([...args]), namespace: 'rooms-ui-' + randomUUID() });
  }
  if (!live) demo = await serveRoomsDemo({ passphrase, store, now: () => Date.now() + clockOffset });
  browser = await launchBrowser();
  const [{ page: owner, context: ownerContext }, { page: guest, context: guestContext }, { page: third }] =
    await Promise.all([openBrowserPage(), openBrowserPage(), openBrowserPage()]);
  await owner.getByLabel('Owner passphrase').fill(passphrase);
  await owner.getByRole('button', { name: 'Sign in', exact: true }).click();
  await match(owner, 'Activity', 'Signed in.');
  const ownerCookie = (await ownerContext.cookies()).find(({ name }) => name.includes('backyard-owner'));
  assert.ok(ownerCookie?.httpOnly && ownerCookie.sameSite === 'Strict', 'Expected a protected owner cookie');
  assert.equal(ownerCookie.secure, Boolean(live));

  await owner.getByRole('button', { name: 'Create room', exact: true }).click();
  await match(owner, 'Guest seat', 'Waiting for a guest');
  const invitation = await owner.getByLabel('Share invitation').inputValue();
  assert.equal(invitation.length, 89);
  await join(guest, invitation);
  await connected(owner, guest);
  assert.equal((await guestContext.cookies()).some(({ name }) => name.includes('backyard-owner')), false);
  const path = await owner.evaluate(async () => {
    const current = globalThis.nativeRoomConnections.at(-1);
    const stats = await current.getStats();
    const selected = [...stats.values()].find(({ type, selectedCandidatePairId }) => type === 'transport' && selectedCandidatePairId);
    const pair = stats.get(selected?.selectedCandidatePairId) ??
      [...stats.values()].find((item) => item.type === 'candidate-pair' && item.selected === true);
    return [stats.get(pair?.localCandidateId)?.candidateType, stats.get(pair?.remoteCandidateId)?.candidateType];
  });
  assert.ok(path.every(Boolean), 'Expected the selected ICE candidate types');

  await join(third, invitation);
  await match(third, 'Activity', 'This room already has a guest.');
  await send(owner, 'from owner');
  await guest.getByText('from owner', { exact: true }).waitFor({ timeout: 5000 });
  await send(guest, 'from guest');
  await owner.getByText('from guest', { exact: true }).waitFor({ timeout: 5000 });
  await owner.getByRole('button', { name: 'Send sample bytes' }).click();
  await guest.getByText('Bytes 0, 128, 255', { exact: true }).waitFor({ timeout: 5000 });
  await Promise.all([owner, guest].map((page) => page.getByRole('button', { name: 'Mark ready' }).click()));
  await Promise.all([owner, guest].map((page) => match(page, 'Readiness', 'Both ready')));
  await guest.getByRole('button', { name: 'Ping', exact: true }).click();
  await guest.getByText(/^Round trip .* ms$/).waitFor({ timeout: 5000 });

  await guest.reload();
  await connected(owner, guest);
  await owner.waitForFunction(() => globalThis.nativeRoomConnections.length === 2, undefined, { timeout: 5000 });
  await guest.getByText('Waiting for readiness', { exact: true }).waitFor({ timeout: 5000 });
  await send(guest, 'after reload');
  await owner.getByText('after reload', { exact: true }).waitFor({ timeout: 5000 });

  await guest.getByRole('button', { name: 'Leave room', exact: true }).click();
  await match(guest, 'Activity', 'Left room.');
  await match(owner, 'Guest seat', 'Waiting for a guest');
  await allNativeClosed(guest);
  await allNativeClosed(owner);
  await join(third, invitation);
  await match(third, 'Activity', 'That invitation is invalid or has expired.');
  await owner.getByRole('button', { name: 'New invitation', exact: true }).click();
  await match(owner, 'Activity', 'New invitation created.');
  await join(third, await owner.getByLabel('Share invitation').inputValue());
  await connected(owner, third);
  await owner.getByRole('button', { name: 'Leave room', exact: true }).click();
  await match(owner, 'Activity', 'Left room.');
  await third.getByRole('heading', { name: 'Room', exact: true }).waitFor({ state: 'hidden', timeout: 15_000 });
  await allNativeClosed(owner);
  await allNativeClosed(third);
  if (!live && !store) await checkSignalingExpiry(owner);
  assert.deepEqual(pageErrors, []);
  process.stdout.write('Rooms browser flow passed on ' + browser.browserType().name() + ' ' + browser.version() + ' (' +
    (live ? 'hosted HTTPS' : store ? 'loopback, Redis' : 'loopback, memory') +
    '): owner login, guest admission, third-seat rejection, text, binary, readiness, ping, reload/reconnect, leave and replacement. ICE ' + path.join(' / ') + '.\n');
} finally {
  try {
    await browser?.close();
    await demo?.close();
  } finally {
    if (redis?.isOpen) redis.destroy();
  }
}
