import test from 'node:test';
import assert from 'node:assert/strict';
import { createPhase, createScenario, type Scenario } from '../shared/scenario';
import { buildView } from '../core/engine/view';
import { createRoomData, Room, type Member, type RoomHooks } from '../core/engine/room';
import { playAction, type GameAction } from '../core/engine/commands';
import { ActionZ } from '../core/server/actions';
import { validateScenario } from '../core/schema';
import { SoloSession, savedGame } from '../client/src/lib/solo';

function basic() {
  const sc = createScenario('demo', '進行テスト', 'blank');
  sc.characters = ['a', 'b', 'c'].map((id) => ({ id, name: id.toUpperCase(), playable: true, handout: '秘密' + id }));
  sc.assets = ['m1', 'm2'].map((id) => ({ id, name: id, kind: 'audio', file: id + '.mp3' }));
  sc.phases = [{
    ...createPhase('script'), advance: 'gm', timer: 90, narrator: 'anyone', body: '<ウェイト:20>\nはじまり\n\n続き',
    guide: 'GM専用の秘密', gmlessGuide: '皆で進める',
    triggers: [{ id: 'tr', name: '時間', when: 'elapsed', seconds: 30, actions: [] }],
  }];
  return sc;
}

function setup(sc: Scenario, mode: 'gm' | 'gmless' = 'gm', test = false) {
  const checked = validateScenario(sc);
  assert.ok(checked.ok);
  const notifications: unknown[] = [];
  const hooks: RoomHooks = {
    changed() {}, discord(_, e) { notifications.push(e); }, mediaUrl(_, ref) { return ref ?? undefined; },
    fx(_, to, fx) { notifications.push({ to, fx }); },
  };
  const room = new Room(createRoomData(checked.scenario, { code: 'ABCD', mode, test }), hooks);
  const gm = room.addMember({ name: 'GM', role: 'gm', host: mode === 'gm' });
  const [a, b, c] = sc.characters.map(({ id }) => room.addMember({ name: id, charId: id, role: 'player', host: mode === 'gmless' && id === 'a', virtual: test }));
  const observer = room.addMember({ name: '観戦', role: 'spectator' });
  const act = (member: Member, action: GameAction, as?: string) => {
    assert.ok(ActionZ.safeParse(action).success);
    return playAction(room, member, as, action);
  };
  const view = (member: Member, perspective?: string) => buildView(room, member, { botReady: false, perspective });
  return { room, gm, a, b, c, observer, view, act, notifications };
}

test('緊急停止はGMだけ。保存・再接続と解除後もタイマー、合図、ウェイトを維持する', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 10_000 });
  const { room, gm, a, observer, view, act, notifications } = setup(basic());
  room.start(gm);
  const stop = { t: 'pause', kind: 'emergency', resume: false } as const;
  assert.throws(() => act(a, stop));
  assert.throws(() => act(observer, stop));
  t.mock.timers.tick(5000);
  act(gm, stop);
  assert.equal(view(a).timer.remaining, 85_000);
  assert.equal(view(a).room.pause?.by, 'GM');
  assert.throws(() => act(gm, { t: 'gm.next' }));
  assert.throws(() => act(a, { t: 'ready', value: true }));
  assert.equal(room.nextDue(), room.expiresAt());
  room.d = JSON.parse(JSON.stringify(room.d));
  t.mock.timers.tick(200_000);
  room.tick(Date.now());
  assert.deepEqual(room.d.fired, []);
  assert.equal(view(a).timer.remaining, 85_000);
  act(gm, { ...stop, resume: true });
  assert.equal(view(a).timer.endsAt, Date.now() + 85_000);
  assert.equal(view(a).script?.waitUntil, Date.now() + 15_000);
  assert.equal(room.nextDue(), Date.now() + 25_000);
  assert.equal(notifications.filter((e) => (e as { type: string }).type === 'emergency').length, 2);
});

test('GMレスでは別のPLも緊急停止を解除でき、中断はホスト限定。期限は開始から30日', () => {
  const { room, a, b, c, view, act } = setup(basic(), 'gmless');
  room.start(a);
  assert.equal(view(c).room.guide, '皆で進める');
  assert.doesNotMatch(JSON.stringify(view(c)), /GM専用の秘密/);
  act(b, { t: 'pause', kind: 'emergency', resume: false });
  assert.equal(view(c).room.pause?.by, 'B');
  act(c, { t: 'pause', kind: 'emergency', resume: true });
  assert.throws(() => act(b, { t: 'pause', kind: 'suspend', resume: false }));
  act(a, { t: 'pause', kind: 'suspend', resume: false });
  assert.throws(() => act(a, { t: 'pause', kind: 'emergency', resume: true }));
  assert.throws(() => act(b, { t: 'pause', kind: 'suspend', resume: true }));
  room.tick(room.d.startedAt! + 30 * 86400_000);
  assert.equal(room.d.status, 'ended');
  assert.equal(room.d.pause, undefined);
});

test('GMの有無の切替はテスト限定。音声素材はGMだけが選べる', () => {
  const { room, gm, a, view, act } = setup(basic(), 'gm', true);
  room.start(gm);
  act(gm, { t: 'test.mode', mode: 'gmless' }, a.id);
  assert.equal(view(a).room.mode, 'gmless');
  assert.throws(() => act(gm, { t: 'pause', kind: 'suspend', resume: false }));
  assert.throws(() => act(a, { t: 'gm.audio', op: 'bgm', asset: 'm1' }));
  assert.throws(() => act(gm, { t: 'gm.audio', op: 'bgm', asset: 'unknown' }));
  act(gm, { t: 'gm.audio', op: 'bgm', asset: 'm1' });
  assert.equal(view(a).bgm?.id, 'm1');
  const real = setup(basic());
  assert.throws(() => real.act(real.gm, { t: 'test.mode', mode: 'gmless' }));
});

