import process from 'node:process';
import { chromium, firefox, webkit } from 'playwright';

const engines = { chromium, firefox, webkit };

export function launchBrowser(engine = process.env.BACKYARD_BROWSER_ENGINE ?? 'chromium') {
  if (!Object.hasOwn(engines, engine)) throw new Error('Select chromium, firefox, or webkit');
  return engines[engine].launch(engine === 'chromium' ? { channel: process.env.BACKYARD_BROWSER_CHANNEL } : {});
}
