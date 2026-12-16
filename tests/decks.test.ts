import assert from 'node:assert/strict';
import test from 'node:test';
import { createPhase, createElement, createScenario, type Item, type ScreenElement } from '../shared/scenario';
import type { ElementV, RoomMode } from '../shared/protocol';
import { playAction } from '../core/engine/commands';
import { Room, createRoomData, type Member } from '../core/engine/room';
import { buildView } from '../core/engine/view';
import { validateScenario } from '../core/schema';
import { ActionZ } from '../core/server/actions';

type Settings = NonNullable<ScreenElement['deck']>;
type Candidate = NonNullable<ElementV['deck']>['recipients'][number]['cards'][number];
const cards: Item[] = [
  {id:'firstSecret', name:'封筒', kind:'info', text:'非公開の文面', confirmMessage:'開封しますか？', exclusive:false},
  {id:'secondSecret', name:'写真', kind:'info', text:'非公開の写真', exclusive:false},
];

function setup(deck:Settings, items=cards, mode:RoomMode='gm') {
  const sc = createScenario('decks','山札','blank');
  sc.meta.playersMin = sc.meta.playersMax = 2;
  sc.characters = ['a','b'].map(id => ({id, name:id, playable:true}));
  sc.variables = [{id:'pt',name:'調査点', type:'number', initial:3, perCharacter:true}];
  sc.items=items;
  sc.phases=[{...createPhase('board'), id:'board', screen:{ elements:[
    {...createElement('button'), id:'pile', label:'調べる', gives:items.map(c=>c.id), deck, cost:{var:'pt',amount:1}}
  ]}}];
  const validated=validateScenario(sc);
  assert.ok(validated.ok);
  const room = new Room(createRoomData(validated.scenario,{code:'TEST',mode}),{
    changed(){}, fx(){}, discord(){}, mediaUrl(_,ref){ return ref ?? undefined; }
  });
  const gm=room.addMember({role:'gm',name:'GM'});
  const [a,b]=sc.characters.map(c=>room.addMember({role:'player',name:c.name,charId:c.id}));
  const watch=room.addMember({role:'spectator', name:'観戦'});
  room.start(gm);
  const view=(m:Member)=>buildView(room,m,{botReady:false});
  const pile=(m:Member)=>view(m).screen!.elements[0];
  const opts=(m:Member, charId=m.charId)=>pile(m).deck!.recipients.find(r=>r.charId===charId)!.cards;
  const draw=(m:Member, c:Candidate, charId=m.charId!)=>{
    const command={t:'click' as const, element:'pile',draw:{ticket:c.ticket,charId}};
    assert.deepEqual(ActionZ.parse(command),command);
    playAction(room,m,undefined,command);
  };
  return {room,a,b,gm,watch,view,pile,opts,draw};
}

test('ランダムな山札は再表示で変わらず、候補の名前・ID・本文を隠し、同時に引けない',()=>{
  const {room,a,b,watch,view,pile,opts,draw}=setup({mode:'random'});
  const [first]=opts(a);
  assert.equal(opts(a).length,1);
  assert.equal(opts(b)[0].ticket, first.ticket);
  assert.doesNotMatch(JSON.stringify(view(a)), /firstSecret|secondSecret|封筒|写真|非公開/);
  assert.equal(pile(watch).deck,undefined);
  assert.throws(()=>room.click(a,'pile'));
  assert.throws(()=>draw(a,first,'b'));
  assert.throws(()=>draw(a,{...first,ticket:'fake'}));
  assert.equal(room.getVar('pt','a'),3);
  draw(a,first);
  assert.throws(()=>draw(b,first));
  assert.equal(room.getVar('pt','b'),3);
  assert.equal(view(b).items.length,0);
  assert.equal(pile(b).remaining,1);
  draw(b,opts(b)[0]);
  assert.equal(pile(a).done,true);
  assert.notEqual(view(a).items[0].id,view(b).items[0].id);
  room.restart(room.d.members[0]);
  room.start(room.d.members[0]);
  assert.equal(pile(a).remaining,2);
  assert.notEqual(opts(a)[0].ticket,first.ticket);
});

