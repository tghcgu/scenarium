import test from 'node:test';
import assert from 'node:assert/strict';
import { createPhase, createScenario, type PhaseDocuments } from '../shared/scenario';
import { validateScenario } from '../core/schema';
import { review } from '../shared/review';
import { Room, createRoomData } from '../core/engine/room';
import { buildView } from '../core/engine/view';

const config: PhaseDocuments = {
  showOwn:false, paper:'paper', inset:7,
  pages:[
    { kind:'common', ref:'news' },
    { kind:'material', character:'b', ref:'map' },
    { kind:'handout', character:'a', ref:'letter' },
  ],
};

function setup(documents?:PhaseDocuments) {
  const sc = createScenario('read','読む','blank');
  sc.characters = ['a','b'].map(id => ({id,name:id,playable:true,handout:'個人'+id}));
  sc.meta.playersMin = sc.meta.playersMax = 2;
  sc.items = [
    {id:'news',name:'新聞',kind:'material',text:'共通の文[[for:a]]追記a[[/for]]'},
    {id:'map',name:'地図',kind:'material',text:'座標b',image:'image_b'},
  ];
  sc.handouts = [{id:'letter',name:'手紙',text:'差出人a',char:'a',pdf:'pdf_a',background:'image_a'}];
  sc.phases = [{...createPhase('handout'),documents},createPhase('free')];
  const r = validateScenario(sc);
  assert.ok(r.ok);
  const room = new Room(createRoomData(r.scenario,{code:'READ',mode:'gm'}),{
    changed(){},fx(){},discord(){},mediaUrl(_,ref){return ref ? '/media/'+ref : undefined;},
  });
  const gm = room.addMember({role:'gm',name:'GM'});
  const spectator = room.addMember({role:'spectator',name:'見学'});
  const [a,b] = sc.characters.map(c => room.addMember({role:'player',name:c.id,charId:c.id}));
  room.start(gm);
  const view = (m=a) => buildView(room,m,{botReady:false});
  return {room,gm,spectator,a,b,view};
}

test('資料表示のページ、本文と添付素材を役ごとに絞り込み、通常の観戦者には共通の文だけ見せる', () => {
  const {view,a,b,gm,spectator} = setup(config);
  const first = view(a).phase!.documents!;
  assert.equal(first.showOwn,false);
  assert.equal(first.paper,'/media/paper');
  assert.deepEqual(first.pages.map(p => p.text),['共通の文追記a','差出人a']);
  assert.equal(first.pages[1].pdf,'/media/pdf_a');
  assert.deepEqual(view(b).phase!.documents!.pages.map(p => p.text),['共通の文','座標b']);
  assert.doesNotMatch(JSON.stringify(view(a)),/座標b|image_b|個人b/);
  assert.doesNotMatch(JSON.stringify(view(b)),/追記a|差出人a|image_a|pdf_a|個人a/);
  assert.deepEqual(view(spectator).phase!.documents!.pages.map(p => p.text),['共通の文']);
  assert.equal(view(gm).phase!.documents!.pages.length,3);
});

test('未配布の資料はこの場面限りで、割り当てを変えると表示内容も入れ替わる', () => {
  const {room,gm,view,a,b} = setup(config);
  assert.equal(view(a).hos.length,0);
  assert.equal(view(b).items.length,0);
  room.gmAssign(gm,b.id,'a');
  room.gmAssign(gm,a.id,'b');
  assert.equal(view(a).phase!.documents!.pages[1].name,'地図');
  room.setReady(a,true);
  assert.equal(room.d.phaseIndex,0);
  room.setReady(b,true);
  assert.equal(room.d.phaseIndex,1);
  assert.equal(view(b).phase?.documents,undefined);
  assert.doesNotMatch(JSON.stringify(view(b)),/差出人a|pdf_a/);
  assert.doesNotMatch(JSON.stringify(view(a)),/座標b|image_b/);
});

test('持ち主違いと選択漏れを弾き、設定の確認に表示する。既存のHOフェーズは変えない', () => {
  const {room,view,b} = setup({pages:[
    {kind:'handout',ref:'letter',character:'b'},
    {kind:'handout',ref:'letter'},
    {kind:'common',ref:'letter'},
    {kind:'material',ref:'map',character:'missing'},
  ]});
  assert.equal(view(b).phase!.documents!.pages.length,0);
  assert.equal(review(room.sc)[room.phase()!.id].filter(m => m.includes('資料の')).length,4);
  const old = setup().view();
  assert.equal(old.phase?.documents,undefined);
  assert.equal(old.handouts[0].handout,'個人a');
});
