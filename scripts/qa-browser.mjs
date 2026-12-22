import { chromium } from 'playwright-core';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const baseURL = process.argv[2] || 'http://127.0.0.1:8788';
if (!/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(baseURL)) throw Error('ローカル環境を指定してください');

export function launchBrowser(args = []) {
  const cache = process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'ms-playwright');
  const localShell = cache && existsSync(cache) ? readdirSync(cache)
    .filter(name => /^chromium_headless_shell-\d+$/.test(name))
    .sort((a,b) => b.localeCompare(a, 'en', {numeric:true}))
    .map(name => join(cache,name,'chrome-headless-shell-win64','chrome-headless-shell.exe')).find(existsSync) : undefined;
  return chromium.launch({executablePath:process.env.CHROMIUM_PATH ?? localShell, args});
}
