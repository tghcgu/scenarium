import { useState } from 'react';
import type { ElementV } from '../../../shared/protocol';
import type { Act } from '../lib/room';
import { Modal } from '../ui/Modal';
import { RichText } from '../ui/RichText';

type Deck = NonNullable<ElementV['deck']>;
type Card = Deck['recipients'][number]['cards'][number];

// 操作を始めた時点の候補を保ち、他の人が先に引いたときに別のカードへすり替わらないようにする。
export function useDeck(elements: ElementV[], act: Act, hud = false) {
  const [opened,setOpened] = useState<ElementV>();
  const current = elements.find(el => el.id === opened?.id);
  const close = () => setOpened(undefined);
  const modal = opened?.deck && (
    <DrawDialog el={opened} deck={opened.deck} hud={hud} act={act} onClose={close}
      changed={!current?.clickable || current.disabled || JSON.stringify(current.deck) !== JSON.stringify(opened.deck)}/>
  );
  return { open: setOpened, modal };
}

function DrawDialog({ el, deck, hud, act, changed, onClose }: {
  el: ElementV; deck: Deck; hud:boolean; act: Act; changed:boolean; onClose: () => void;
}) {
  const [target,setTarget] = useState(deck.dealer ? '' : deck.recipients[0].charId);
  const [busy,setBusy] = useState(false);
  const receiver = deck.recipients.find(c => c.charId === target);
  const draw = async (card:Card) => {
    if (busy || !receiver || changed) return;
    setBusy(true);
    try {
      const res = await act({ t:'click', element:el.id, hud, draw:{ ticket:card.ticket,charId:receiver.charId } });
      if (res.ok) onClose();
    } finally { setBusy(false); }
  };
  return <Modal open onClose={onClose} title={el.label || '山札'}>
    {changed ? <p>山札か受取人が変わりました。閉じてもう一度確認してください。</p> : <>
      {deck.dealer && <label>渡す相手
        <select className="select mb" disabled={busy} value={target} onChange={e => setTarget(e.target.value)}>
          <option value="">選んでください</option>
          {deck.recipients.map(r => <option key={r.charId} value={r.charId}>{r.name}</option>)}
        </select>
      </label>}
      {receiver && <>
        <div className="small muted mb">{receiver.name}　{deck.mode==='choose' ? 'カードを選ぶ' : deck.mode==='random' ? 'ランダムで1枚' : '上から1枚'}
          {receiver.left != null && '　引けるのはあと'+receiver.left+'枚'}</div>
        {receiver.cards.map(card => <div className="card mb" key={card.ticket}>
          {card.name && <strong>{card.name}</strong>}
          {card.message && <RichText text={card.message}/>}
          {card.costs.length > 0 && <p>{card.costs.join(' ／ ')}</p>}
          {card.reason ? <p className="muted">{card.reason}</p> :
            <button className="btn btn-primary" disabled={busy} onClick={() => void draw(card)}>
              {deck.dealer ? receiver.name+'に配る' : 'このカードを引く'}
            </button>}
        </div>)}
      </>}
    </>}
  </Modal>;
}
