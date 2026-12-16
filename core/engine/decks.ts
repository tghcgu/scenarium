import { phaseScreen } from '../../shared/board';
import type { Screen, ScreenElement, Scenario } from '../../shared/scenario';
import type { ElementV } from '../../shared/protocol';
import type { Member, Room } from './room';

export type Decks = Record<string, { id: string; ticket: string }[]>;

export function deckRules(el: ScreenElement) {
  return el.type === 'input' || el.type === 'system' || (el.type === 'item' && el.inspect && el.item) ? undefined : el.deck;
}

// 同じ画面の山はフェーズの再訪や再接続で引き直さない。共有盤面セットは山も共有する。
export function shuffleDecks(sc: Scenario, ticket: () => string) {
  const decks: Decks = {};
  const add = (key: string, screen?: Screen) => {
    for (const el of screen?.elements ?? []) {
      const rules = deckRules(el);
      const id = key + ':' + el.id;
      if (!rules || decks[id]) continue;
      const cards = [...new Set(el.gives ?? [])].map(id => ({ id, ticket: ticket() }));
      if (rules.mode === 'random') cards.sort((a,b) => a.ticket < b.ticket ? -1 : a.ticket > b.ticket ? 1 : 0);
      decks[id] = cards;
    }
  };
  add('hud', sc.hud);
  for (const loc of sc.locations ?? []) add('loc:' + loc.id, loc.screen);
  for (const ph of sc.phases) {
    const { key, screen } = phaseScreen(sc, ph);
    add(key, screen);
  }
  return decks;
}

export function canDeal(room: Room, el: ScreenElement) {
  return !!deckRules(el)?.dealer && room.d.mode === 'gm';
}

// 表示時と確定時の両方で、引ける人とカードをサーバーの現在の状態から計算する。
export function drawOptions(room: Room, key: string, el: ScreenElement, actor: Member, receiver: Member) {
  const rules = deckRules(el);
  const dealer = canDeal(room, el);
  const char = receiver.charId;
  if (!rules || !char || receiver.role !== 'player' || !room.character(char)?.playable ||
      (dealer ? actor.role !== 'gm' : actor.id !== receiver.id)) return;
  const v = room.viewerOf(receiver);
  if (dealer && key !== 'hud' && room.screenFor(v)?.key !== key) return;
  if (!room.elementVisible(el,v,false,key) || !room.elementEnabled(el,v) || room.elementState(key,el,v).done) return;
  const stack = key + ':' + el.id;
  const clicks = room.d.clicks[stack] ?? [];
  const cards = [];
  for (const entry of room.d.decks?.[stack] ?? []) {
    if (!room.isItemFree(entry.id, char)) continue;
    const item = room.sc.items.find(it => it.id === entry.id);
    if (!item) continue;
    const card = rules.reveal ? { ...item, revealMode: rules.reveal } : item;
    const inspection = room.inspectCost(el,receiver,card);
    const option = { ticket: entry.ticket + '-' + clicks.length, card, costs:inspection.costs, reason:inspection.reason };
    if (rules.mode === 'choose') cards.push(option);
    else {
      // 抽選時は条件を満たす山の先頭だけが候補。順番指定では上のカードを飛ばさない。
      if (!inspection.reason || rules.mode === 'order') {
        cards.splice(0,cards.length,option);
        break;
      }
      if (!cards.length) cards.push(option);
    }
  }
  if (!cards.length) return;
  const left = rules.limit && rules.limit - clicks.filter(c => c === char).length;
  return { char, cards, left };
}

export function deckView(room: Room, key: string, el: ScreenElement, actor: Member): ElementV['deck'] {
  const rules = deckRules(el);
  if (!rules || room.d.status !== 'playing' || room.d.gate || room.d.pause || actor.role === 'spectator') return;
  const dealer = canDeal(room, el);
  if ((dealer && actor.role !== 'gm') || (!dealer && actor.role !== 'player')) return;
  const recipients = (dealer ? room.players() : [actor]).flatMap(member => {
    const options = drawOptions(room, key, el, actor, member);
    if (!options) return [];
    const { char, cards, left } = options;
    return [{
      charId:char, name:room.charName(char), left,
      cards: cards.map(({card,ticket,costs,reason}) => ({
        ticket,
        name: rules.mode === 'choose' ? card.name : undefined,
        message: !reason && card.confirmMessage ? room.renderText(card.confirmMessage,room.viewerOf(member)) : undefined,
        costs: Array.from(costs, ([id,amount]) => (room.sc.variables.find(v => v.id === id)?.name ?? 'ポイント') + ' −' + amount),
        reason
      }))
    }];
  });
  return recipients.length ? {mode:rules.mode, dealer, recipients} : undefined;
}
