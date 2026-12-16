import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement, createPhase, createScenario, type Item, type Location } from '../shared/scenario';
import { createRoomData, Room, type Member } from '../core/engine/room';
import { buildView } from '../core/engine/view';
import { validateScenario } from '../core/schema';
import { playAction } from '../core/engine/commands';

function game(card: Partial<Item>, locations?: Location[]) {
  const sc = createScenario('cards', '調査テスト', 'blank');
  sc.characters = ['a', 'b', 'c'].map((id) => ({ id, name: id.toUpperCase(), playable: true }));
  sc.items = [{ id: 'card', name: '手紙', kind: 'info', text: '非公開の真相', image: 'back', frontImage: 'front', ...card }];
  sc.variables = [{ id: 'pt', name: '調査ポイント', type: 'number', initial: 3, perCharacter: true }];
  const board = createPhase(locations ? 'explore' : 'board');
  board.screen = { elements: [
    { ...createElement('item'), id: 'inspect', item: 'card', inspect: true, cost: { var: 'pt', amount: 1 } },
    { ...createElement('button'), id: 'deck', gives: ['card'] },
  ] };
  sc.locations = locations;
  sc.phases = [board];
  const parsed = validateScenario(sc);
  assert.ok(parsed.ok);
  const room = new Room(createRoomData(parsed.scenario, { code: 'TEST', mode: 'gm' }), {
    changed() {}, fx() {}, discord() {}, mediaUrl(_, ref) { return ref ?? undefined; },
  });
  const gm = room.addMember({ role: 'gm', name: 'GM' });
  const [a, b, c] = sc.characters.map(({ id }) => room.addMember({ role: 'player', name: id, charId: id }));
  room.start(gm);
  const view = (m: Member) => buildView(room, m, { botReady: false });
  return { room, gm, a, b, c, view };
}

test('注目は公開中のカードだけ。観戦者には操作を渡さず、非公開に戻ると消える', () => {
  const {room,a,b,view} = game({});
  const watcher = room.addMember({role:'spectator',name:'観戦'});
  const action = {t:'item.spotlight',item:'card'} as const;
  assert.throws(() => playAction(room,a,undefined,action));
  room.sc.meta.allowSpotlight = true;
  assert.throws(() => playAction(room,a,undefined,action));
  room.giveItem('card','public',{});
  assert.throws(() => playAction(room,watcher,undefined,action));
  playAction(room,a,undefined,action);
  assert.equal(view(b).room.spotlight?.item,'card');
  assert.equal(view(watcher).room.allowSpotlight,false);
  assert.throws(() => playAction(room,b,undefined,action));
  room.d.items.card.public = false;
  assert.equal(view(b).room.spotlight,undefined);
});

test('調査前の表示、条件・確認と合算コスト、持ち出しの競合', () => {
  const { room, gm, a, b, c, view } = game({
    confirmMessage: '調べる？', exclusive: false, takeOut: true,
    acquireCondition: { op: 'not', cond: { op: 'char', char: 'c' } }, lockedMessage: '開けられない',
    acquireCost: { flagId: 'pt', amount: 2 },
  });
  const button = view(a).screen!.elements[0];
  assert.equal(button.item?.image, 'front');
  assert.equal(button.confirmMessage, '調べる？');
  assert.equal(button.cost?.amount, 3);
  assert.equal(view(c).screen?.elements[0].lockedMessage, '開けられない');
  assert.equal(view(c).screen?.elements[0].confirmMessage, undefined);
  assert.throws(() => room.click(a, 'inspect'));
  assert.throws(() => room.click(c, 'inspect', false, 'card'));
  room.setVar('pt', 2, 'b');
  assert.throws(() => room.click(b, 'inspect', false, 'card'));
  assert.equal(room.getVar('pt', 'b'), 2);
  assert.deepEqual(room.d.clicks, {});
  room.setVar('pt', 3, 'b');
  playAction(room, a, undefined, { t: 'click', element: 'inspect', confirmId: button.confirmId });
  assert.throws(() => room.click(b, 'inspect', false, 'card'));
  assert.equal(room.getVar('pt', 'a'), 0);
  assert.equal(room.getVar('pt', 'b'), 3);
  assert.equal(view(a).items[0].mine, true);
  assert.doesNotMatch(JSON.stringify(view(b)), /非公開の真相/);
  for (const p of [a, b, c, gm]) assert.ok(!view(p).screen!.elements.some((el) => el.id === 'inspect'));
  room.gmItem(gm, 'card', 'take');
  assert.ok(view(b).screen!.elements.some((el) => el.id === 'inspect'));
});

test('複数人の所持・他人への譲渡・カード上の処理を権限付きで適用', () => {
  const { room, a, b, c, view } = game({
    exclusive: false, showable: false, clueActions: [{
      id: 'use', label: '裏を読む', condition: { op: 'char', char: 'b' },
      hotspot: { x: 0, y: 0, width: 0.2, height: 0.3 }, actions: [{ do: 'add', var: 'pt', value: 1, char: 'actor' }],
    }],
  });
  assert.throws(() => room.useCard(b, 'card', 'use'));
  room.click(a, 'deck');
  room.click(b, 'deck');
  assert.throws(() => room.click(a, 'deck'));
  assert.equal(view(b).items[0].actions?.[0].label, '裏を読む');
  assert.equal(view(a).items[0].actions?.length, 0);
  assert.throws(() => room.useCard(a, 'card', 'use'));
  assert.throws(() => room.playerShare(a, 'card', ['c']));
  room.playerGive(a, 'card', 'c');
  assert.equal(view(a).items.length, 0);
  assert.ok(view(c).items[0].mine);
  assert.ok(view(b).items[0].mine);
  assert.equal(room.evalCond({ op: 'has', item: 'card', char: 'b' }, {}), true);
  playAction(room, b, undefined, { t: 'item.use', item: 'card', action: 'use' });
  assert.equal(room.getVar('pt', 'b'), 4);
});

test('個別の初期位置、入室制限、定員はメニュー・ボタン両方で判定', () => {
  const target = { ...createElement('button'), id: 'go', cost: { var: 'pt', amount: 1 }, onClick: [{ do: 'move' as const, location: 'office' }] };
  const { room, a, b, c, view } = game({}, [
    { id: 'hall', name: '廊下', screen: { elements: [target] } },
    { id: 'office', name: '書斎', capacity: 1, allowedCharacterIds: ['a', 'b'], initialCharacterIds: ['b'], screen: { elements: [] } },
  ]);
  assert.equal(view(a).location?.id, 'hall');
  assert.equal(view(b).location?.id, 'office');
  assert.ok(view(a).locations?.find((l) => l.id === 'office')?.full);
  assert.equal(view(c).locations?.some((l) => l.id === 'office'), false);
  assert.throws(() => room.move(a, 'office'));
  assert.throws(() => room.click(a, 'go'));
  assert.equal(room.getVar('pt', 'a'), 3);
  room.move(b, 'hall');
  assert.throws(() => room.click(c, 'go'));
  room.click(a, 'go');
  assert.equal(view(a).location?.id, 'office');
  assert.equal(room.getVar('pt', 'a'), 2);
});
