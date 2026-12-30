import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { callGroup } from '../core/engine/call';
import { playAction } from '../core/engine/commands';
import { createRoomData, Room, type RoomData } from '../core/engine/room';
import { buildView } from '../core/engine/view';
import type { User } from '../core/server/auth';
import type { Ctx } from '../core/server/env';
import { createRoom, roomAct, roomCall, roomJoin, roomState } from '../core/server/rooms';
import type { ClientAction, PlayView } from '../shared/protocol';
import { createPhase, createScenario, type Phase } from '../shared/scenario';
import { openDb } from './d1';

function scenario(phases: Phase[]) {
  const sc = createScenario('call', '通話', 'blank');
  sc.locations = [
    { id: 'hall', name: '玄関', screen: { elements: [] } },
    { id: 'roomA', name: '和室', screen: { elements: [] }, voiceGroup: '1階' },
    { id: 'roomB', name: '洋室', screen: { elements: [] }, voiceGroup: '1階' },
    { id: 'garden', name: '庭', screen: { elements: [] }, voice: false },
  ];
  sc.characters = ['x', 'y', 'z'].map((id) => ({ id, name: id.toUpperCase(), playable: true }));
  sc.phases = phases;
  return sc;
}
const explore = (patch: Partial<Phase> = {}): Phase => ({ ...createPhase('explore'), id: 'explore', advance: 'gm', explore: { locations: [], start: 'hall', menu: true, showOthers: true }, ...patch });
const free = (id: string, discord?: Phase['discord']): Phase => ({ ...createPhase('free'), id, advance: 'gm', discord });

function table(phases: Phase[]) {
  const room = new Room(createRoomData(scenario(phases), { code: 'CALL', mode: 'gm', call: true }), {
    changed: () => {}, fx: () => {}, discord: () => {}, mediaUrl: () => undefined,
  });
  const gm = room.addMember({ name: 'GM', role: 'gm', discordId: 'g', host: true });
  const [x, y, z] = ['x', 'y', 'z'].map((id) => room.addMember({ name: id, role: 'player', discordId: id, charId: id }));
  const watcher = room.addMember({ name: '観戦', role: 'spectator', discordId: 'w' });
  for (const m of room.d.members) {
    room.online.set(m.id, 1);
    room.callPeers.set(m.id, 'peer-' + m.name);
  }
  const at = (...list: typeof x[]) => list.map((m) => callGroup(room, m).name);
  const act = (m: typeof x, a: ClientAction) => playAction(room, m, undefined, a as Parameters<typeof playAction>[3]);
  return { room, gm, x, y, z, watcher, at, act };
}

test('同じ場所の人とだけ話せる。まとめた場所は1つで、ボイスを使わない場所は全体', () => {
  const { room, gm, x, y, z, watcher, at, act } = table([explore()]);
  assert.deepEqual(at(gm, x, watcher), ['全体', '全体', '全体'], '始まる前は全員が全体');
  room.start(gm);
  assert.deepEqual(at(gm, x, y, z, watcher), ['玄関', '玄関', '玄関', '玄関', '全体']);
  act(x, { t: 'move', location: 'roomA' });
  act(y, { t: 'move', location: 'roomB' });
  act(z, { t: 'move', location: 'garden' });
  assert.deepEqual(at(x, y, z), ['1階', '1階', '全体']);

  // 本人には、ここにいるかどうかだけを伝える。グループの一覧はGMだけに送る
  const mine = buildView(room, x, { botReady: false });
  assert.deepEqual(mine.call, {
    kind: 'place', name: '1階', muted: false,
    members: [gm, x, y, z, watcher].map((m) => ({ id: m.id, peer: 'peer-' + m.name, here: m === x || m === y })),
  });
  assert.equal(mine.gm, undefined);
  assert.ok(mine.locations?.find((l) => l.id === 'roomA')?.voice);
  assert.equal(mine.locations?.find((l) => l.id === 'garden')?.voice, false);
  const groups = buildView(room, gm, { botReady: false }).gm!.call!;
  assert.equal(groups.at, null);
  assert.deepEqual(groups.groups.map((g) => [g.name, g.members.length]), [['全体', 2], ['玄関', 1], ['1階', 2]]);

  // GMは聞くグループを選べる。選ばなければ自分の画面に合わせる
  const upstairs = groups.groups.find((g) => g.name === '1階')!;
  act(gm, { t: 'call.listen', to: upstairs.key });
  assert.deepEqual(at(gm), ['1階']);
  act(gm, { t: 'move', location: 'hall' });
  act(gm, { t: 'call.listen', to: null });
  assert.deepEqual(at(gm), ['玄関']);
  assert.throws(() => act(gm, { t: 'call.listen', to: 'loc:none' }), /もうありません/);
  assert.throws(() => act(x, { t: 'call.listen', to: 'main' }), /GMだけ/);
});

