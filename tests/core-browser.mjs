import assert from 'node:assert/strict';
import process from 'node:process';
import { launchBrowser } from './browser-launch.mjs';
import { serveDemo } from '../examples/basic-p2p/serve.mjs';

const demo = await serveDemo();
let browser;
let remoteBrowser;
const errors = [];

async function pageFor(context, showDemo) {
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const NativePeer = globalThis.RTCPeerConnection;
    globalThis.nativePeers = [];
    globalThis.RTCPeerConnection = class extends NativePeer {
      constructor(configuration) {
        super(configuration);
        globalThis.nativePeers.push(this);
      }
    };
  });
  if (!showDemo) await page.route('**/client.mjs', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.goto(demo.url);
  assert.ok(await page.evaluate(() => typeof globalThis.RTCPeerConnection === 'function'),
    'This browser build exposes no native RTCPeerConnection');
  return page;
}

async function withTwoPages(run, showDemo = false) {
  const first = await browser.newContext();
  const second = await (remoteBrowser ?? browser).newContext();
  try {
    const [left, right] = await Promise.all([pageFor(first, showDemo), pageFor(second, showDemo)]);
    await run(left, right);
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
}

async function writeSignals(source, destination) {
  await source.waitForFunction(() =>
    JSON.parse(globalThis.document.getElementById('outgoing').value)
      .some((signal) => signal.kind === 'candidate' && signal.candidate === null),
  undefined, { timeout: 15_000 });
  const signals = JSON.parse(await source.getByLabel('Outgoing signals').inputValue());
  const candidates = signals.filter((signal) => signal.kind === 'candidate');
  const description = signals.find((signal) => signal.kind === 'description');
  assert.ok(description);
  assert.ok(candidates.some((signal) => signal.candidate?.candidate));
  // Deliberately deliver ICE and the completion marker before SDP and replay the batch.
  await destination.getByLabel('Incoming signals').fill(JSON.stringify([...candidates.reverse(), description, ...candidates, description]));
  await destination.getByRole('button', { name: 'Apply signals' }).click();
  await destination.getByText('Signals applied', { exact: true }).waitFor({ timeout: 5000 });
}

async function waitForState(page, state) {
  await page.waitForFunction((expected) => globalThis.document.getElementById('state').textContent === expected,
    state, { timeout: 15_000 });
}

async function checkNativeCleanup(page) {
  await page.waitForFunction(() => globalThis.nativePeers.length > 0 &&
    globalThis.nativePeers.every((peer) => peer.connectionState === 'closed'), undefined, { timeout: 5000 });
}

async function manualDemo(left, right) {
  await left.getByRole('button', { name: 'Start offer' }).click();
  await writeSignals(left, right);
  await writeSignals(right, left);
  await Promise.all([waitForState(left, 'connected'), waitForState(right, 'connected')]);
  await left.getByLabel('Message', { exact: true }).fill('Manual signaling 🌱');
  await left.getByRole('button', { name: 'Send text' }).click();
  await right.getByText('Manual signaling 🌱', { exact: true }).waitFor({ timeout: 5000 });
  await left.getByRole('button', { name: 'Ping', exact: true }).click();
  await left.getByText(/Round trip .* ms/).waitFor({ timeout: 5000 });
  await left.getByRole('button', { name: 'Disconnect' }).click();
  await Promise.all([waitForState(left, 'closed'), waitForState(right, 'closed')]);
  await Promise.all([checkNativeCleanup(left), checkNativeCleanup(right)]);
  process.stdout.write('Manual demo: reordered and duplicate signaling, text, ping, and peer cleanup passed\n');
}

async function adapterPair(left, right, unreliable) {
  for (const [page, remote] of [[left, right], [right, left]]) {
    await page.exposeFunction('deliverSignal', (message) => remote.evaluate(
      (signal) => globalThis.browserLink.accept(signal), message,
    ));
    await page.evaluate(async ({ unreliable, constrained }) => {
      const { createPeer } = await import('/core.js');
      let handle;
      const link = {
        accept: (signal) => handle(signal),
        messages: [],
        errors: [],
        states: [],
        unsubscriptions: 0,
      };
      const peer = createPeer({
        unreliable,
        maxPayloadBytes: constrained ? 16 : 64,
        maxBufferedBytes: constrained ? 9 : 1024,
        setupTimeoutMs: 12_000,
        signaling: {
          send: (signal) => globalThis.deliverSignal(signal),
          subscribe(listener) {
            handle = listener;
            return () => { handle = undefined; link.unsubscriptions++; };
          },
        },
      });
      peer.onMessage((payload, delivery) => {
        if (payload.kind === 'binary') link.messages.push({ kind: payload.kind, value: Array.from(payload.value), delivery });
        else link.messages.push({ ...payload, delivery });
      });
      peer.onStateChange((state) => link.states.push(state));
      peer.onError((error) => link.errors.push({ code: error.code, message: error.message }));
      globalThis.browserLink = { ...link, peer, getUnsubscriptions: () => link.unsubscriptions };
    }, { unreliable, constrained: page === right });
  }
  await left.evaluate(() => globalThis.browserLink.peer.start());
  for (const page of [left, right]) {
    await page.waitForFunction(() => globalThis.browserLink.peer.state === 'connected', undefined, { timeout: 15_000 });
    if (unreliable) await page.waitForFunction(() => globalThis.browserLink.peer.deliveryModes.has('unreliable'));
  }
  const outcomes = await left.evaluate((unreliable) => {
    const { peer } = globalThis.browserLink;
    return [
      peer.send({ kind: 'text', value: 'hello' }),
      peer.send({ kind: 'json', value: { count: 1 } }),
      peer.send({ kind: 'binary', value: Uint8Array.of(9, 0, 255, 7).subarray(1, 3) }),
      peer.send({ kind: 'json', value: Infinity }),
      peer.send({ kind: 'text', value: 'x'.repeat(65) }),
      peer.send({ kind: 'text', value: 'x'.repeat(17) }),
      peer.send({ kind: 'text', value: 'tick' }, 'unreliable'),
      [...peer.deliveryModes].includes('unreliable') === unreliable,
    ];
  }, unreliable);
  assert.deepEqual(outcomes, [
    { ok: true }, { ok: true }, { ok: true },
    { ok: false, reason: 'invalid-payload' },
    { ok: false, reason: 'too-large' },
    { ok: true },
    unreliable ? { ok: true } : { ok: false, reason: 'unsupported-delivery' },
    true,
  ]);
  await right.waitForFunction(() => globalThis.browserLink.messages.length >= 3 && globalThis.browserLink.errors.length >= 1);
  if (unreliable) {
    // One initial unreliable message may be lost. Bounded repeat treats that as valid transport behavior.
    for (let attempt = 0; attempt < 5; attempt++) {
      if (await right.evaluate(() => globalThis.browserLink.messages.some((entry) => entry.delivery === 'unreliable'))) break;
      await left.evaluate(() => globalThis.browserLink.peer.send({ kind: 'text', value: 'tick' }, 'unreliable'));
      await right.waitForFunction(
        () => globalThis.browserLink.messages.some((entry) => entry.delivery === 'unreliable'),
        undefined, { timeout: 750 },
      ).catch(() => {});
    }
    await right.waitForFunction(() => globalThis.browserLink.messages.some((entry) => entry.delivery === 'unreliable'),
      undefined, { timeout: 3000 });
  }
  const received = await right.evaluate(() => ({
    messages: globalThis.browserLink.messages,
    errors: globalThis.browserLink.errors,
    pressure: globalThis.browserLink.peer.send({ kind: 'text', value: 'x'.repeat(9) }),
    reply: globalThis.browserLink.peer.send({ kind: 'text', value: 'ok' }),
  }));
  assert.deepEqual(received.messages.filter((entry) => entry.delivery === 'reliable'), [
    { kind: 'text', value: 'hello', delivery: 'reliable' },
    { kind: 'json', value: { count: 1 }, delivery: 'reliable' },
    { kind: 'binary', value: [0, 255], delivery: 'reliable' },
  ]);
  assert.deepEqual(received.errors.map(({ code }) => code), ['protocol']);
  assert.deepEqual(received.pressure, { ok: false, reason: 'backpressure' });
  assert.deepEqual(received.reply, { ok: true });
  await left.waitForFunction(() => globalThis.browserLink.messages.some(({ value }) => value === 'ok'));
  const { rtt, path } = await left.evaluate(async () => ({
    rtt: await globalThis.browserLink.peer.ping(),
    path: await globalThis.browserLink.peer.getIcePath(),
  }));
  assert.ok(Number.isFinite(rtt) && rtt >= 0);
  const diagnostic = path ? undefined : await left.evaluate(async () => {
    const connection = globalThis.nativePeers[0];
    const stats = await connection.getStats();
    return {
      hasSelectedPairMethod: typeof connection.sctp?.transport.iceTransport.getSelectedCandidatePair === 'function',
      relevant: [...stats.values()].filter(({ type }) => type === 'transport' || type === 'candidate-pair')
        .map(({ type, selected, nominated, state, selectedCandidatePairId, bytesSent }) =>
          ({ type, selected, nominated, state, reportsSelectedId: Boolean(selectedCandidatePairId), bytesSent })),
    };
  });
  assert.ok(path, JSON.stringify(diagnostic));
  const types = [path.localCandidateType, path.remoteCandidateType];
  assert.ok(types.every((type) => ['host', 'prflx'].includes(type)), JSON.stringify(types));

  await left.evaluate(() => {
    const peer = globalThis.browserLink.peer;
    peer.disconnect();
    peer.disconnect();
  });
  for (const page of [left, right]) {
    await page.waitForFunction(() => globalThis.browserLink.peer.state === 'closed', undefined, { timeout: 15_000 });
    assert.deepEqual(await page.evaluate(() => ({
      unsubscriptions: globalThis.browserLink.getUnsubscriptions(),
      states: globalThis.browserLink.states,
      result: globalThis.browserLink.peer.send({ kind: 'text', value: 'late' }),
      modes: [...globalThis.browserLink.peer.deliveryModes],
    })), { unsubscriptions: 1, states: ['connected', 'closed'], result: { ok: false, reason: 'not-connected' }, modes: [] });
    await checkNativeCleanup(page);
  }
  process.stdout.write('Adapter pair (' + (unreliable ? 'reliable + unreliable' : 'reliable only') +
    '): delivery, limits, backpressure, cleanup, ' + types.join(' / ') + ', RTT ' + rtt.toFixed(2) + ' ms\n');
}

async function failureCases(page) {
  const result = await page.evaluate(async () => {
    const { createPeer } = await import('/core.js');
    const observe = (peer) => new Promise((resolve) => {
      const faults = [];
      peer.onError((error) => faults.push(error.code));
      peer.onStateChange((state) => { if (state === 'failed') resolve(faults); });
    });
    const timeout = createPeer({ setupTimeoutMs: 500 });
    const timedOut = observe(timeout);
    await timeout.start();
    const first = await timedOut;
    let unsubscribed = false;
    const adapter = createPeer({
      signaling: {
        subscribe: () => () => { unsubscribed = true; },
        send: async () => { throw new Error('Fixture transport failed'); },
      },
    });
    const sendFailed = observe(adapter);
    const malformed = adapter.acceptSignal({ version: 999 }).catch((error) => error.code);
    await adapter.start();
    const second = await sendFailed;
    return { first, second, malformed: await malformed, unsubscribed };
  });
  assert.deepEqual(result, { first: ['transport'], second: ['protocol', 'signaling'], malformed: 'protocol', unsubscribed: true });
  await checkNativeCleanup(page);
  process.stdout.write('Failure cases: setup timeout, malformed signaling, adapter failure and cleanup passed\n');
}

try {
  browser = await launchBrowser();
  const remoteEngine = process.env.BACKYARD_PEER_BROWSER_ENGINE;
  if (remoteEngine) {
    remoteBrowser = await launchBrowser(remoteEngine);
    process.stdout.write('Remote browser: ' + remoteBrowser.browserType().name() + ' ' + remoteBrowser.version() + '\n');
  }
  process.stdout.write('Browser: ' + browser.browserType().name() + ' ' + browser.version() + '\n');
  await withTwoPages(manualDemo, true);
  await withTwoPages((left, right) => adapterPair(left, right, true));
  await withTwoPages((left, right) => adapterPair(left, right, false));
  await withTwoPages((left) => failureCases(left));
  assert.deepEqual(errors, []);
} finally {
  try { await Promise.all([browser?.close(), remoteBrowser?.close()]); } finally { await demo.close(); }
}
