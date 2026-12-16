import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement, type Item, type ScreenElement } from '../shared/scenario';
import { applyLayout, arrangeCards, defaultLayout, layoutCards } from '../client/src/editor/cardLayout';

const items:Item[] = ['紙','ペン','鍵','封筒','印鑑'].map((name,i) => ({
  name,id:'i'+i,kind:'info',tab:i===2?'ロビー':'書斎',
}));

test('カードの形を16:9の盤面上で保ち、グループと指定された順番で配置する', () => {
  const cards = layoutCards([],items,[]);
  for (const c of cards) c.selected = true;
  cards[1].order=0;
  for (const shape of ['wide','square','tall'] as const) {
    const slots = arrangeCards(cards,{...defaultLayout,shape,titles:true,columns:2});
    assert.deepEqual(slots.map(s => s.card?.name ?? s.group),['書斎','ペン','紙','封筒','印鑑','ロビー','鍵']);
    for (const [i,s] of slots.entries()) {
      if (s.card) assert.ok(Math.abs(s.w*16/(s.h*9)-({wide:1.5,square:1,tall:2/3})[shape])<1e-6);
      assert.ok(s.x>=4.9999 && s.y>=12.9999 && s.x+s.w<=95.0001 && s.y+s.h<=85.0001);
      for (const t of slots.slice(0,i))
        assert.ok(s.x+s.w<=t.x || t.x+t.w<=s.x || s.y+s.h<=t.y || t.y+t.h<=s.y);
    }
  }
});

test('選んだカードだけを移動し、既存の権限と処理を維持する。再配置でも見出しを重複させない', () => {
  const old:ScreenElement = {...createElement('item'),item:'i0',visibleTo:['pc'],inspect:false,cost:{var:'fee',amount:3}};
  const other = {...createElement('item'),item:'i2'};
  const elements = [structuredClone(old), structuredClone(other)];
  const cards = layoutCards(elements,items,[old.id]);
  assert.deepEqual(cards.filter(c => c.selected).map(c => c.id),[old.id]);
  cards.find(c => c.item==='i1')!.selected=true;
  const slots=arrangeCards(cards,{...defaultLayout,titles:true});
  applyLayout(elements,slots,true);
  assert.deepEqual(elements[1],other);
  assert.deepEqual(elements[0].visibleTo,old.visibleTo);
  assert.deepEqual(elements[0].cost,old.cost);
  assert.equal(elements[0].inspect,false);
  assert.equal(elements.find(e => e.item==='i1')?.inspect,true);
  applyLayout(elements,slots,true);
  assert.equal(elements.length,4);
  assert.equal(elements.filter(e => e.type==='text').length,1);
});

test('並べるカードが増えると自動縮小し、範囲外や小さすぎる位置指定は拒否する', () => {
  const cards = layoutCards([],items,[]);
  for (const c of cards) c.selected = true;
  const many=arrangeCards(cards,defaultLayout);
  assert.ok(many[0].h < arrangeCards(cards.slice(0,1),defaultLayout)[0].h);
  for (const patch of [{x:-1},{y:95},{w:0.3},{columns:1.5},{gap:100},{h:NaN}])
    assert.deepEqual(arrangeCards(cards,{...defaultLayout,...patch}),[]);
});
