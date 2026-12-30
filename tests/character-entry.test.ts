import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { handleApi } from '../core/server/api';
import type { Ctx, Env } from '../core/server/env';
import { SAMPLES_VERSION } from '../core/server/samples.gen';
import { changeKey, getRow } from '../core/server/scenarios';
import { createPhase, createScenario } from '../shared/scenario';
import type { PlayView } from '../shared/protocol';
import { openDb } from './d1';

function fixture(t: TestContext) {
  const { DB, db } = openDb(t);
  const env = { DB, APP_SECRET: 'local-browser-test-secret-0123456789' } as Env;
  db.prepare("INSERT INTO meta(key,value) VALUES ('samples',?)").run(SAMPLES_VERSION);
  const sc = createScenario('case1', '選択テスト', 'blank');
  Object.assign(sc.meta, { playersMin: 1, playersMax: 2, gmMode: 'both' });
  sc.characters = [
    { id: 'a', name: '甲', playable: true, handout: '秘密A' },
    { id: 'b', name: '乙', playable: true, handout: '秘密B' },
    { id: 'npc', name: '秘密のNPC', playable: false },
  ];
  sc.handouts = [{ id: 'secret', name: '手紙', char: 'a', text: '甲だけに配布', atStart: true }];
  sc.phases = [{ ...createPhase('free'), advance: 'gm' }];
  const save = (visibility = 'public') => db.prepare(
    'INSERT OR REPLACE INTO scenarios (id, owner_id, visibility, summary, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 1)',
  ).run(sc.id, 'owner', visibility, JSON.stringify(sc.meta), JSON.stringify(sc));
  save();
  const agent = () => {
    let cookie = '';
    const req = async (path: string, body?: unknown, status = 200) => {
      const request = new Request('http://localhost/api/' + path, {
        method: body ? 'POST' : 'GET', headers: { cookie, 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      const tasks: Promise<unknown>[] = [];
      const res = await handleApi({ request, env, waitUntil: (task: Promise<unknown>) => tasks.push(task) } as unknown as Ctx);
      await Promise.all(tasks);
      const result = await res.json() as any;
      if (status !== -1) assert.equal(res.status, status, path + ' ' + JSON.stringify(result).slice(0, 150));
      const sent = res.headers.get('set-cookie');
      if (sent) cookie = sent.split(';')[0];
      return status === -1 ? { status: res.status } : result;
    };
    return {
      req,
      create: (mode = 'gmless', key?: string, status?: number) => req('play/rooms', { scenarioId: sc.id, mode, key }, status),
      pick: (code: string, charId: string, status?: number) => req('rooms/' + code + '/character', { charId }, status),
      view: async (code: string) => (await req('rooms/' + code + '/state')).view as PlayView,
      act: (code: string, a: unknown) => req('rooms/' + code + '/act', { a }),
    };
  };
  const key = async () => changeKey(env, await getRow(env, sc.id), true);
  return { agent, sc, save, key, db };
}

test('ブラウザ主催は公開GMレスか有効なキーの範囲だけ。作品を編集・管理できない', async t => {
  const { agent, sc, save, key } = fixture(t);
  const host = agent();
  save('private');
  await host.create('gmless', undefined, 403);
  assert.deepEqual(await host.req('play/scenarios'), []);
  save();
  await host.create('gm', undefined, 403);
  sc.meta.gmMode = 'gm';
  save();
  assert.deepEqual(await host.req('play/scenarios'), []);
  const first = await key();
  const valid = await key();
  await host.create('gm', first!, 403);
  await host.create('gm', undefined, 403);
  await host.create('gmless', valid!, 400);
  const list = await host.req('play/scenarios');
  assert.equal(list[0].keyRequired, true);
  assert.equal(list[0].canEdit, false);
  assert.ok(!JSON.stringify(list).includes(valid!));
  const { code } = await host.create('gm', valid!);
  const view = await host.view(code);
  assert.ok(view.me.gm && view.me.host && view.call);
  assert.equal(view.room.discord, undefined);
  assert.equal((await host.req('auth/me')).admin, false);
  await host.req('scenarios', undefined, 401);
  await host.req('scenarios/' + sc.id, undefined, 401);
  await host.req('scenarios/' + sc.id + '/creation-key', { enabled: false }, 401);
  await host.req('rooms', { scenarioId: sc.id, mode: 'gm' }, 401);
  assert.equal((await host.act(code, { t: 'gm.call', op: 'discord' })).ok, false);
  assert.equal((await agent().req('play/rooms')).length, 0);
  save('private');
  await agent().create('gm', valid!, 403);
});

test('同時に同じキャラを選んでも1人だけ。既存の席を指定して入室できない', async t => {
  const { agent, sc, db } = fixture(t);
  const host = agent();
  const { code } = await host.create();
  const path = 'rooms/' + code;
  assert.equal((await host.req(path)).me.needsCharacter, true);
  const a = agent(), b = agent();
  const entry = await a.req(path + '/entry');
  assert.deepEqual(entry.characters.map((c: { id: string }) => c.id), ['a', 'b']);
  assert.doesNotMatch(JSON.stringify(entry), /秘密|甲だけに配布|browserId|discordId/);
  await a.pick(code, 'npc', 400);
  await a.pick(code, '', 400);
  const responses = await Promise.all([a, b].map(p => p.req(path + '/character', { charId: 'b' }, -1)));
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  const winner = responses[0].status === 200 ? a : b;
  const loser = winner === a ? b : a;
  const me = (await winner.view(code)).me;
  assert.equal(me.charId, 'b');
  await loser.req(path + '/claim', { memberId: me.memberId }, 404);
  await loser.req(path + '/guest', { discord: 'owner' }, 404);
  await loser.pick(code, 'a', 409);
  assert.equal(db.prepare('SELECT count(*) AS n FROM room_members').get()!.n, 2);
  assert.equal((await winner.act(code, { t: 'gm.start' })).ok, false);
  await host.pick(code, 'a');
  await winner.pick(code, 'b');
  assert.equal((await winner.view(code)).me.memberId, me.memberId);
  assert.equal((await host.act(code, { t: 'gm.start' })).ok, true);
  assert.equal((await host.view(code)).hos[0].text, sc.handouts![0].text);
  assert.deepEqual((await winner.view(code)).hos, []);
  assert.equal((await host.act(code, { t: 'gm.assign', member: me.memberId, charId: 'a' })).ok, false);
  assert.equal((await host.act(code, { t: 'gm.randomAssign' })).ok, false);
  assert.equal((await winner.act(code, { t: 'gm.role', member: me.memberId, role: 'gm' })).ok, false);
  await loser.pick(code, 'a', 409);
  assert.equal((await winner.view(code)).me.charId, 'b');
});

test('選択中は個別HOを伏せ、確定後に配布。ゲスト受付を閉じた卓には新しく入れない', async t => {
  const { agent, sc, save, key } = fixture(t);
  sc.phases.unshift({ ...createPhase('charSelect'), advance: 'gm' });
  save();
  const gm = agent(), p = agent();
  const { code } = await gm.create('gm', (await key())!);
  await p.pick(code, 'a');
  assert.ok((await gm.act(code, { t: 'gm.settings', allowGuests: false })).ok);
  await agent().pick(code, 'b', 403);
  assert.ok((await gm.act(code, { t: 'gm.start' })).ok);
  assert.deepEqual((await p.view(code)).hos, []);
  assert.ok((await gm.act(code, { t: 'gm.next' })).ok);
  assert.equal((await p.view(code)).hos[0].text, '甲だけに配布');
  const second = await p.create('gmless', (await key())!);
  await p.pick(second.code, 'b');
  assert.equal((await p.view(code)).me.charId, 'a');
  assert.equal((await p.view(second.code)).me.charId, 'b');
  assert.equal((await p.req('play/rooms')).length, 2);
});

test('配役がない作品では自動進行のキャラ選択で止まらない', async t => {
  const { agent, sc, save } = fixture(t);
  sc.characters = [];
  sc.handouts = [];
  sc.phases.unshift(createPhase('charSelect'));
  save();
  const host = agent();
  const { code } = await host.create();
  await agent().pick(code, '');
  assert.ok((await host.act(code, { t: 'gm.start' })).ok);
  assert.equal((await host.view(code)).phase?.kind, 'free');
});
