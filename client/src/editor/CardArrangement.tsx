import { useState } from 'react';
import type { Screen, ScreenElement } from '../../../shared/scenario';
import { Modal } from '../ui/Modal';
import { useEd } from './context';
import { Field, NumInput, Select, Toggle } from './fields';
import { applyLayout, arrangeCards, defaultLayout, layoutCards, type LayoutCard } from './cardLayout';
import './card-arrangement.css';

type Props = {
  screen:Screen;
  selection:string[];
  onClose:()=>void;
  onApply:(apply:(elements:ScreenElement[])=>void, ids:string[])=>void;
};

const box = (r:Pick<ScreenElement,'x'|'y'|'w'|'h'>) => ({
  left:r.x+'%',top:r.y+'%',width:r.w+'%',height:r.h+'%',
});

export function CardArrangement({screen,selection,onClose,onApply}:Props) {
  const {sc,assetUrl} = useEd();
  const [initial] = useState(sc);
  const [cards,setCards] = useState(() => layoutCards(screen.elements,sc.items,selection));
  const [options,setOptions] = useState(defaultLayout);
  const [inspect,setInspect] = useState(false);
  const change = (patch:Partial<typeof options>) => setOptions({...options,...patch});
  const edit = (id:string, patch:Partial<LayoutCard>) => setCards(cards.map(c => c.id===id ? {...c,...patch} : c));
  const slots = arrangeCards(cards,options);
  const chosen = cards.filter(c => c.selected);
  const added = chosen.filter(c => c.add).length;
  const bg = assetUrl(screen.background);
  const warning = initial!==sc ? '編集中に作品が更新されました。閉じて開き直してください。'
    : !chosen.length ? '配置するカードを選んでください。'
    : !slots.length ? '画面内に収まる範囲を指定し、列数や間隔を調整してください。' : '';
  const select = (which:'all'|'old'|'none') => setCards(cards.map(c => ({...c, selected:which==='all' || (which==='old' && !c.add)})));
  return <Modal open onClose={onClose} title="カードを自動で並べる" size="lg" footer={<>
    <button className="btn" onClick={onClose}>キャンセル</button>
    <button className="btn btn-primary" disabled={!!warning} onClick={() =>
      onApply(els => applyLayout(els,slots,inspect),chosen.map(c => c.id))}>{chosen.length}枚を配置</button>
  </>}>
    <div className="arrange-grid">
      <div>
        <div className="arrange-preview" aria-label="配置の見本">
          {bg && <img alt="" src={bg}/>}
          <div className="arrange-region" style={box(options)} />
          {slots.map((r,i) => <span key={i} className={r.card ? 'arrange-card' : 'arrange-heading'} style={box(r)}>
            {r.card ? r.card.name : r.group}
          </span>)}
        </div>
        <p className="small muted">選んだカードだけを表示しています。盤面上の他の要素は移動しません。</p>
        <div className="arrange-options">
          <Field label="カードの形"><Select value={options.shape} onChange={shape => change({shape})}
            options={[[ 'tall','縦長'],['square','正方形'],['wide','横長']]}/></Field>
          {([['columns','列数（0で自動）'],['gap','間隔（%）'],['x','左から（%）'],['y','上から（%）'],['w','幅（%）'],['h','高さ（%）']] as const).map(([key,label]) =>
            <label className="small" key={key}>{label}<NumInput value={options[key]} min={0} max={key==='columns'?undefined:100}
              step={key==='columns'?1:0.5} onChange={v => change({[key]:v})}/></label>)}
        </div>
        <Toggle checked={options.titles} onChange={titles => change({titles})} label="グループ名を見出しとして全員に表示"/>
        {options.titles && <p className="small muted">見出しは盤面のテキストとして追加します。カードに表示制限があっても見出しは公開されます。</p>}
        {!!added && <Toggle checked={inspect} onChange={setInspect} label={`新しい${added}枚は押すと調べられるようにする`}/>}
        {warning && <div className="notice notice-warn mt" role="alert">{warning}</div>}
      </div>
      <div>
        <div className="row mb">
          <button className="btn btn-sm" onClick={() => select('all')}>すべて選択</button>
          <button className="btn btn-sm" onClick={() => select('old')}>配置済みだけ</button>
          <button className="btn btn-sm" onClick={() => select('none')}>解除</button>
        </div>
        <p className="small muted">同じグループをまとめ、順番の小さいカードから配置します。「追加」は新たに盤面に置くカードです。</p>
        <div className="arrange-list">
          <div className="arrange-row small muted"><span>カード</span><span>グループ</span><span>順番</span></div>
          {cards.map((card,i) => <div className="arrange-row" key={card.id}>
            <label className="check"><input type="checkbox" checked={card.selected} onChange={e => edit(card.id,{selected:e.target.checked})}/>
              <span>{card.add && <span className="kind-tag">追加</span>} {card.name}</span>
            </label>
            <input className="input" aria-label={`グループ ${i+1} ${card.name}`} value={card.group} onChange={e => edit(card.id,{group:e.target.value})}/>
            <input className="input" type="number" aria-label={`順番 ${i+1} ${card.name}`} value={card.order} onChange={e => edit(card.id,{order:Number(e.target.value)})}/>
          </div>)}
          {!cards.length && <p className="small muted">先に「情報・アイテム」にカードを作成してください。</p>}
        </div>
      </div>
    </div>
  </Modal>;
}
