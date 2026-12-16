import test from 'node:test';
import assert from 'node:assert/strict';
import { createPhase, createElement, createScenario, findAsset, type Phase, type PhaseGame } from '../shared/scenario';
import { gameIssues, webGameUrl } from '../shared/game';
import { packScenario, readScenario } from '../client/src/lib/archive';
import { localizeScenario, textFields } from '../shared/texts';
import { review, assetUsage } from '../shared/review';
import { validateScenario } from '../core/schema';
import { Room, createRoomData } from '../core/engine/room';
import { playAction } from '../core/engine/commands';
import { buildView } from '../core/engine/view';

const game: PhaseGame = {
  source:'html',content:'<p>test</p>',mode:'single',character:'a',scoreVar:'score',
  results:[{code:'win',actions:[{do:'set',var:'state',value:'won'}]}],
  onTimeout:[{do:'set',var:'state',value:'timeout'}],
  onSkip:[{do:'set',var:'state',value:'skipped'}],
};

function start(phase:Phase) {
  const sc = createScenario('game','作品','blank');
  sc.characters = ['a','b'].map(id => ({id,name:id,playable:true}));
  sc.variables = [
    {id:'score',name:'得点',type:'number',initial:0,perCharacter:true},
    {id:'state',name:'結果',type:'text',initial:''},
  ];
  sc.phases = [phase, createPhase('free','次の場面')];
  sc.meta.playersMin = sc.meta.playersMax = 2;
  const r = validateScenario(sc);
  assert.ok(r.ok);
  const room = new Room(createRoomData(r.scenario, {code:'TEST',mode:'gm'}), {
    changed(){},fx(){},discord(){},mediaUrl(_,ref){return ref ?? undefined;},
  });
  const gm = room.addMember({role:'gm',name:'GM'});
  const [a,b] = sc.characters.map(c => room.addMember({role:'player',name:c.name,charId:c.id}));
  room.start(gm);
  const view = (m=a) => buildView(room,m,{botReady:false});
  return {room,gm,a,b,view};
}

test('進み具合は指定された表示名と到達状況だけをシナリオ順で渡す', () => {
  const {room,gm,view} = start({...createPhase('free'),advance:'gm'});
  const [first,last] = room.sc.phases;
  const progress = {...createElement('system'),sys:'progress' as const,milestones:[
    {phase:last.id,label:'結末'},{phase:'missing',label:'古い名前'},{phase:first.id,label:'導入'},
  ]};
  room.sc.hud={elements:[progress]};
  assert.deepEqual(view().hud[0].milestones,[{label:'導入',state:'current'},{label:'結末',state:'pending'}]);
  room.gmNext(gm);
  assert.deepEqual(view().hud[0].milestones,[{label:'導入',state:'done'},{label:'結末',state:'current'}]);
});

test('作品内プログラムは表示先の場面だけに送り、停止中は表示しない', () => {
  const phase = {...createPhase('free'),advance:'gm' as const};
  const {room,gm,view} = start(phase);
  room.sc.look.programs = [
    {id:'opening',label:'招待状',place:'title',content:'title'},
    {id:'clock',label:'時計',place:'docs',content:'clock'},
    {id:'light',label:'雷',place:'overlay',phase:phase.id,content:'light'},
  ];
  const programs = () => view().room.programs?.map(p => p.id);
  assert.deepEqual(programs(),['clock','light']);
  room.pauseGame(gm,'emergency',false);
  assert.equal(programs(),undefined);
  room.pauseGame(gm,'emergency',true);
  room.gmNext(gm);
  assert.deepEqual(programs(),['clock']);
  room.restart(gm);
  assert.deepEqual(programs(),['opening']);
});

test('外部ゲームは担当者にだけ送り、登録された結果だけを一度受け取る', () => {
  const {room,a,b,view} = start({...createPhase('free'),game,advance:'auto'});
  const round = view().phase!.game!.round;
  assert.equal(view(b).phase?.game?.content,undefined);
  assert.equal(view().phase?.game?.content,game.content);
  const action = {t:'game.finish' as const,round,result:'win',score:28};
  assert.throws(() => playAction(room,b,undefined,action));
  assert.throws(() => playAction(room,a,undefined,{...action,result:'bogus'}));
  playAction(room,a,undefined,action);
  assert.equal(room.getVar('state'),'won');
  assert.equal(room.getVar('score','a'),28);
  assert.equal(room.getVar('score','b'),0);
  assert.equal(room.d.phaseIndex,1);
  assert.throws(() => playAction(room,a,undefined,action));
  assert.equal(webGameUrl('javascript:alert(1)'),undefined);
  assert.equal(webGameUrl('https://example.org/')?.hostname,'example.org');
  assert.ok(gameIssues({...game,results:[]}).length);
});

