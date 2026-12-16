import type { CSSProperties } from 'react';
import type { ElementV } from '../../../shared/protocol';
import { cx } from '../lib/util';
import './character-status.css';

interface Props {
  data: ElementV['status'];
  css: CSSProperties;
  hidden?: string;
  open?: (id:string) => void;
}

export function CharacterStatusPanel({data, css, hidden, open}:Props) {
  if (!data) return null;
  return <div className={cx('el','character-status',data.vertical && 'is-vertical',hidden)}
    style={css} role="group" aria-label="キャラの状態" onPointerDown={e => e.stopPropagation()}>
    {!data.rows.length && <span>表示するPCがいません</span>}
    {data.rows.map(row => <section key={row.id}>
      <div className="status-identity">
        {row.face ? <img src={row.face} draggable={false} alt="" /> : <b>{Array.from(row.name)[0]}</b>}
        <div><strong>{row.name}</strong>{row.mark && <small>{row.mark}</small>}</div>
      </div>
      {row.values.map(({name,value},i) => <div key={i} className="status-value">
        <span>{name}</span><b>{typeof value === 'boolean' ? value ? 'オン' : 'オフ' : value}</b>
      </div>)}
      {row.cards.length>0 && <div className="status-cards">
        {row.cards.map(item => <button type="button" key={item.id}
          onClick={() => open?.(item.id)} disabled={!open}>{item.name}</button>)}
      </div>}
    </section>)}
  </div>;
}
