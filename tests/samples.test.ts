import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { validateScenario } from '../core/schema';
import { Room, createRoomData } from '../core/engine/room';
import { playAction } from '../core/engine/commands';
import { buildView } from '../core/engine/view';
import type { Env } from '../core/server/env';
import { assetKey } from '../core/server/media';
import { SAMPLES } from '../core/server/samples.gen';
import { listScenarios } from '../core/server/scenarios';
import { review } from '../shared/review';
import { openDb } from './d1';

test('空の本番で最初に一覧を開くと、サンプルの素材をまとめて保存する。失敗しても一覧は出て、次に開いた時にやり直す', async (t) => {
  const { db, DB } = openDb(t);
  const files = new Set<string>();
  let running = 0, most = 0, broken = '';
  const env = {
    DB, APP_SECRET: 'テスト用の長い合言葉0123456789',
    MEDIA_KV: {
      put: async (key: string) => {
        most = Math.max(most, ++running);
        await new Promise((r) => setImmediate(r));
        running--;
        if (key === broken) throw Error('KV failed');
        files.add(key);
      },
    },
  } as unknown as Env;
  const keys = SAMPLES.flatMap((s) => Object.keys(s.assets).map((file) => assetKey(s.id, file)));
  const list = async () => (await listScenarios(env, { id: '1', name: '作者' }, false)).map((s) => s.id).sort();
  const done = () => db.prepare("SELECT value FROM meta WHERE key = 'samples'").get();

  broken = keys[0];
  assert.deepEqual(await list(), SAMPLES.map((s) => s.id).sort());
  assert.equal(most, keys.length);
  assert.equal(files.size, keys.length - 1);
  assert.equal(done(), undefined);

  broken = '';
  await list();
  assert.equal(files.size, keys.length);
  assert.ok(done());

  files.clear();
  await list();
  assert.equal(files.size, 0);
});

// 実際に各参加者へ届く操作を選ぶ。台本の強制スキップとGMレス卓へのGM追加はしない。
for (const dir of readdirSync('samples')) {
  for (const mode of ['gm','gmless'] as const) for (const browser of [false, true]) test(dir+' を最後まで進める '+mode+(browser?'（入室時に配役）':''), t => {
    t.mock.timers.enable({apis:['Date'],now:100000});
    const source = JSON.parse(readFileSync('samples/'+dir+'/scenario.json','utf8'));
    const result = validateScenario(source);
    assert.ok(result.ok,dir+': '+JSON.stringify(result.ok?[]:result.errors));
    const sc = result.scenario;
    review(sc);
    const room = new Room(createRoomData(sc,{code:'TEST',mode,call:browser}),{
      changed(){},discord(){},fx(){},mediaUrl(_,ref){return ref ?? undefined;},
    });
    const gm = mode==='gm' ? room.addMember({role:'gm',name:'進行役'}) : undefined;
    const cast = sc.characters.filter(c=>c.playable);
    const players = Array.from({length:sc.meta.playersMax},(_,i) =>
      room.addMember({role:'player',name:'参加者'+i,host:!gm && i===0}));
    const members = gm ? [...players,gm] : players;
    if (browser && cast.length) players.forEach((m, i) => room.chooseChar(m, cast[i].id));
    room.start(gm ?? players[0]);
    for (let step=0; step<500 && room.d.status==='playing'; step++) {
      const ph = room.phase()!;
      const views = members.map(m => ({m, v:buildView(room,m,{botReady:false})}));
      const next = views.find(({v})=>v.script?.canAdvance);
      const picker = views.find(({v})=>v.script?.choice?.canChoose && v.script.choice.myVote==null);
      const voter = views.find(({v})=>v.vote?.canVote && !v.vote.myVote);
      const ready = views.find(({v})=>v.ready.enabled && !v.ready.mine);
      const uncast = players.findIndex(m=>!m.charId);
      if (room.d.script?.waitUntil && room.d.script.waitUntil>Date.now()) {
        t.mock.timers.tick(room.d.script.waitUntil-Date.now()+1);
        room.tick(Date.now());
      } else if (next) {
        const script = next.v.script!;
        playAction(room,next.m,undefined,{t:'advance',step:script.step,cursor:script.cursor});
      } else if (picker) {
        playAction(room,picker.m,undefined,{t:'choose',index:picker.v.script!.choice!.options[0].index});
      } else if (ph.kind==='charSelect' && uncast>=0) {
        playAction(room,players[uncast],undefined,{t:'chooseChar',charId:cast[uncast].id});
      } else if (voter) {
        const vote=voter.v.vote!;
        const option=vote.options.find(o=>!o.disabled)!.id;
        playAction(room,voter.m,undefined,{t:'vote',id:vote.id,round:vote.round,option});
      } else if (ready) {
        playAction(room,ready.m,undefined,{t:'ready',value:true});
      } else if (gm && ph.kind==='vote' && !room.isComplete(ph)) {
        playAction(room,gm,undefined,{t:'gm.vote',op:'close'});
      } else if (gm && ph.advance==='gm' && room.isComplete(ph)) {
        playAction(room,gm,undefined,{t:'gm.next'});
      } else {
        const due=room.nextDue();
        assert.ok(due!=null,ph.name+'から進行できません');
        t.mock.timers.tick(Math.max(1,due-Date.now()+1));
        room.tick(Date.now());
      }
    }
    assert.equal(room.d.status,'ended',room.phase()?.name);
    assert.ok(room.d.endingPhase,'エンディングに到達していません');
    for (const m of players) assert.equal(buildView(room,m,{botReady:false}).room.status,'ended');
  });
}
