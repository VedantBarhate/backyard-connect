import { mkdir, writeFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { roomAssets } from '../rooms-demo/build.mjs';

const dist = new URL('./dist/', import.meta.url);
await mkdir(dist, { recursive: true });
for (const [name, { bytes }] of Object.entries(await roomAssets({ federation: true, hosted: true }))) {
  await writeFile(new URL(name, dist), bytes);
}
