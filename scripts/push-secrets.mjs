// .env に書いた Discord の値を Cloudflare Pages（本番）の秘密の値として登録し、再デプロイする
// 使い方: npm run secrets
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env');
if (!existsSync(envFile)) {
  console.error('.env がありません。.env.example を .env という名前でコピーして、Discordの値を書いてください。');
  process.exit(1);
}
const env = parseEnv(readFileSync(envFile, 'utf8'));
const KEYS = ['DISCORD_CLIENT_ID', 'DISCORD_PUBLIC_KEY', 'DISCORD_CLIENT_SECRET', 'DISCORD_TOKEN', 'ADMIN_DISCORD_IDS'];
const secrets = Object.fromEntries(KEYS.filter((k) => env[k]?.trim()).map((k) => [k, env[k].trim()]));
const missing = KEYS.slice(0, 4).filter((k) => !secrets[k]);
if (missing.length) console.warn(`まだ空の値があります：${missing.join(', ')}（あとで追加して、もう一度実行できます）`);
if (!Object.keys(secrets).length) process.exit(1);

const tmp = path.join(os.tmpdir(), `nazotaku-secrets-${process.pid}.json`);
writeFileSync(tmp, JSON.stringify(secrets));
const isWin = process.platform === 'win32';
try {
  const r = spawnSync('npx', ['wrangler', 'pages', 'secret', 'bulk', tmp, '--project-name', 'nazotaku'], { cwd: root, stdio: 'inherit', shell: isWin });
  if (r.status !== 0) process.exit(r.status ?? 1);
} finally {
  rmSync(tmp, { force: true });
}
console.log(`登録しました：${Object.keys(secrets).join(', ')}`);
console.log('反映のため、再デプロイします…');
const d = spawnSync('npm', ['run', 'deploy'], { cwd: root, stdio: 'inherit', shell: isWin });
process.exit(d.status ?? 0);