test('フェーズの指示で集める・分ける。個室は「そのまま」の間続き、場所や会話で分かれる場面では新しい分け方になる', () => {
  const talk: Phase = { ...createPhase('script'), id: 'talk', advance: 'gm', body: '共通', readingGroups: [
    { id: 'g1', name: '密談', characters: ['x', 'y'], body: 'ひそひそ' },
  ] };
  const { room, gm, x, y, z, at, act } = table([
    free('private', { voice: 'private', mute: 'keep' }), free('keep'), explore(),
    explore({ id: 'together', discord: { voice: 'main', mute: 'keep' } }), free('after'), talk,
    { ...talk, id: 'all', discord: { voice: 'main', mute: 'keep' } },
  ]);
  room.start(gm);
  assert.deepEqual(at(gm, x, y, z), ['全体', 'X', 'Y', 'Z']);
  room.gmNext(gm);
  assert.deepEqual(at(x, y), ['X', 'Y'], 'そのままなら個室が続く');
  room.gmNext(gm);
  assert.deepEqual(at(x, y), ['玄関', '玄関'], '探索では場所ごと');
  act(x, { t: 'move', location: 'roomA' });
  room.gmNext(gm);
  assert.deepEqual(at(x, y), ['全体', '全体'], '探索でも、全体に集める指示を優先する');
  act(y, { t: 'move', location: 'roomB' });
  assert.deepEqual(at(x, y), ['全体', '1階'], '動いた人から場所の通話に分かれる');
  room.gmNext(gm);
  assert.deepEqual(at(x, y), ['全体', '全体'], '探索が終わったら全体に戻る');
  room.gmNext(gm);
  assert.deepEqual(at(x, y, z), ['密談', '密談', '共通台本']);
  assert.deepEqual(at(gm), ['密談'], 'GMは見ている会話');
  room.gmNext(gm);
  assert.deepEqual(at(x, z), ['全体', '全体']);
});

test('ミュートはプレイヤーだけ。緊急停止中は全員が全体で話せて、再開すると元に戻る', () => {
  const { room, gm, x, y, at, act } = table([explore(), free('end')]);
  room.start(gm);
  act(x, { t: 'move', location: 'roomA' });
  act(gm, { t: 'gm.call', op: 'mute' });
  const muted = (m: typeof x) => buildView(room, m, { botReady: false }).call!.muted;
  assert.deepEqual([muted(gm), muted(x)], [false, true]);
  act(gm, { t: 'pause', kind: 'emergency', resume: false });
  assert.deepEqual([at(x, y), muted(x)], [['全体', '全体'], false]);
  act(gm, { t: 'pause', kind: 'emergency', resume: true });
  assert.deepEqual([at(x, y), muted(x)], [['1階', '玄関'], true]);

  act(gm, { t: 'gm.call', op: 'main' });
  assert.deepEqual(at(x, y), ['全体', '全体']);
  act(gm, { t: 'gm.call', op: 'auto' });
  assert.deepEqual(at(x, y), ['1階', '玄関'], '画面に合わせた分け方に戻せる');
  assert.throws(() => act(x, { t: 'gm.call', op: 'main' }), /進行役だけ/);
  room.forceEnd(gm);
  assert.deepEqual([at(x, y), muted(x)], [['全体', '全体'], false]);
  act(gm, { t: 'gm.call', op: 'discord' });
  assert.equal(buildView(room, x, { botReady: false }).call, undefined);
  assert.throws(() => act(gm, { t: 'gm.call', op: 'main' }), /Discord/);
});

