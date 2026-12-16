import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomData, Room, type InternalFx } from '../core/engine/room';
import { validateScenario } from '../core/schema';
import { makeCutin, motionKeys } from '../shared/cutin';
import { createScenario, type CutinPart, type CutinTemplate } from '../shared/scenario';

const part: CutinPart = { id:'label', kind:'text', text:'{結果}', x:50, y:50, w:80, h:20 };
const template: CutinTemplate = { id:'vote', name:'投票', style:'layers', layers:[part], seconds:3 };
const media = (id?:string) => id ? 'media/'+id : undefined;

test('部品は奥から順に置き換え、型の未使用の文や画像を送らない', () => {
  const tpl: CutinTemplate = {
    ...template, text:'未使用', image:'cover',
    layers:[
      { ...part, kind:'shape', id:'frame', text:'未使用', image:'unseen', shape:'ellipse', motion:'slide', keys:[{at:75}] },
      { ...part, kind:'image', id:'back' },
      { ...part, kind:'image', id:'face', image:'hero' },
      { ...part, text:'{フェーズ名}　{キャラ名}「{セリフ}」', image:'unseen' },
    ],
  };
  const fx = makeCutin(tpl, { speaker:{ name:'助手', text:'$&' }, phase:'序章', image:'scene' }, media);
  assert.deepEqual(fx.layers?.map(p => p.id), ['frame','back','face','label']);
  assert.equal(fx.layers?.[3].text, '序章　助手「$&」');
  assert.equal(fx.layers?.[1].image, 'media/scene');
  assert.equal(fx.layers?.[2].image, 'media/hero');
  assert.equal(makeCutin(tpl, {}, media).layers?.[1].image, 'media/cover');
  assert.doesNotMatch(JSON.stringify(fx), /未使用|unseen|cover|"keys"/);
});

test('対象のキャラだけに結果を反映したカットインと効果音を送る', () => {
  const sc = createScenario('test', 'テスト', 'blank');
  sc.characters = [{id:'a',name:'助手',playable:true}, {id:'b',name:'探偵',playable:true}];
  sc.cutins = [{ ...template, se:'bell', layers:[{ ...part, text:'{文字}／{結果}' }] }];
  const received: { to:string[]|'all'; fx:InternalFx }[] = [];
  const room = new Room(createRoomData(sc, { code:'test', mode:'gm' }), {
    changed:() => {}, discord:() => {}, fx:(_,to,fx) => received.push({to,fx}),
    mediaUrl:(_,ref) => media(ref ?? undefined),
  });
  const a = room.addMember({role:'player', name:'A', charId:'a'});
  room.addMember({role:'player', name:'B', charId:'b'});
  room.runAction({ do:'cutin', cutin:'投票', text:'探偵', to:'a' }, {});
  assert.deepEqual(received.map(e => [e.to,e.fx.kind]), [[[a.id],'cutin'],[[a.id],'se']]);
  const fx = received[0].fx;
  assert.ok(fx.kind === 'cutin');
  assert.equal(fx.seconds, 3);
  assert.equal(fx.layers?.[0].text, '探偵／探偵');
});

test('演出のキーは設定順を保ったまま時刻順に再生し、標準の動きと切り替えられる', () => {
  const keys = [{at:100,rotate:180}, {at:0,scale:0}, {at:50,x:3}];
  assert.deepEqual(motionKeys({...part,motion:'custom',keys}), [keys[1],keys[2],keys[0]]);
  assert.equal(keys[0].at, 100);
  assert.deepEqual(motionKeys({...part,motion:'none',keys}), []);
  assert.equal(motionKeys({...part,motion:'fade',keys})[0].opacity, 0);
});

test('カットインの部品IDの重複、範囲外、部品とキーの上限を保存時に検出する', () => {
  const sc = createScenario('test', 'テスト', 'blank');
  const accepted = (layers:unknown[]) => validateScenario({...sc, cutins:[{...template,layers}]}).ok;
  const many = Array.from({length:17}, (_,i) => ({...part,id:'part'+i}));
  assert.ok(accepted(many.slice(1)));
  assert.ok(!accepted(many));
  assert.ok(!accepted([part,part]));
  assert.ok(!accepted([{...part,x:201}]));
  assert.ok(!accepted([{...part,motion:'invalid'}]));
  assert.ok(!accepted([{...part,motion:'custom',keys:[{at:101}]}]));
  assert.ok(!accepted([{...part,motion:'custom',keys:Array.from({length:13},(_,i) => ({at:i}))}]));
});
