import process from 'node:process';
import { chromium, firefox } from 'playwright';

const engines = { chromium, firefox };

export function launchBrowser(engine = process.env.BACKYARD_BROWSER_ENGINE ?? 'chromium') {
  if (!Object.hasOwn(engines, engine)) throw new Error('Select chromium or firefox');
  return engines[engine].launch(engine === 'chromium' ? { channel: process.env.BACKYARD_BROWSER_CHANNEL } : {});
}