// ---------------------------------------------------------------- サーバー
const user = (id: string): User => ({ id, name: id });
async function online(t: TestContext, opts: { call?: boolean; discord?: boolean } = {}) {
  const { db, DB } = openDb(t);
  const tasks: Promise<unknown>[] = [];
  const calls: string[] = [];
  let made = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const { pathname } = new URL(url);
    calls.push(`${init.method} ${pathname}`);
    if (init.method === 'POST' && pathname.endsWith('/channels')) return Response.json({ id: 'ch' + ++made });
    if (pathname === '/guilds/guild') return Response.json({ name: 'サーバー', owner_id: 'gm' });
    if (init.method === 'GET') return Response.json(pathname.endsWith('/roles') ? [] : { roles: [] });
    return init.method === 'POST' ? Response.json({ id: 'message' }) : new Response(null, { status: 204 });
  });
  const ctx = {
    request: new Request('http://localhost/'), waitUntil: (p: Promise<unknown>) => tasks.push(p),
    env: { DB, DEV_LOGIN: '1', APP_SECRET: 'test-only-secret-value-0123456789', ...(opts.discord && { DISCORD_API_BASE: 'http://127.0.0.1:1', DISCORD_TOKEN: 'mock', DISCORD_CLIENT_ID: 'mock', DISCORD_PUBLIC_KEY: 'mock' }) },
  } as unknown as Ctx;
  const { code, room } = await createRoom(ctx, { sc: scenario([explore(), free('mute', { voice: 'main', mute: 'all' })]), scenarioId: 's', mode: 'gm', host: user('gm'), call: opts.call ?? true });
  const seats = Object.fromEntries(['x', 'y', 'z'].map((id) => [id, room.addMember({ name: id, role: 'player', discordId: id, charId: id }).id]));
  db.prepare('UPDATE rooms SET data = ? WHERE code = ?').run(JSON.stringify(room.d), code);
  for (const id of ['x', 'y', 'z']) await roomJoin(ctx, code, user(id), false);
  const body = async (r: Response) => (await r.json()) as Record<string, any>;
  const join = async (id: string) => (await body(await roomCall(ctx, code, user(id), { op: 'join' }))).peer as string;
  const state = async (id: string, peer?: string, seen = 0, ack = false, v = -1) =>
    body(await roomState(ctx, code, user(id), { v, fx: v < 0 ? -1 : 99, call: peer ? { peer, seen, ack } : undefined }));
  const act = async (id: string, a: unknown) => body(await roomAct(ctx, code, user(id), { a }));
  const settle = async () => { while (tasks.length) await tasks.shift(); };
  return { db, ctx, code, seats, join, state, act, settle, calls, body };
}
const inCall = (view: PlayView) => view.call!.members.map((m) => view.members.find((x) => x.id === m.id)!.name + (m.here ? '' : '(別)'));

test('通話に入ると相手に伝わり、つなぐための合図は同じ通話の相手にだけ届いて、受け取ったら消える', async (t) => {
  const { db, ctx, code, join, state, settle, body } = await online(t);
  const px = await join('x');
  const before = await state('x', px);
  assert.deepEqual(inCall(before.view), ['x']);
  const py = await join('y');
  assert.ok(px < py, '後から入った人の番号が大きい');
  const after = await state('x', px, 0, false, before.version);
  assert.equal(after.changed, true, '誰かが入ったら次の確認で分かる');
  assert.deepEqual(inCall(after.view), ['x', 'y']);

  const send = async (id: string, peer: string, to: string, data = '{}') => (await body(await roomCall(ctx, code, user(id), { op: 'signal', peer, to, data }))).ok;
  assert.equal(await send('y', py, px, '{"n":1}'), true);
  assert.equal(await send('y', py, px, '{"n":2}'), true);
  assert.equal(await send('z', py, px), false, '他人の番号では送れない');
  assert.equal(await send('y', py, 'someone-else'), false, '通話にいない相手には送れない');
  await assert.rejects(roomCall(ctx, code, user('y'), { op: 'signal', peer: py, to: px, data: 'x'.repeat(20_000) }), /不正/);
  const got = await state('x', px, 0, false, after.version);
  assert.equal(got.changed, false, '画面が変わらなくても合図は届く');
  assert.deepEqual(got.call.signals.map((s: { from: string; data: string }) => [s.from === py, s.data]), [[true, '{"n":1}'], [true, '{"n":2}']]);
  assert.deepEqual((await state('y', px)).call, { gone: true }, '他人あての合図は読めない');
  const last = got.call.signals.at(-1).id;
  assert.deepEqual((await state('x', px, last, true)).call.signals, []);
  await settle();
  assert.equal(db.prepare('SELECT count(*) AS n FROM call_signals').get()!.n, 0);

  assert.equal(await send('x', px, py), true);
  await body(await roomCall(ctx, code, user('x'), { op: 'leave', peer: px }));
  assert.deepEqual(inCall((await state('y', py)).view), ['y']);
  assert.equal(db.prepare('SELECT count(*) AS n FROM call_signals').get()!.n, 0, '抜けたら残りの合図も消す');
});

