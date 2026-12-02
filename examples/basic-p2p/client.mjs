import { createPeer } from '/core.js';

const document = globalThis.document;
const byId = (id) => document.getElementById(id);
const feedback = byId('feedback');
const peer = createPeer({ unreliable: true });
const outgoing = [];

peer.onSignal((signal) => {
  outgoing.push(signal);
  byId('outgoing').value = JSON.stringify(outgoing, null, 2);
});
peer.onStateChange((state) => {
  byId('state').textContent = state;
  if (state === 'failed' || state === 'closed') {
    outgoing.length = 0;
    byId('outgoing').value = '[]';
    byId('incoming').value = '';
  }
});
peer.onError((error) => { feedback.textContent = error.message; });
peer.onMessage((payload) => {
  const item = document.createElement('li');
  item.textContent = payload.kind === 'binary'
    ? Array.from(payload.value).join(', ')
    : payload.kind === 'text' ? payload.value : JSON.stringify(payload.value);
  byId('received').append(item);
});

byId('start').addEventListener('click', async () => {
  try { await peer.start(); } catch (error) { feedback.textContent = error.message; }
});
byId('apply').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const input = byId('incoming');
    if (input.value.length > 1_500_000) throw new Error('Signal list is too large');
    const signals = JSON.parse(input.value);
    if (!Array.isArray(signals) || signals.length > 130) throw new Error('Enter a signal array of at most 130 entries');
    for (const signal of signals) await peer.acceptSignal(signal);
    feedback.textContent = 'Signals applied';
    input.value = '';
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
byId('send').addEventListener('submit', (event) => {
  event.preventDefault();
  const field = byId('message');
  const result = peer.send({ kind: 'text', value: field.value });
  feedback.textContent = result.ok ? 'Text sent' : result.reason;
  if (result.ok) field.value = '';
});
byId('ping').addEventListener('click', async () => {
  try { feedback.textContent = 'Round trip ' + (await peer.ping()).toFixed(1) + ' ms'; }
  catch (error) { feedback.textContent = error.message; }
});
byId('disconnect').addEventListener('click', () => peer.disconnect());
