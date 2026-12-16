import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { createRoomData, Room, type RoomData } from '../core/engine/room';
import { setupChannels, voiceMove, voiceTiming } from '../core/server/discord';
import type { Ctx, Env } from '../core/server/env';
import { RoomContext, withRoom } from '../core/server/rooms';
import { createPhase, createScenario } from '../shared/scenario';

// 本番は2秒待つ。テストでは短くして、連続移動の扱いだけを確かめる。
voiceTiming.settleMs = 300;
const VOICE_STATE = 'GET /guilds/guild/voice-states/u1';

// D1に送るSQLも含めて検証する。Discordの通信はすべてローカルで置き換える。
function setup(t: TestContext, respond?: (call: string, db: DatabaseSync) => Response | void) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync('migrations/0001_init.sql', 'utf8'));
  const sc = createScenario('sample', '試験', 'blank');
  sc.locations = ['a', 'b', 'c', 'quiet'].map(id => ({ id, name: id, screen: { elements: [] }, voice: id !== 'quiet' }));
  sc.phases = [{ ...createPhase('explore'), advance: 'gm', explore: { locations: [], menu: true, showOthers: true } }];
  sc.characters = ['x', 'y'].map(id => ({ id, name: id, playable: true }));
  const d = createRoomData(sc, { code: 'ABCD', mode: 'gm' });
  const room = new Room(d, new RoomContext(new Map()).hooks);
  const players = sc.characters.map((c, i) => room.addMember({ name: c.name, discordId: 'u' + (i + 1), charId: c.id, role: 'player' }));
  for (const player of players) player.location = 'a';
  d.status = 'playing';
  d.phaseIndex = 0;
  d.enteredAt = 123;
  d.discord = { guildId: 'guild', channelId: 'chat', mainVoiceId: 'main', created: [], muted: [], charVoice: {}, locVoice: { a: 'A', b: 'B', c: 'C' } };
  db.prepare("INSERT INTO rooms(code,version,data,status,guild_id,created_at,updated_at) VALUES('ABCD',1,?,'playing','guild',123,123)").run(JSON.stringify(d));
  const tasks: Promise<unknown>[] = [];
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const dest = init.body ? JSON.parse(String(init.body)).channel_id : undefined;
    const call = init.method + ' ' + new URL(url).pathname + (dest ? ' ' + dest : '');
    calls.push(call);
    return respond?.(call, db) ?? new Response(null, { status: 204 });
  });
  const ctx = {
    request: new Request('http://localhost/'),
    waitUntil: (p: Promise<unknown>) => tasks.push(p),
    env: {
      DEV_LOGIN: '1', DISCORD_API_BASE: 'http://127.0.0.1:1', DISCORD_TOKEN: 'mock', DISCORD_CLIENT_ID: 'mock', DISCORD_PUBLIC_KEY: 'mock',
      DB: {
        prepare(sql: string) {
          const stmt = db.prepare(sql);
          return {
            bind(...args: SQLInputValue[]) {
              return {
                first: async () => stmt.get(...args),
                all: async () => ({ results: stmt.all(...args) }),
                run: async () => ({ meta: stmt.run(...args) }),
              };
            },
          };
        },
      },
    },
  } as unknown as Ctx;
  const move = (index: number, ...locations: string[]) => withRoom(ctx, 'ABCD', r => {
    for (const id of locations) r.move(r.member(players[index].id)!, id);
  }, { awaitDiscord: true });
  const saved = () => JSON.parse(String(db.prepare('SELECT data FROM rooms').get()!.data)) as RoomData;
  return { db, ctx, move, saved, calls, tasks, players };
}

test('連続移動では画面を待たせず、同じ行き先への戻りを含め各人の最終地点だけに接続する', async t => {
  const { move, tasks, calls, saved } = setup(t);
  await move(0, 'b');
  await move(0, 'c');
  await move(0, 'b');
  await move(1, 'b', 'c');
  assert.deepEqual(saved().members.map(m => m.location), ['b', 'c']);
  assert.equal(calls.length, 0);
  await Promise.all(tasks);
  assert.deepEqual(calls.filter(x => x.startsWith('PATCH')).sort(), ['PATCH /guilds/guild/members/u1 B', 'PATCH /guilds/guild/members/u2 C']);
  assert.deepEqual(calls.filter(x => x.startsWith('PUT')).sort(), ['PUT /channels/B/permissions/u1', 'PUT /channels/C/permissions/u2']);
  assert.ok(calls.includes('DELETE /channels/A/permissions/u1'));
  assert.ok(calls.includes('DELETE /channels/A/permissions/u2'));
  assert.ok(!calls.includes('DELETE /channels/B/permissions/u1'));
});

test('権限の付与中に移動先が変わった場合は古い権限を回収して移動を中止する', async t => {
  const { move, tasks, calls } = setup(t, (call, db) => {
    if (call.startsWith('PUT')) db.exec("UPDATE rooms SET data=json_set(data, '$.members[0].location', 'c')");
  });
  await move(0, 'b');
  await Promise.all(tasks);
  assert.deepEqual(calls, [VOICE_STATE, 'PUT /channels/B/permissions/u1', 'DELETE /channels/A/permissions/u1', 'DELETE /channels/B/permissions/u1']);
});