test('全員の結果を待つ・時間切れ・GMのスキップ', () => {
  const ph = {...createPhase('free'),game:{...game,mode:'each' as const},advance:'auto' as const,timer:2};
  const {room,a,b,gm,view} = start(ph);
  const round = view().phase!.game!.round;
  room.finishGame(a,round,'win',3);
  assert.equal(room.d.phaseIndex,0);
  assert.equal(view().phase?.game?.content,undefined);
  assert.equal(view(b).phase?.game?.done,1);
  room.tick(room.d.timer.endsAt!);
  assert.equal(room.getVar('state'),'timeout');
  assert.equal(room.d.phaseIndex,1);
  room.gmGoto(gm,ph.id);
  assert.throws(() => room.finishGame(b,round,'win'));
  room.gmNext(gm);
  assert.equal(room.getVar('state'),'skipped');
});

test('ゲーム中の配役変更に追従し、観戦に移った人は待たない', () => {
  const ph = {...createPhase('free'),game,advance:'auto' as const};
  const {room,gm,a,b,view} = start(ph);
  const first = view().phase!.game!.round;
  room.gmAssign(gm,b.id,'a');
  assert.equal(view(a).phase?.game?.content,undefined);
  assert.throws(() => room.finishGame(a,first,'win'));
  room.finishGame(b,first,'win');
  assert.equal(room.d.phaseIndex,1);
  const second = start({...ph,game:{...game,mode:'each'}});
  second.room.finishGame(second.a,second.view().phase!.game!.round,'win');
  second.room.gmRole(second.gm,second.b.id,'spectator');
  assert.equal(second.room.d.phaseIndex,1);
});

test('同じゲームを共有する場合は最初の結果だけで進む', () => {
  const {room,a,b,view} = start({...createPhase('free'),game:{...game,mode:'shared'},advance:'auto'});
  const round = view(a).phase!.game!.round;
  assert.equal(view(b).phase?.game?.round,round);
  room.finishGame(b,round,'win',3);
  assert.equal(room.d.phaseIndex,1);
  assert.throws(() => room.finishGame(a,round,'win',9));
  assert.equal(room.getVar('score','a'),0);
});

test('答えごとの分岐は表記ゆれに対応し、正解をPLへ送らない', () => {
  const el = createElement('input');
  el.answerGroups = [{answers:['きいろ１２'],actions:[{do:'set',var:'state',value:'黄'}]}];
  const {room,a,view} = start({...createPhase('board'),screen:{elements:[el]}});
  assert.ok(!JSON.stringify(view()).includes('きいろ１２'));
  room.answer(a,el.id,'キイロ12');
  assert.equal(room.getVar('state'),'黄');
});

test('ZIP往復・翻訳時の命令維持・素材の参照候補・空欄チェック', async () => {
  const sc = createScenario('test','作品','blank');
  sc.assets = [{id:'img',name:'表紙',file:'assets/a.png',kind:'image'}];
  sc.meta.cover='img';
  sc.phases[0].body='文章';
  sc.phases[0].onEnter=[{do:'handout',handout:'ho'}];
  assert.ok(!textFields(sc).some(f => f.value==='ho'));
  assert.ok(review(sc)[sc.phases[0].id].some(w => w.includes('HO')));
  assert.equal(assetUsage(sc).get('img')?.[0],'作品');
  sc.translations={en:{'meta/title':'English'}};
  const archive=packScenario({...sc,assets:[{...sc.assets[0],data:'data:image/png;base64,AAEC'}]});
  const decoded=await readScenario(new File([archive],'作品.zip'));
  assert.equal(decoded.assets[0].data,'data:image/png;base64,AAEC');
  const localized=localizeScenario(decoded,'en');
  assert.equal(localized.meta.title,'English');
  assert.deepEqual(localized.phases[0].onEnter,sc.phases[0].onEnter);
  assert.equal(localized.translations,undefined);
});

test('素材の翻訳でファイル名の参照を保ち、異なる種類には差し替えない', () => {
  const sc = createScenario('test','作品','blank');
  sc.assets = [
    {id:'photo',kind:'image',name:'表紙',file:'assets/japanese.png'},
    {id:'target',kind:'image',name:'Cover',file:'assets/english.png'},
    {id:'folder',kind:'pdf',name:'資料',file:'assets/story.pdf'},
  ];
  sc.translations = {en:{'assets/photo':'target','assets/folder':'photo'}};
  assert.ok(review(sc).translations.length);
  const translated = localizeScenario(structuredClone(sc),'en');
  assert.equal(findAsset(translated.assets,'japanese.png')?.file,'assets/english.png');
  assert.equal(findAsset(translated.assets,'資料')?.file,'assets/story.pdf');
  assert.equal(localizeScenario(sc,'ko').assets[0].file,'assets/japanese.png');
});

