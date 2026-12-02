const form = globalThis.document.querySelector('form');
const output = globalThis.document.querySelector('pre');
const delay = (milliseconds) => new Promise((resolve) => globalThis.setTimeout(resolve, milliseconds));

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  output.textContent = '';
  try {
    const data = new globalThis.FormData(form);
    const origin = new globalThis.URL(data.get('origin'));
    if (origin.protocol !== 'https:' || origin.username || origin.password) throw new Error('Enter an HTTPS origin');
    const url = new globalThis.URL('/api/mailbox', origin.origin);
    const request = (method, token) => globalThis.fetch(url, {
      method,
      headers: { Authorization: 'Bearer ' + token },
      credentials: 'omit',
      redirect: 'error',
      signal: globalThis.AbortSignal.timeout(5000),
    });

    const token = data.get('token');
    form.elements.token.value = '';
    const started = globalThis.performance.now();
    const unauthorized = await request('GET', 'invalid');
    const reservations = await Promise.all([request('POST', token), request('POST', token)]);
    const statuses = reservations.map(({ status }) => status).sort((left, right) => left - right);
    output.textContent = 'Invalid credential: ' + unauthorized.status + '\nConcurrent publish: ' + statuses.join(', ');
    if (unauthorized.status !== 401 || statuses.join(',') !== '201,409') {
      throw new Error('Unexpected result. Wait for the previous mailbox to expire before retrying.');
    }

    let polls = 0;
    while (polls < 4) {
      polls++;
      const response = await request('GET', token);
      if (response.ok && await response.text() === 'backyard-stage-1') break;
      if (response.status !== 404) throw new Error('Unexpected read response: ' + response.status);
      if (polls === 4) throw new Error('Sample was not available within the polling limit');
      await delay(250 * 2 ** (polls - 1));
    }
    output.textContent += '\nRead completed in ' + polls + ' poll(s), ' + Math.round(globalThis.performance.now() - started) + ' ms total.';
    await delay(31_000);
    const expired = await request('GET', token);
    output.textContent += '\nPost-expiry read: ' + expired.status;
    if (expired.status !== 404) throw new Error('Expected the mailbox record to expire');
  } catch (error) {
    output.textContent += '\nProbe failed: ' + error.message;
  } finally {
    button.disabled = false;
  }
});
