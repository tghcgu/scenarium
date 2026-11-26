// 友達と遊ぶための公開URLを作って、謎卓を起動する
// Cloudflare の無料トンネル（cloudflared）を使います。アカウント登録は不要です。
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
const port = Number(process.env.PORT || 3000);
const isWin = process.platform === 'win32';

const found = spawnSync(isWin ? 'where' : 'which', ['cloudflared'], { encoding: 'utf8' });
if (found.status !== 0) {
  console.log(`
cloudflared が見つかりませんでした。次のどれかでインストールしてから、もう一度 npm run share を実行してください。

  Windows : winget install --id Cloudflare.cloudflared
  Mac     : brew install cloudflared
  その他  : https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/

※ インストール後は、ターミナルを開き直してください。
`);
  process.exit(1);
}

if (!existsSync(path.join(root, 'dist', 'client', 'index.html'))) {
  console.log('画面をビルドしています…');
  const b = spawnSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit', shell: isWin });
  if (b.status !== 0) process.exit(b.status ?? 1);
}

console.log('公開URLを準備しています（10秒ほどかかります）…');
const tunnel = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://localhost:${port}`], { stdio: ['ignore', 'pipe', 'pipe'] });
let server = null;

const onData = (buf) => {
  if (server) return;
  const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(buf.toString());
  if (!m) return;
  const url = m[0];
  console.log(`\n  🌐 公開URL: ${url}\n  このURL（または部屋のURL）をDiscordに貼って、友達に開いてもらいましょう。\n  終了するときは Ctrl + C\n`);
  server = spawn(process.execPath, [path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'server/index.ts'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, PUBLIC_URL: url },
  });
  server.on('exit', (code) => {
    tunnel.kill();
    process.exit(code ?? 0);
  });
};
tunnel.stdout.on('data', onData);
tunnel.stderr.on('data', onData);
tunnel.on('exit', (code) => {
  if (!server) console.error(`cloudflared が終了しました（コード ${code}）。ネットワーク接続を確認してください。`);
  server?.kill();
  process.exit(code ?? 1);
});

setTimeout(() => {
  if (!server) {
    console.error('公開URLを取得できませんでした。しばらくしてから、もう一度試してください。');
    tunnel.kill();
    process.exit(1);
  }
}, 45000).unref();

const stop = () => {
  server?.kill();
  tunnel.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
