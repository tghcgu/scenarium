// 謎卓サーバーの起動
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { config } from './config';
import { startDiscordBot } from './discord/bot';
import { createApp } from './http';
import { initSecret } from './media';
import { RoomManager } from './rooms';
import { attachSocket } from './socket';
import { RoomStore, ScenarioStore } from './store';

initSecret(config.dataDir);

const scenarios = new ScenarioStore(config.dataDir, config.samplesDir);
scenarios.init();

const rooms = new RoomManager(new RoomStore(config.dataDir));
rooms.loadAll();

const app = createApp({ scenarios, rooms });
const server = createServer(app);
const io = new Server(server, { maxHttpBufferSize: 2e6 });
rooms.io = io;
attachSocket(io, rooms);
rooms.startTimers();

server.listen(config.port, () => {
  console.log('');
  console.log('  🔎 謎卓 が起動しました');
  console.log(`  ・このPCで開く:   http://localhost:${config.port}`);
  console.log(`  ・参加者に配るURL: ${config.publicUrl}`);
  console.log(`  ・シナリオ数: ${scenarios.list().length}`);
  console.log(`  ・Discord Bot: ${config.discordToken ? '起動中…' : '未設定（.env の DISCORD_TOKEN）'}`);
  console.log('');
});

server.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code === 'EADDRINUSE') console.error(`ポート ${config.port} は使用中です。.env の PORT を変えるか、起動中の謎卓を終了してください。`);
  else console.error(e);
  process.exit(1);
});

if (config.discordToken) {
  startDiscordBot({ token: config.discordToken, rooms, scenarios })
    .then((bridge) => {
      rooms.bridge = bridge;
    })
    .catch((e) => console.error('[discord] Botを起動できませんでした（トークンを確認してください）:', e?.message ?? e));
}

const shutdown = () => {
  rooms.flushAll();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
