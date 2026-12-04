import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import process from 'node:process';
import { launchBrowser } from '../../tests/browser-launch.mjs';
import { createMailbox } from './vercel-probe/api/mailbox.mjs';

const servers = [];
const iceServers = JSON.parse(process.env.BACKYARD_ICE_SERVERS ?? '[]');
const policy = process.env.BACKYARD_ICE_POLICY ?? 'all';
const requireSrflx = process.env.BACKYARD_ICE_REQUIRE_SRFLX === '1';
assert.ok(Array.isArray(iceServers), 'ICE servers must be a JSON array');
assert.ok(['all', 'relay'].includes(policy), 'ICE policy must be all or relay');

async function listen(handler) {
  const server = createServer(handler);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  servers.push(server);
  return 'http://127.0.0.1:' + server.address().port;
}

async function gather(page, role, remote) {
  return page.evaluate(async ({ role, remote }) => {
    const connection = globalThis.connection;
    if (remote) await connection.setRemoteDescription(remote);
    const description = role === 'offer' ? await connection.createOffer() : await connection.createAnswer();
    await connection.setLocalDescription(description);
    if (connection.iceGatheringState !== 'complete') {
      await new Promise((resolve, reject) => {
        const onChange = () => {
          if (connection.iceGatheringState === 'complete') finish(resolve);
        };
        const timer = globalThis.setTimeout(() => finish(() => reject(new Error('ICE gathering timed out'))), 15_000);
        const finish = (callback) => {
          globalThis.clearTimeout(timer);
          connection.removeEventListener('icegatheringstatechange', onChange);
          callback();
        };
        connection.addEventListener('icegatheringstatechange', onChange);
        onChange();
      });
    }
    return connection.localDescription.toJSON();
  }, { role, remote });
}

async function checkIce(left, right) {
  const options = { iceServers, iceTransportPolicy: policy };
  for (const page of [left, right]) {
    await page.evaluate((config) => {
      globalThis.received = undefined;
      globalThis.connection = new globalThis.RTCPeerConnection(config);
    }, options);
  }
  await right.evaluate(() => {
    globalThis.connection.addEventListener('datachannel', ({ channel }) => {
      channel.addEventListener('message', ({ data }) => {
        globalThis.received = data;
        channel.send(data);
      });
    });
  });
  await left.evaluate(() => {
    const channel = globalThis.connection.createDataChannel('probe');
    globalThis.channel = channel;
    globalThis.roundTripMs = undefined;
    let sentAt;
    channel.addEventListener('open', () => {
      sentAt = globalThis.performance.now();
      channel.send('stage-1-probe');
    });
    channel.addEventListener('message', ({ data }) => {
      if (data === 'stage-1-probe') globalThis.roundTripMs = globalThis.performance.now() - sentAt;
    });
  });
  try {
    const offer = await gather(left, 'offer');
    const answer = await gather(right, 'answer', offer);
    const gathered = [offer, answer].map(({ sdp }) =>
      [...new Set([...sdp.matchAll(/^a=candidate:.* typ (\S+)/gm)].map((match) => match[1]))].sort());
    process.stdout.write('ICE candidate types from each browser: ' + JSON.stringify(gathered) + '\n');
    if (requireSrflx) assert.ok(gathered[0].includes('srflx'), 'The offerer must gather a server-reflexive candidate');
    await left.evaluate((description) => globalThis.connection.setRemoteDescription(description), answer);
    await right.waitForFunction(() => globalThis.received === 'stage-1-probe', undefined, { timeout: 15_000 });
    const types = await left.evaluate(async () => {
      const stats = await globalThis.connection.getStats();
      const transport = [...stats.values()].find((entry) => entry.type === 'transport' && entry.selectedCandidatePairId);
      const pair = stats.get(transport?.selectedCandidatePairId) ??
        [...stats.values()].find((entry) => entry.type === 'candidate-pair' && entry.selected === true);
      return [stats.get(pair?.localCandidateId)?.candidateType, stats.get(pair?.remoteCandidateId)?.candidateType];
    });
    assert.ok(types.every(Boolean), 'Unable to read the selected ICE pair');
    if (policy === 'relay') assert.deepEqual(types, ['relay', 'relay']);
    await left.waitForFunction(() => Number.isFinite(globalThis.roundTripMs), undefined, { timeout: 15_000 });
    const roundTripMs = await left.evaluate(() => globalThis.roundTripMs);
    process.stdout.write('WebRTC: exchanged sample text; ICE pair ' + types.join(' / ') +
      '; data-channel round trip ' + roundTripMs.toFixed(1) + ' ms\n');
  } finally {
    await Promise.all([
      left.evaluate(() => globalThis.connection.close()),
      right.evaluate(() => globalThis.connection.close()),
    ]);
  }
}

let browser;
try {
  const servePage = (_request, response) => response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Stage 1 probe</title>');
  const origin = await listen(servePage);
  const otherOrigin = await listen(servePage);
  const token = 'disposable_local_browser_probe_token';
  let value;
  const api = await listen(createMailbox({
    allowedOrigin: origin,
    token,
    publish: async (sample) => { value = sample; return true; },
    read: async () => value,
  }));
  browser = await launchBrowser();
  const left = await browser.newPage();
  const right = await browser.newPage();
  await Promise.all([left.goto(origin), right.goto(otherOrigin)]);

  const accepted = await left.evaluate(async ({ api, token }) => {
    const headers = { Authorization: 'Bearer ' + token };
    const published = await globalThis.fetch(api, { method: 'POST', headers });
    const read = await globalThis.fetch(api, { headers });
    const denied = await globalThis.fetch(api, { headers: { Authorization: 'Bearer invalid' } });
    return [published.status, read.status, await read.text(), denied.status];
  }, { api, token });
  assert.deepEqual(accepted, [201, 200, 'backyard-stage-1', 401]);
  const blocked = await right.evaluate(async ({ api, token }) => {
    try {
      await globalThis.fetch(api, { headers: { Authorization: 'Bearer ' + token } });
      return false;
    } catch (error) {
      return error instanceof TypeError;
    }
  }, { api, token });
  assert.ok(blocked, 'An unconfigured browser origin read the mailbox');
  process.stdout.write('CORS: configured origin published and read; other origin blocked; invalid credential rejected\n');
  await checkIce(left, right);
  if (requireSrflx) await checkIce(right, left);
} finally {
  try {
    await browser?.close();
  } finally {
    await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  }
}
