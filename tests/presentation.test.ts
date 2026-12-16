import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomData, Room } from '../core/engine/room';
import { buildView } from '../core/engine/view';
import { validateScenario } from '../core/schema';
import { createPhase, createScenario } from '../shared/scenario';
import { insertPresentation } from '../shared/presentation';

function sample() {
  const sc = createScenario('test','発表','blank');
  sc.meta.playersMin = sc.meta.playersMax = 2;
  sc.characters = [{id:'a',name:'秋',playable:true},{id:'b',name:'冬',playable:true},{id:'c',name:'語り手',playable:false}];
  sc.phases = [createPhase('free','議論'), createPhase('board','次の場面')];
  return sc;
}
const speakers = [{character:'b',seconds:50},{character:'a',seconds:35}];

for (const mode of ['gm','gmless'] as const) test('推理発表の順番・発表者の操作制限・時間切れ・分岐先の継承 '+mode, () => {
  const sc = sample();
  const [intro,after] = sc.phases;
  intro.next = {type:'goto',phase:after.id};
  const first = insertPresentation(sc,intro.id,speakers,mode==='gm');
  assert.equal(sc.phases[1].id,first);
  assert.deepEqual(intro.next,{type:'next'});
  assert.deepEqual(sc.phases[2].next,{type:'goto',phase:after.id});
  assert.equal(sc.timerPools?.length ?? 0,mode==='gm' ? 2 : 0);
  const validated = validateScenario(sc);
  assert.ok(validated.ok);
  const room = new Room(createRoomData(validated.scenario,{code:'TEST',mode}),{
    changed(){}, discord(){}, fx(){}, mediaUrl(){return undefined;},
  });
  const a = room.addMember({role:'player',charId:'a',name:'A',host:mode==='gmless'});
  const b = room.addMember({role:'player',charId:'b',name:'B'});
  const host = mode==='gm' ? room.addMember({role:'gm',name:'GM'}) : a;
  room.start(host);
  if (mode==='gm') room.gmNext(host);
  else { room.setReady(a,true); room.setReady(b,true); }
  assert.equal(room.phase()?.id,first);
  assert.equal(room.d.timer.total,50000);
  const visibleButton = (m:typeof a) => buildView(room,m,{botReady:false}).screen?.elements.find(e => e.type==='button');
  const finish = visibleButton(b);
  assert.ok(finish);
  assert.equal(visibleButton(a),undefined);
  assert.throws(() => room.click(a,finish.id));
  room.click(b,finish.id);
  assert.equal(room.getVar(sc.variables.at(-1)!.id,'b'),true);
  assert.equal(room.d.timer.total,35000);
  assert.ok(visibleButton(a));
  assert.equal(visibleButton(b),undefined);
  room.tick(room.d.timer.endsAt!);
  assert.equal(room.phase()?.id,after.id);
  assert.equal(room.getVar(sc.variables.at(-1)!.id,'a'),true);
});

test('未配役の発表者は飛ばし、発表時間と終了フラグを消費しない', () => {
  const sc = sample();
  sc.meta.playersMin = 1;
  insertPresentation(sc,'',speakers,true);
  const r = validateScenario(sc);
  assert.ok(r.ok);
  const room = new Room(createRoomData(r.scenario,{code:'TEST',mode:'gmless'}),{
    changed(){},discord(){},fx(){},mediaUrl(){return undefined;},
  });
  const a = room.addMember({role:'player',name:'秋',charId:'a',host:true});
  room.start(a);
  assert.equal(room.d.phaseIndex,1);
  assert.equal(room.d.timer.total,35000);
  assert.equal(room.getVar(sc.variables.at(-1)!.id,'b'),false);
  assert.ok(!room.d.visited.includes(sc.phases[0].id));
});

test('推理発表は先頭にも追加でき、無効な入力では作品を変更しない', () => {
  const sc=sample();
  const before=structuredClone(sc);
  for (const invalid of [[],[speakers[0],speakers[0]],[{character:'c',seconds:10}],[{character:'a',seconds:0}]])
    assert.throws(() => insertPresentation(sc,'',invalid,true));
  assert.throws(() => insertPresentation(sc,'missing',speakers,false));
  assert.deepEqual(sc,before);
  const opening = insertPresentation(sc,'',speakers,true);
  assert.equal(sc.phases[0].id,opening);
  assert.deepEqual(sc.phases.slice(2),before.phases);
});
