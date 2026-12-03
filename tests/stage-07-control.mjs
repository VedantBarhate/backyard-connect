import assert from 'node:assert/strict';
import process from 'node:process';
import { launchBrowser } from './browser-launch.mjs';
import { serveDemo } from '../examples/basic-p2p/serve.mjs';

const demo = await serveDemo();
let browser;
try {
  browser = await launchBrowser();
  const page = await browser.newPage();
  await page.goto(demo.url);
  const result = await page.evaluate(async () => {
    const { createPeer } = await import('/core.js');
    const NativePeer = globalThis.RTCPeerConnection;
    const connections = [];
    globalThis.RTCPeerConnection = class extends NativePeer {
      constructor(config) {
        super(config);
        connections.push(this);
      }
    };
    let sender;
    let receiver;
    try {
      sender = createPeer();
      receiver = createPeer();
    } finally {
      globalThis.RTCPeerConnection = NativePeer;
    }
    try {
      // Test-only channel negotiated on the same SCTP association as the real Core channel.
      const [left, right] = connections.map((connection) =>
        connection.createDataChannel('bench-control', { negotiated: true, id: 100 }));
      left.binaryType = right.binaryType = 'arraybuffer';
      right.onmessage = ({ data }) => right.send(data);
      sender.onSignal((signal) => { void receiver.acceptSignal(signal); });
      receiver.onSignal((signal) => { void sender.acceptSignal(signal); });
      const wait = async (condition, timeout = 10_000) => {
        const end = globalThis.performance.now() + timeout;
        while (!condition()) {
          if (globalThis.performance.now() > end) throw new Error('Benchmark condition timed out');
          await new Promise((resolve) => globalThis.setTimeout(resolve, 5));
        }
      };
      await sender.start();
      await wait(() => left.readyState === 'open' && sender.state === 'connected' && receiver.state === 'connected');
      const payload = { kind: 'binary', value: new Uint8Array(16 * 1024) };
      let received = 0;
      receiver.onMessage(() => { received++; });

      function separatePing() {
        return new Promise((resolve, reject) => {
          const start = globalThis.performance.now();
          const timer = globalThis.setTimeout(() => reject(new Error('Separate control timed out')), 3000);
          left.onmessage = () => {
            globalThis.clearTimeout(timer);
            resolve(globalThis.performance.now() - start);
          };
          left.send(new Uint8Array(5));
        });
      }
      const scenarios = [];
      for (const [label, messages] of [['idle', 0], ['burst', 8], ['saturated', 32]]) {
        const timings = { shared: [], separate: [] };
        let sharedBackpressure = 0;
        let bulkBackpressure = 0;
        let delivered = 0;
        let deliveryMs = 0;
        for (let sample = 0; sample < 30; sample++) {
          // Alternate order to reduce systematic warm-up bias.
          for (const mode of sample % 2 ? ['shared', 'separate'] : ['separate', 'shared']) {
            const start = globalThis.performance.now();
            let target = received;
            for (let i = 0; i < messages; i++) {
              const result = sender.send(payload);
              if (result.ok) target++;
              else if (result.reason === 'backpressure') bulkBackpressure++;
              else throw new Error(result.reason);
            }
            delivered += target - received;
            try {
              timings[mode].push(await (mode === 'shared' ? sender.ping(3000) : separatePing()));
            } catch (error) {
              if (mode !== 'shared' || !error.message.includes('backpressure')) throw error;
              sharedBackpressure++;
            }
            await wait(() => received === target);
            deliveryMs += globalThis.performance.now() - start;
          }
        }
        const summary = (samples) => {
          const sorted = samples.sort((a, b) => a - b);
          const quantile = (q) => sorted.length ? +sorted[Math.ceil(q * sorted.length) - 1].toFixed(2) : null;
          return { n: sorted.length, p50Ms: quantile(0.5), p95Ms: quantile(0.95) };
        };
        scenarios.push({
          label, shared: summary(timings.shared), separate: summary(timings.separate), sharedBackpressure,
          bulkBackpressure, delivered, burstWindowMiBs: +(delivered / 64 / (deliveryMs / 1000)).toFixed(2),
        });
      }
      return scenarios;
    } finally {
      sender.disconnect();
      receiver.disconnect();
    }
  });
  assert.equal(result[0].shared.n, 30);
  assert.ok(result[1].delivered > 0 && result[2].bulkBackpressure > 0);
  process.stdout.write(JSON.stringify({ engine: browser.browserType().name(), version: browser.version(), result }, null, 2) + '\n');
} finally {
  await browser?.close();
  await demo.close();
}
