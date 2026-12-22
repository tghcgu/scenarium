// Discord連携の「設定用のリンク」を作って開く（24時間・1回だけ使える）
// 使い方: npm run setup            … 本番（scenarium.pages.dev）
//         npm run setup -- --local … 自分のPC（npm start で動かしている時）
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const local = process.argv.includes('--local');
const urlArg = process.argv.find((a) => a.startsWith('--url='));
const base = (urlArg ? urlArg.slice(6) : local ? 'http://127.0.0.1:8788' : 'https://scenarium.pages.dev').replace(/\/$/, '');

const key = randomBytes(24).toString('base64url');
const value = JSON.stringify({ hash: createHash('sha256').update(key).digest('hex'), exp: Date.now() + 24 * 3600_000 });
const sqlFile = path.join(os.tmpdir(), `scenarium-setup-${process.pid}.sql`);
writeFileSync(sqlFile, `INSERT OR REPLACE INTO meta (key, value) VALUES ('setup_token', '${value}');\n`);

const isWin = process.platform === 'win32';
try {
  const r = spawnSync(`npx wrangler d1 execute scenarium-db ${local ? '--local' : '--remote'} --file "${sqlFile}" --yes`, {
    cwd: root,
    stdio: ['ignore', 'ignore', 'inherit'],
    shell: true,
  });
  if (r.status !== 0) {
    console.error('データベースに書き込めませんでした（npx wrangler login が必要かもしれません）');
    process.exit(r.status ?? 1);
  }
} finally {
  rmSync(sqlFile, { force: true });
}

const url = `${base}/setup?k=${key}`;
console.log('\n設定用のリンク（24時間・1回だけ使えます）：');
console.log(url + '\n');
if (process.argv.includes('--no-open')) process.exit(0);
if (isWin) spawnSync(`start "" "${url}"`, { shell: true, stdio: 'ignore' });
else spawnSync(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { stdio: 'ignore' });
