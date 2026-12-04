import assert from 'node:assert/strict';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { launchBrowser } from './browser-launch.mjs';
import { decodeSmartRoomCode, encodeSmartRoomCode } from '@backyard-connect/federation';
import { MANAGED_TURN_TLS, MANAGED_TURN_UDP } from '@backyard-connect/signaling';
import { serveFederationPair } from '../examples/federation-demo/serve.mjs';

const passphrases = ['fixture alpha owner passphrase', 'fixture bravo owner passphrase'];
let turnOnline = true;
let turnGrants = 0;
const demo = await serveFederationPair({
  passphrases,
  issueTurn: async () => {
    turnGrants++;
    if (!turnOnline) throw new Error('fixture provider failure');
    return { iceServers: [{ urls: [MANAGED_TURN_UDP, MANAGED_TURN_TLS], username: 'fixture', credential: 'fixture' }] };
  },
});
const [a, b] = demo.instances;
const pageErrors = [];
let browser;

async function open(origin) {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.addInitScript(() => {
    const Peer = globalThis.RTCPeerConnection;
    globalThis.demoPeers = [];
    globalThis.demoTurnUrls = [];
    globalThis.RTCPeerConnection = class extends Peer {
      constructor(config) {
        const servers = config?.iceServers ?? [];
        const turn = servers.filter(({ urls }) => [urls].flat().some((url) => /^turns?:/.test(url)));
        super({ ...config, iceServers: servers.filter((entry) => !turn.includes(entry)) });
        globalThis.demoTurnUrls.push(turn.flatMap(({ urls }) => urls));
        globalThis.demoPeers.push(this);
      }
    };
  });
  await page.goto(origin);
  return page;
}

async function output(page, label, value) {
  await page.waitForFunction(({ label, value }) => {
    const matching = [...globalThis.document.querySelectorAll('output')].find((node) => node.getAttribute('aria-label') === label);
    return matching?.textContent === value;
  }, { label, value }, { timeout: 18_000 });
}