test('会話はPC、場所、共通の順で分かれ、別々のBGM・台本・履歴を持つ。終了後の視点切替で他人のメモは渡さない', () => {
  const sc = basic();
  sc.meta.endRevealAll = true;
  Object.assign(sc.phases[0], { advance: 'auto', bgm: 'm1', body: '共通の話', readingGroups: [
    { id: 'ga', name: '廊下', characters: ['a'], body: '廊下の秘密\n\n廊下の続き', bgm: 'm2' },
    { id: 'gb', name: '教室', locations: ['room'], body: '教室の秘密', bgm: null },
  ] });
  const { room, gm, a, b, c, view, act } = setup(sc);
  b.notes = '個人メモ';
  a.location = b.location = 'room';
  room.start(gm);
  assert.equal(view(a).bgm?.id, 'm2');
  assert.equal(view(b).bgm, null);
  assert.equal(view(c).bgm?.id, 'm1');
  assert.equal(view(gm).bgm?.id, 'm1');
  assert.doesNotMatch(JSON.stringify(view(a, b.id)), /教室の秘密|個人メモ/);
  assert.throws(() => act(a, { t: 'reading.focus', id: 'gb' }));
  act(gm, { t: 'reading.focus', id: 'gb' });
  assert.equal(view(gm).script?.groupName, '教室');
  act(a, { t: 'advance', step: 1 });
  assert.equal(view(a).script?.step, 2);
  assert.equal(view(b).script?.step, 1);
  act(a, { t: 'back' });
  assert.equal(view(a).script?.step, 1);
  act(gm, { t: 'gm.audio', op: 'bgm', asset: null });
  assert.equal(view(a).bgm, null);
  act(a, { t: 'advance', step: 1 });
  act(a, { t: 'advance', step: 2 });
  act(b, { t: 'advance', step: 1 });
  assert.equal(room.d.status, 'playing');
  act(c, { t: 'advance', step: 1 });
  assert.equal(room.d.status, 'ended');
  assert.equal(view(a, b.id).room.perspective, b.id);
  assert.equal(view(a).handouts.length, 3);
  assert.equal(view(a).review?.length, 3);
  assert.doesNotMatch(JSON.stringify(view(a, b.id)), /個人メモ/);
});

test('同じ投票を別の会話で出しても独立し、締切でも正しい会話を再開する', () => {
  const sc = basic();
  sc.votes = [{ ...createPhase('vote').vote!, id: 'poll', title: '推理', deadlineSeconds: 30 }];
  sc.phases[0].readingGroups = ['a', 'b', 'c'].map((id) => ({ id, name: id, characters: [id], body: '<投票:推理>\n\n投票後' }));
  const { room, gm, a, b, c, view, act } = setup(sc);
  room.start(gm);
  assert.equal(view(a).vote?.voterCount, 1);
  act(a, { t: 'vote', option: 'b' });
  assert.equal(view(a).vote, undefined);
  assert.equal(view(b).vote?.closed, false);
  assert.equal(view(c).vote?.voted.length, 0);
  room.tick(view(c).vote!.deadline! + 1);
  assert.equal(view(c).script?.lines[0].text, '投票後');
});

test('ボイスの終了通知が重なっても次の場面や別グループの同じ行数の台本を進めない', () => {
  const sc = basic();
  const one = sc.phases[0];
  one.advance = 'auto';
  one.body = 'A「声<ボイス:m1>」';
  sc.phases.push({ ...createPhase('script'), body: '次の場面', advance: 'gm' });
  const { room, gm, act, view } = setup(sc);
  room.start(gm);
  const { step, cursor } = view(gm).script!;
  assert.ok(cursor);
  const action = { t: 'advance', step, cursor } as const;
  act(gm, action);
  assert.equal(view(gm).script?.step, step);
  assert.notEqual(view(gm).script?.cursor, cursor);
  act(gm, action);
  assert.equal(view(gm).script?.done, false);
  act(gm, { t: 'advance', step, cursor: view(gm).script!.cursor });
  act(gm, action);
  assert.equal(room.d.status, 'playing');
});

test('1人用の視点、タイマーと到達したエンディングは、この端末で復元する', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  const data = new Map<string, string>();
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    setItem: (key: string, text: string) => data.set(key, text), getItem: (key: string) => data.get(key) ?? null,
  } });
  const sc = basic();
  sc.phases[0].isEnding = true;
  const source = { scenario: sc, assetUrls: {} };
  const session = new SoloSession(source, false);
  const { view } = session.run({ t: 'gm.start' });
  const as = view.test!.options[2].memberId;
  session.run(undefined, as);
  t.mock.timers.tick(80_000);
  const restored = new SoloSession(source, true);
  assert.equal(restored.as, as);
  const result = restored.run(undefined, as);
  assert.equal(result.view.me.charId, 'b');
  assert.equal(result.view.timer.endsAt, Date.now() + 90_000);
  assert.equal(result.view.room.solo?.endings[0].reached, true);
  assert.equal(savedGame(sc.id)?.endings.length, 1);
  assert.ok(!('scenario' in savedGame(sc.id)!.state));
});
