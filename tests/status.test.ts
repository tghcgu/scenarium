import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement, createPhase, createScenario } from '../shared/scenario';
import { validateScenario } from '../core/schema';
import { createRoomData, Room, type Member } from '../core/engine/room';
import { buildView } from '../core/engine/view';
import { review } from '../shared/review';

function setup(explore=false) {
  const sc = createScenario('test','状態欄','blank');
  sc.meta.playersMin = sc.meta.playersMax = 2;
  sc.characters = [
    {id:'a',name:'秋',face:'face',playable:true},
    {id:'b',name:'冬',playable:true},
    {id:'n',name:'語り手',playable:false},
  ];
  sc.variables = [
    {id:'pt',name:'調査点',type:'number',initial:3,perCharacter:true},
    {id:'flag',name:'参加',type:'flag',initial:false,perCharacter:true},
    {id:'secret',name:'秘密の値',type:'number',initial:9435,perCharacter:true},
    {id:'text',name:'隠しメモ',type:'text',initial:'秘密の文章',perCharacter:true},
  ];
  sc.items = [
    {id:'key',name:'鍵',kind:'item',initial:'a',tab:'道具'},
    {id:'letter',name:'密書',kind:'info',initial:'b',takeOut:true},
  ];
  const el = createElement('status');
  el.status = {cards:'all',variableIds:['pt','flag','text'],meetingLocations:['library']};
  sc.hud={elements:[el]};
  sc.phases = [createPhase(explore?'explore':'board')];
  sc.locations = [
    {id:'hall',name:'廊下',initialCharacterIds:['a'],screen:{elements:[]}},
    {id:'library',name:'書庫',initialCharacterIds:['b'],screen:{elements:[]}},
  ];
  const parsed = validateScenario(sc);
  assert.ok(parsed.ok);
  const room = new Room(createRoomData(parsed.scenario,{code:'ROOM',mode:'gm'}),{
    changed(){},discord(){},fx(){},mediaUrl(_,ref){return ref ?? undefined;},
  });
  const gm = room.addMember({name:'GM',role:'gm'});
  const a = room.addMember({name:'a',role:'player',charId:'a'});
  const b = room.addMember({name:'b',role:'player',charId:'b'});
  const observer = room.addMember({name:'見学',role:'spectator'});
  const rows = (m:Member) => buildView(room,m,{botReady:false}).hud[0]?.status?.rows;
  assert.equal(rows(a),undefined);
  room.start(gm);
  return {room,gm,a,b,observer,rows,element:room.sc.hud!.elements[0]};
}

test('状態欄は選択した数値・フラグ、閲覧可能な所持品だけを表示する', () => {
  const {room,a,b,observer,gm,rows,element} = setup();
  assert.deepEqual(rows(a)?.map(c => c.name),['秋','冬']);
  assert.deepEqual(rows(a)?.[1].values,[{name:'調査点',value:3},{name:'参加',value:false}]);
  assert.deepEqual(rows(a)?.[0].cards,[{id:'key',name:'鍵'}]);
  assert.equal(rows(a)?.[0].face,'face');
  assert.deepEqual(rows(a)?.[1].cards,[]);
  assert.deepEqual(rows(gm)?.[1].cards,[{id:'letter',name:'密書'}]);
  assert.deepEqual(rows(observer)?.map(c => c.cards),[[],[]]);
  assert.ok(!JSON.stringify(rows(a)).includes('密書'));
  room.playerReveal(b,'letter');
  assert.deepEqual(rows(a)?.[1].cards,[{id:'letter',name:'密書'}]);
  assert.ok(review(room.sc).hud.some(s => s.includes('変数')));
  element.status = {cards:'tab',tab:'道具'};
  assert.deepEqual(rows(a)?.map(c => c.cards.length),[1,0]);
  element.status = {cards:'takeOut',characters:['b']};
  assert.deepEqual(rows(a)?.map(c => c.cards.length),[1]);
  element.visibleTo = ['a'];
  assert.equal(rows(b),undefined);
  assert.throws(() => room.click(a,element.id,true));
});

test('非公開の居場所や密談を状態欄から知られない', () => {
  const {room,a,rows} = setup(true);
  assert.equal(rows(a)?.[1].mark,'密談中');
  assert.ok(!JSON.stringify(rows(a)).includes('library'));
  room.sc.locations![1].hidden=true;
  assert.equal(rows(a)?.[1].mark,undefined);
  room.sc.locations![1].hidden=false;
  room.sc.phases[0].explore!.showOthers=false;
  assert.equal(rows(a)?.[1].mark,undefined);
});
