import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement, createPhase, createScenario, defaultHud, type Phase } from '../shared/scenario';
import { Room, createRoomData } from '../core/engine/room';
import { buildView } from '../core/engine/view';
import { validateScenario } from '../core/schema';
import { tutorialSteps } from '../client/src/play/tutorial';

function setup(phase: Phase) {
  const sc = createScenario('test', '遊び方', 'blank');
  sc.meta.playersMin = sc.meta.playersMax = 2;
  sc.characters = ['a', 'b'].map(id => ({ id, name:id, playable:true }));
  sc.hud = { elements: [
    { ...createElement('system'), sys:'tutorial', label:'遊び方' },
    { ...createElement('system'), sys:'docs', label:'調査手帳', visibleTo:['a'] },
  ] };
  sc.phases = [phase];
  const valid = validateScenario(sc);
  assert.ok(valid.ok);
  const room = new Room(createRoomData(valid.scenario, { mode:'gm', code:'TEST' }), {
    changed() {}, fx() {}, discord() {}, mediaUrl() { return undefined; },
  });
  const gm = room.addMember({role:'gm',name:'GM'});
  const [a,b] = sc.characters.map(c => room.addMember({role:'player',name:c.id,charId:c.id}));
  const observer = room.addMember({role:'spectator',name:'観戦'});
  room.start(gm);
  const view = (m=a) => buildView(room,m,{botReady:false});
  const steps = (m=a) => {
    const v = view(m);
    return tutorialSteps(v,v.hud);
  };
  return { room, a, b, gm, observer, view, steps };
}

test('チュートリアルを選んだ作品だけで表示し、隠れた操作や解答を案内しない', () => {
  assert.equal(defaultHud().elements.some(el => el.sys==='tutorial'),false);
  const { view, steps, b, gm, observer } = setup({...createPhase('board'), screen:{
    zoomable:true, moveCards:true, elements:[
      { ...createElement('input'), visibleTo:['a'], answers:['秘密の答え'] },
      { ...createElement('image'), visibleTo:['a'], movable:true },
      { ...createElement('button'), enableIf:{op:'char',char:'a'} },
    ],
  }});
  assert.equal(view().hud[0].sys,'tutorial');
  assert.deepEqual(steps().map(s => s.icon),['tap','type','drag','zoom','book']);
  assert.ok(steps().some(s => s.title==='調査手帳'));
  assert.ok(!JSON.stringify(steps()).includes('秘密の答え'));
  for (const viewer of [b, gm, observer]) {
    assert.deepEqual(steps(viewer).map(s => s.icon),['zoom']);
  }
});

test('確認画面を閉じてから担当者だけにゲームの開き方を案内する', () => {
  const {room,view,steps,a,b} = setup({...createPhase('free'),progressFlow:{startGate:true,startLabel:'読む'},
    game:{ mode:'single', character:'a', source:'html', content:'<p>問題</p>', results:[{code:'ok',actions:[]}] },
  });
  const gate = view().phase!.gate!;
  assert.equal(steps().length,1);
  assert.match(steps()[0].body,/「読む」/);
  room.confirmPhase(a,gate.id);
  assert.doesNotMatch(steps()[0].body,/「読む」/);
  room.confirmPhase(b,gate.id);
  assert.ok(steps().some(s => s.title==='ゲームを開く'));
  assert.ok(!steps(b).some(s => s.title==='ゲームを開く'));
  assert.ok(!JSON.stringify(steps()).includes('問題'));
});

test('投票の方式と参加資格に応じた操作だけを示す', () => {
  const phase = createPhase('vote');
  phase.vote = {...phase.vote!,multiple:2,minSelections:2};
  const {steps,observer,gm} = setup(phase);
  assert.ok(steps().some(s => s.body.includes('回答を確定')));
  for (const viewer of [gm,observer]) assert.ok(!steps(viewer).some(s => s.icon==='select'));
});