test('レート制限の待機中に移動した場合は再試行せず、現在地の権限を残す', async t => {
  const { move, tasks, calls } = setup(t, (call, db) => {
    if (call.startsWith('PATCH')) {
      db.exec("UPDATE rooms SET data=json_set(data, '$.members[0].location', 'a')");
      return Response.json({ retry_after: 0 }, { status: 429 });
    }
  });
  await move(0, 'b');
  await Promise.all(tasks);
  assert.deepEqual(calls, [VOICE_STATE, 'PUT /channels/B/permissions/u1', 'PATCH /guilds/guild/members/u1 B', 'DELETE /channels/B/permissions/u1']);
});

test('ボイスなしの場所に移動したら以前の権限だけを削除する', async t => {
  const { move, tasks, calls } = setup(t);
  await move(0, 'quiet');
  await Promise.all(tasks);
  assert.deepEqual(calls, ['DELETE /channels/A/permissions/u1']);
});

test('待機中に緊急停止したら移動しない', async t => {
  const { db, move, tasks, calls } = setup(t);
  await move(0, 'b');
  db.exec("UPDATE rooms SET data=json_set(data, '$.pause', json_object('kind','emergency'))");
  await Promise.all(tasks);
  assert.deepEqual(calls, ['DELETE /channels/A/permissions/u1']);
});

test('同じ操作中や待機中に全員の集合が指示されたら場所への移動を取り消す', async t => {
  const { ctx, move, tasks, calls, players } = setup(t);
  await move(0, 'b');
  await withRoom(ctx, 'ABCD', (room, rc) => {
    room.move(room.member(players[1].id)!, 'c');
    rc.discordEvents.push({ type: 'voice', mode: 'main' });
  });
  await Promise.all(tasks);
  assert.deepEqual(calls.filter(x => x.startsWith('PATCH')), ['PATCH /guilds/guild/members/u1 main', 'PATCH /guilds/guild/members/u2 main']);
});

test('待機中にGMが全体ボイスへ移動した場合は場所に引き戻さない', async t => {
  const { ctx, move, tasks, calls } = setup(t);
  await move(0, 'b');
  await withRoom(ctx, 'ABCD', room => voiceMove(ctx.env, room, 'main'));
  await Promise.all(tasks);
  assert.deepEqual(calls.filter(x => x.startsWith('PATCH')), ['PATCH /guilds/guild/members/u1 main', 'PATCH /guilds/guild/members/u2 main']);
});

test('ボイス未接続の警告は非同期処理後に本人だけに届く', async t => {
  const { move, tasks, saved, players } = setup(t, call => {
    if (call.startsWith('PATCH')) return Response.json({ code: 40032 }, { status: 400 });
  });
  await move(0, 'b');
  await Promise.all(tasks);
  const warnings = saved().fx?.filter(e => e.fx.kind === 'toast' && e.fx.text.includes('ボイスチャンネルに入っていない'));
  assert.deepEqual(warnings?.map(e => e.to), [[players[0].id]]);
});

test('すでに行き先のボイスにいる人は動かさない（同じボイスにまとめた場所どうしの移動）', async t => {
  const { db, move, tasks, calls } = setup(t, call => {
    if (call === VOICE_STATE) return Response.json({ channel_id: 'A' });
  });
  db.exec("UPDATE rooms SET data=json_set(data, '$.discord.locVoice.b', 'A')");
  await move(0, 'b');
  await Promise.all(tasks);
  assert.deepEqual(calls, [VOICE_STATE]);
});

test('同じボイスの場所でも、全体ボイスに集められていた人は場所のボイスへ戻す', async t => {
  const { db, move, tasks, calls } = setup(t, call => {
    if (call === VOICE_STATE) return Response.json({ channel_id: 'main' });
  });
  db.exec("UPDATE rooms SET data=json_set(data, '$.discord.locVoice.b', 'A')");
  await move(0, 'b');
  await Promise.all(tasks);
  assert.deepEqual(calls, [VOICE_STATE, 'PUT /channels/A/permissions/u1', 'PATCH /guilds/guild/members/u1 A']);
});

test('「ボイスをまとめる」が同じ場所は1つのボイスチャンネルを使う', async t => {
  const sc = createScenario('sample', '試験', 'blank');
  sc.locations = [
    { id: 'hall', name: 'ホール', voiceGroup: '1階' },
    { id: 'shop', name: '売店', voiceGroup: ' 1階 ' },
    { id: 'roof', name: '屋上' },
    { id: 'shed', name: '物置', voice: false, voiceGroup: '1階' },
  ].map(l => ({ ...l, screen: { elements: [] } }));
  const d = createRoomData(sc, { code: 'ABCD', mode: 'gm' });
  d.discord = { guildId: 'guild', channelId: 'chat', created: [], muted: [], charVoice: {}, locVoice: {} };
  const room = new Room(d, new RoomContext(new Map()).hooks);
  const names: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    names.push(JSON.parse(String(init.body)).name);
    return Response.json({ id: 'ch' + names.length });
  });
  await setupChannels({ DEV_LOGIN: '1', DISCORD_API_BASE: 'http://127.0.0.1:1', DISCORD_TOKEN: 'mock', DISCORD_CLIENT_ID: 'bot' } as unknown as Env, room);
  const voice = d.discord.locVoice!;
  assert.ok(voice.hall);
  assert.equal(voice.shop, voice.hall);
  assert.notEqual(voice.roof, voice.hall);
  assert.equal(voice.shed, undefined);
  assert.deepEqual(names.filter(n => n.startsWith('📍')), ['📍 1階', '📍 屋上']);
});