async function login(page, passphrase) {
  await page.getByLabel('Owner passphrase').fill(passphrase);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function join(page, code) {
  await page.getByLabel('Invitation code').fill(code);
  await page.getByRole('button', { name: 'Join room', exact: true }).click();
}

async function send(page, text) {
  await page.getByLabel('Message').fill(text);
  await page.getByRole('button', { name: 'Send text' }).click();
}

async function connected(...pages) {
  await Promise.all(pages.map((page) => output(page, 'Connection state', 'connected')));
}

async function noNativePeerLeft(page) {
  await page.waitForFunction(() => globalThis.demoPeers.length > 0 &&
    globalThis.demoPeers.every((peer) => peer.connectionState === 'closed'), undefined, { timeout: 8000 });
}

try {
  assert.notEqual(a.origin, b.origin);
  assert.notEqual(a.store, b.store);
  browser = await launchBrowser();
  const [owner, joining] = await Promise.all([open(a.origin), open(b.origin)]);
  await joining.route(a.origin + '/api/federation/peer', async (route) => {
    // Leave time for the creator's offer to reach the mailbox before the guest creates its peer.
    if (turnOnline && route.request().postDataJSON()?.action === 'turn') await delay(800);
    await route.continue();
  });
  const remoteTraffic = [];
  joining.on('request', (request) => {
    if (request.url() === a.origin + '/api/federation/peer' && request.method() === 'POST') remoteTraffic.push(request);
  });

  await login(owner, passphrases[0]);
  await output(owner, 'Activity', 'Signed in.');
  await owner.getByRole('button', { name: 'Create room', exact: true }).click();
  await output(owner, 'Guest seat', 'Waiting for a guest');
  const code = await owner.getByLabel('Share invitation').inputValue();
  const invite = decodeSmartRoomCode(code, true);
  assert.equal(invite.origin, a.origin);
  assert.ok(await a.store.read('room:' + invite.roomId));
  assert.equal(await b.store.read('room:' + invite.roomId), null);

  await join(joining, code);
  await output(joining, 'Activity', 'The credentials are invalid or the session has ended.');
  assert.equal(remoteTraffic.length, 0, 'The client contacted A before authenticating at home');
  await login(joining, passphrases[0]);
  await output(joining, 'Activity', 'The credentials are invalid or the session has ended.');
  await login(joining, passphrases[1]);
  await output(joining, 'Activity', 'Signed in.');

  const mismatch = encodeSmartRoomCode({
    ...invite, compatibility: { ...invite.compatibility, appVersion: '2.0.0' },
  }, true);
  await join(joining, mismatch);
  await output(joining, 'Activity', 'This room requires a compatible application version.');
  assert.equal(remoteTraffic.length, 0, 'A compatibility mismatch reached the creator');

  await join(joining, code);
  await connected(owner, joining);
  assert.equal(turnGrants, 2, 'Both seats obtained their own TURN grant');
  await Promise.all([owner, joining].map((page) => output(page, 'Connection path', 'Direct WebRTC')));
  for (const page of [owner, joining]) {
    assert.deepEqual(await page.evaluate(() => globalThis.demoTurnUrls[0]), [MANAGED_TURN_UDP, MANAGED_TURN_TLS]);
  }
  assert.equal(new globalThis.URL(owner.url()).origin, a.origin);
  assert.equal(new globalThis.URL(joining.url()).origin, b.origin);
  const firstJoin = remoteTraffic.find((request) => request.postDataJSON().action === 'join');
  assert.ok(firstJoin, 'The joining browser should contact A directly');
  assert.equal((await firstJoin.allHeaders()).cookie, undefined);
  assert.equal((await firstJoin.allHeaders()).origin, b.origin);
  const sync = remoteTraffic.find((request) => request.postDataJSON().action === 'sync');
  assert.ok(sync, 'The joining browser should poll the same remote origin');
  const peerHeaders = await sync.allHeaders();
  assert.equal(peerHeaders.cookie, undefined);
  assert.ok(peerHeaders.authorization?.startsWith('Bearer bg1_'), 'Only a scoped guest credential should cross origins');

  await send(owner, 'from instance A');
  await joining.getByText('from instance A', { exact: true }).waitFor();
  await send(joining, 'from instance B');
  await owner.getByText('from instance B', { exact: true }).waitFor();
  await joining.getByRole('button', { name: 'Send sample bytes' }).click();
  await owner.getByText('Bytes 0, 128, 255', { exact: true }).waitFor();
  await Promise.all([owner, joining].map((page) => page.getByRole('button', { name: 'Mark ready' }).click()));
  await Promise.all([owner, joining].map((page) => output(page, 'Readiness', 'Both ready')));

  const ice = await owner.evaluate(async () => {
    const stats = await globalThis.demoPeers.at(-1).getStats();
    const transport = [...stats.values()].find((item) => item.type === 'transport' && item.selectedCandidatePairId);
    const pair = stats.get(transport?.selectedCandidatePairId) ??
      [...stats.values()].find((item) => item.type === 'candidate-pair' && item.selected === true);
    return [stats.get(pair?.localCandidateId)?.candidateType, stats.get(pair?.remoteCandidateId)?.candidateType];
  });
  assert.ok(ice.every(Boolean), 'Expected the selected ICE pair types');

  turnOnline = false;
  await joining.reload();
  await connected(owner, joining);
  await owner.waitForFunction(() => globalThis.demoPeers.length === 2, undefined, { timeout: 8000 });
  assert.deepEqual(await owner.evaluate(() => globalThis.demoTurnUrls.at(-1)), []);
  assert.deepEqual(await joining.evaluate(() => globalThis.demoTurnUrls.at(-1)), []);
  assert.equal(turnGrants, 4, 'A new generation requests fresh grants');
  process.stdout.write('Managed TURN configuration reached both peers before ICE. A simulated TURN issuer outage recovered on the direct path.\n');
  await Promise.all([owner, joining].map((page) => output(page, 'Readiness', 'Waiting for readiness')));
  await send(joining, 'after remote recovery');
  await owner.getByText('after remote recovery', { exact: true }).waitFor();
  assert.equal(await b.store.read('room:' + invite.roomId), null);

  await joining.getByRole('button', { name: 'Leave room', exact: true }).click();
  await output(joining, 'Activity', 'Left room.');
  await output(owner, 'Guest seat', 'Waiting for a guest');
  await noNativePeerLeft(joining);
  await noNativePeerLeft(owner);
  await owner.getByRole('button', { name: 'Leave room', exact: true }).click();
  await output(owner, 'Activity', 'Left room.');
  assert.equal(await a.store.read('room:' + invite.roomId), null);
  assert.deepEqual(pageErrors, []);
  process.stdout.write('Federation browser flow passed on ' + browser.browserType().name() + ' ' + browser.version() +
    ' across two isolated local instances: local login, direct CORS signaling, text and binary, readiness, reload, and leave. ICE ' +
    ice.join(' / ') + '.\n');
} finally {
  try { await browser?.close(); } finally { await demo.close(); }
}
