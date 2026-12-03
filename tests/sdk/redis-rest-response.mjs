import assert from 'node:assert/strict';

export function redisRestResponse(values, options, namespace) {
  const [command, , keyCount, key, mode, expected, action, value] = JSON.parse(options.body);
  assert.equal(command, 'EVAL');
  assert.equal(keyCount, '1');
  assert.match(key, namespace);
  const current = values.get(key);
  if (mode === undefined) return globalThis.Response.json({ result: current ?? null });
  if (mode === 'missing' ? current !== undefined : current !== expected) {
    return globalThis.Response.json({ result: 0 });
  }
  if (action === 'delete') values.delete(key);
  else values.set(key, value);
  return globalThis.Response.json({ result: 1 });
}
