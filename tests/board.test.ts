import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement, createPhase, createScenario } from '../shared/scenario';
import { boardPoint } from '../shared/board';
import { validateScenario } from '../core/schema';
import { createRoomData, Room, type Member } from '../core/engine/room';
import { playAction } from '../core/engine/commands';
import { buildView } from '../core/engine/view';
import { ActionZ } from '../core/server/actions';

function setup() {
  const sc = createScenario('board', '盤面', 'blank');
  sc.characters = ['a','b'].map(id => ({ id, name:id, playable:true }));
  sc.items = [{ id:'letter', name:'秘密', kind:'info', text:'内容' }];
  const item = { ...createElement('item', 10, 20), w:16, h:19, id:'card', item:'letter', inspect:true };
  sc.boardSets = [{ id:'common', name:'共通', screen:{ moveCards:true, zoomable:true, gridSize:5, elements:[
    item,
    { ...createElement('image'), id:'map', movable:true },
    { ...item, id:'fixed', movable:true, pinned:true },
    { ...item, id:'locked', movable:false },
    { ...item, id:'private', visibleTo:['a'] },
    { ...item, id:'disabled', enableIf:{ op:'char', char:'b' } },
    { ...createElement('input'), id:'answer', movable:true },
    { ...createElement('system'), id:'sys', movable:true },
  ] }}];
  sc.phases = ['day','night'].map(background => ({
    ...createPhase('board'), boardSetId:'common', screen:{ elements:[], background },
  }));
  sc.phases.push({ ...createPhase('board'), screen:{ elements:[item] } });
  const valid = validateScenario(sc);
  assert.ok(valid.ok);
  const hooks = {
    changed() {}, fx() {}, discord() {}, mediaUrl(_: Room, ref?: string | null) { return ref ?? undefined; },
  };
  const room = new Room(createRoomData(valid.scenario, { code:'TEST', mode:'gm' }), hooks);
  const gm = room.addMember({ role:'gm', name:'GM' });
  const [a,b] = sc.characters.map(c => room.addMember({ role:'player', name:c.id, charId:c.id }));
  const observer = room.addMember({ role:'spectator', name:'観戦者' });
  const guest = room.addMember({ role:'player', name:'未選択' });
  room.start(gm);
  const screen = (who: Member, r = room) => buildView(r, who, { botReady:false }).screen!;
  const key = screen(a).key!;
  const move = (who: Member, id: string, x = 31.5, y = 99) =>
    playAction(room,who,undefined,{ t:'board.move',screen:key,element:id,x,y });
  return { room, hooks, sc, gm, a, b, observer, guest, screen, key, move };
}

test('カードを離した位置を全員で共有して復元し、調査やクリックは発生させない', () => {
  const { room,hooks,gm,a,b,observer,screen,move } = setup();
  assert.equal(screen(a).zoomable,true);
  assert.equal(screen(a).gridSize,5);
  assert.equal(screen(a).elements[0].movable,true);
  move(a,'card');
  for (const m of [gm,a,b,observer]) {
    const card = screen(m).elements[0];
    assert.deepEqual([card.x,card.y],[30,80]);
    assert.equal(card.item?.visible,m === gm);
  }
  assert.deepEqual(room.d.clicks,{});
  const saved = new Room(structuredClone(room.d),hooks);
  assert.equal(screen(a,saved).elements[0].x,30);
  move(gm,'map',45,40);
  assert.equal(screen(b).elements.find(e => e.id === 'map')?.x,45);
  room.restart(gm);
  room.start(gm);
  assert.equal(screen(a).elements[0].x,10);
});

test('非表示・固定・移動オフ・無効な要素は動かせず、観戦者と未選択者は閲覧のみ', () => {
  const { room,gm,a,b,observer,guest,screen,move } = setup();
  // 観戦用リンクの閲覧者はGM視点だが卓には参加していない。
  const watcher = { ...gm, id:'watch' };
  for (const m of [observer,guest,watcher]) {
    assert.equal(screen(m).elements[0].movable,false);
    assert.throws(() => move(m,'card'));
  }
  assert.equal(screen(a).elements.find(e => e.id === 'fixed')?.pinned,true);
  for (const id of ['fixed','locked','disabled','answer','sys','missing']) assert.throws(() => move(a,id));
  move(a,'private');
  assert.ok(!screen(b).elements.some(e => e.id === 'private'));
  assert.throws(() => move(b,'private'));
  move(b,'disabled');
  for (const x of [-1,101,NaN,Infinity]) {
    assert.throws(() => move(a,'card',x));
    assert.equal(ActionZ.safeParse({ t:'board.move', screen:'b', element:'card', x, y:0 }).success,false);
  }
  assert.deepEqual(room.d.clicks,{});
});

test('探索で移動した後は前の場所の操作を拒否し、同名の要素を独立して扱う', () => {
  const { room,gm,a,b,screen } = setup();
  const stage = createPhase('explore');
  room.sc.phases.push(stage);
  room.sc.locations = ['hall','office'].map(id => ({
    id, name:id, voice:false, screen:{ moveCards:true, elements:[{ ...createElement('item',5,5), id:'card', item:'letter' }] },
  }));
  room.gmGoto(gm,stage.id);
  const hall = screen(a).key!;
  room.moveCard(a,hall,'card',30,20);
  room.move(a,'office');
  assert.throws(() => room.moveCard(a,hall,'card',70,30));
  assert.equal(screen(b).elements[0].x,30);
  assert.equal(screen(a).elements[0].x,5);
  room.moveCard(a,screen(a).key!,'card',75,10);
  room.move(a,'hall');
  assert.equal(screen(a).elements[0].x,30);
});

test('同じ盤面セットでは位置を引き継ぎ、背景と従来の単独画面は別に扱う', () => {
  const { room,sc,gm,a,screen,key,move } = setup();
  assert.equal(screen(a).bg,'day');
  move(a,'card');
  room.gmNext(gm);
  assert.equal(screen(a).key,key);
  assert.equal(screen(a).bg,'night');
  assert.equal(screen(a).elements[0].x,30);
  room.gmNext(gm);
  assert.notEqual(screen(a).key,key);
  assert.equal(screen(a).elements[0].x,10);
  assert.equal(screen(a).elements[0].movable,undefined);
  assert.throws(() => move(a,'card'));
  assert.throws(() => room.moveCard(gm,sc.phases[2].id,'card',20,20));
  sc.boardSets![0].screen.gridSize = 0;
  assert.equal(validateScenario(sc).ok,false);
});

test('移動先は要素の大きさとグリッドを考慮して画面内に収める', () => {
  assert.deepEqual(boardPoint({w:16,h:18},100,-1,5),{ x:80, y:0 });
  assert.deepEqual(boardPoint({w:16,h:18},95,2.123),{ x:84, y:2.12 });
  assert.deepEqual(boardPoint({w:120,h:120},50,60,3),{ x:0, y:0 });
});