test('候補の名前から選択して公開する。PCごとの上限と合算コストを適用する',()=>{
  const {a,b,room,pile,opts,view,draw}=setup({mode:'choose', limit:1, remove:false, reveal:'public'}, [
    cards[0], {...cards[1],acquireCost:{flagId:'pt',amount:2}},
  ]);
  const available=opts(a);
  assert.deepEqual(available.map(c=>c.name),['封筒','写真']);
  assert.doesNotMatch(JSON.stringify(view(a)), /非公開/);
  assert.equal(available[0].message,'開封しますか？');
  assert.deepEqual(available[1].costs,['調査点 −3']);
  room.setVar('pt',2,'a');
  assert.ok(opts(a)[1].reason);
  assert.throws(()=>draw(a,available[1]));
  assert.equal(room.getVar('pt','a'),2);
  room.setVar('pt',3,'a');
  draw(a,available[1]);
  assert.equal(room.getVar('pt','a'),0);
  assert.ok(view(b).items.find(it=>it.id===cards[1].id)?.public);
  assert.ok(pile(a).done);
  assert.equal(pile(a).deck,undefined);
  assert.equal(opts(b)[0].name,'封筒');
  assert.throws(()=>draw(a,opts(b)[0]));
});

test('GM配布では受取人の条件とコストを適用。カードの公開設定を山札側で変更できる',()=>{
  const {a,b,gm,room,pile,opts,view,draw}=setup({mode:'order', dealer:true,reveal:'private'},[
    {...cards[0], revealMode:'public',acquireCondition:{op:'char',char:'b'}},
  ]);
  assert.equal(pile(a).deck,undefined);
  assert.equal(pile(b).deck,undefined);
  assert.ok(opts(gm,'a')[0].reason);
  const card=opts(gm,'b')[0];
  assert.throws(()=>draw(gm,card,'a'));
  assert.throws(()=>draw(b,card));
  draw(gm,card,'b');
  assert.equal(room.getVar('pt','b'),2);
  assert.equal(room.getVar('pt','a'),3);
  assert.equal(view(a).items.length,0);
  assert.ok(view(b).items[0].mine);
});

test('GMレスでは各自が引ける。非独占のカードを山に残すと各PCが一度ずつ入手可能',()=>{
  const {a,b,opts,draw,pile,view}=setup({mode:'order',dealer:true,remove:false},cards,'gmless');
  assert.equal(pile(a).deck?.dealer,false);
  draw(a,opts(a)[0]);
  assert.equal(pile(b).remaining,2);
  draw(b,opts(b)[0]);
  assert.equal(view(a).items[0].id,view(b).items[0].id);
  assert.equal(pile(a).remaining,1);
  assert.equal(pile(b).remaining,1);
});

test('共通ボタンの山札と盤面の山札は同じ要素IDでも残り枚数と上限を別々に管理する',()=>{
  const {room,gm,a,b,view,pile,opts}=setup({mode:'choose',limit:1});
  const el = room.sc.phases[0].screen!.elements[0];
  room.sc.hud={elements:[{...el,hideWhenDone:true}]};
  room.restart(gm);
  room.start(gm);
  const button=view(a).hud[0];
  const draw={ticket:button.deck!.recipients[0].cards[0].ticket,charId:'a'};
  assert.throws(()=>room.click(a,'pile',false,undefined,draw));
  room.click(a,'pile',true,undefined,draw);
  assert.equal(view(a).hud.length,0);
  assert.equal(view(b).hud[0].remaining,1);
  assert.equal(pile(a).done,false);
  assert.equal(opts(a)[0].name,'写真');
  assert.equal(pile(b).remaining,2);
});