test('別の画面で入り直すと古い画面の通話が終わる。つながらない人は40秒で抜けた扱いになり、戻ったらすぐ伝わる', async (t) => {
  const { db, ctx, code, seats, join, state, settle } = await online(t);
  const old = await join('x');
  const now = await join('x');
  assert.deepEqual((await state('x', old)).call, { gone: true });
  assert.deepEqual((await state('x', now)).call, { signals: [] });
  await roomJoin(ctx, code, user('x'), false);
  assert.deepEqual((await state('x', now)).call, { signals: [] }, '入口から入り直しても通話は切れない');
  await join('y');
  await settle();
  db.prepare("UPDATE room_members SET last_seen = last_seen - 41000, call_seen = call_seen - 41000 WHERE user_id = 'x'").run();
  const alone = await state('y');
  assert.deepEqual(inCall(alone.view), ['y']);
  assert.deepEqual((await state('x', now)).call, { signals: [] });
  await settle();
  const again = await state('y', undefined, 0, false, alone.version);
  assert.equal(again.changed, true);
  assert.deepEqual(inCall(again.view), ['x', 'y']);
});

test('部屋のメンバーだけが、サイトの通話の部屋でだけ、16人まで入れる', async (t) => {
  const { db, ctx, code, join } = await online(t);
  await assert.rejects(roomCall(ctx, code, user('stranger'), { op: 'join' }), /メンバーではありません/);
  for (let i = 0; i < 16; i++) db.prepare('INSERT INTO room_members (code,user_id,call_peer,call_seen) VALUES (?,?,?,?)').run(code, 'p' + i, 'p' + i, Date.now());
  await assert.rejects(join('x'), /16人まで/);
  const other = await online(t, { call: false });
  await assert.rejects(roomCall(other.ctx, other.code, user('x'), { op: 'join' }), /Discord/);
});

test('中継の鍵があれば接続先に足す。用意できなくても通話には入れる', async (t) => {
  const { ctx, code, body } = await online(t);
  const ice = async () => (await body(await roomCall(ctx, code, user('x'), { op: 'join' }))).ice as { urls: string[]; credential?: string }[];
  const stun = [{ urls: ['stun:stun.cloudflare.com:3478'] }];
  assert.deepEqual(await ice(), stun);
  Object.assign(ctx.env, { TURN_KEY_ID: 'key', TURN_KEY_API_TOKEN: 'secret' });
  let status = 201;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://rtc.live.cloudflare.com/v1/turn/keys/key/credentials/generate-ice-servers');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer secret');
    return Response.json({ iceServers: [
      { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:53'] },
      { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:53?transport=udp'], username: 'u', credential: 'c' },
    ] }, { status });
  });
  assert.deepEqual(await ice(), [stun[0], { urls: ['turn:turn.cloudflare.com:3478?transport=udp'], username: 'u', credential: 'c' }], '53番はブラウザが使えないので除く');
  status = 500;
  t.mock.method(console, 'warn', () => {});
  assert.deepEqual(await ice(), stun);
});

test('通話がこのサイトの間は、Discordのボイスに触らない。切り替えた後にボイスだけ足せる', async (t) => {
  const { act, settle, calls, state, code } = await online(t, { discord: true });
  assert.ok((await act('gm', { t: 'gm.discordLink', guildId: 'guild' })).ok);
  await settle();
  assert.equal(calls.filter((c) => c === 'POST /guilds/guild/channels').length, 2, 'カテゴリーと進行だけ');
  assert.ok((await act('gm', { t: 'gm.start', force: true })).ok);
  assert.ok((await act('x', { t: 'move', location: 'roomA' })).ok, '移動メニューの操作を受け付ける');
  await act('gm', { t: 'pause', kind: 'emergency', resume: false });
  await act('gm', { t: 'pause', kind: 'emergency', resume: true });
  await act('gm', { t: 'gm.next' });
  await settle();
  assert.deepEqual(calls.filter((c) => /members\/(x|y|z)$|voice-states|permissions/.test(c)), []);
  const { view } = await state('x');
  assert.deepEqual([view.call.name, view.call.muted, view.room.discord.mainVoiceUrl], ['全体', true, undefined]);

  assert.match(String((await act('gm', { t: 'gm.discord', op: 'setup' })).data), /作成済み/);
  await act('gm', { t: 'gm.call', op: 'discord' });
  assert.match(String((await act('gm', { t: 'gm.discord', op: 'setup' })).data), /作成しました/);
  assert.equal(calls.filter((c) => c === 'POST /guilds/guild/channels').length, 2 + 1 + 3 + 2, '全体・キャラ別・場所別のボイスを足す');
  assert.ok((await state('x')).view.room.discord.mainVoiceUrl);
  assert.ok(code);
});
