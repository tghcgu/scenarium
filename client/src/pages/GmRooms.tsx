import { useEffect, useState } from 'react';
import type { RoomListItem } from '../../../shared/protocol';
import { api } from '../lib/api';
import { Modal } from '../ui/Modal';

const states = {
  lobby: { label: '開始前', badge: 'badge-accent' },
  playing: { label: '進行中', badge: 'badge-green' },
  suspend: { label: '中断中', badge: 'badge-yellow' },
  emergency: { label: '緊急停止中', badge: 'badge-red' },
  ended: { label: '終了済み', badge: '' },
};
const date = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'short', timeStyle: 'short' });
const normalize = (text: string) => text.normalize('NFKC').toLowerCase();
const stateOf = (room: RoomListItem) => room.status === 'playing' && room.pause ? room.pause : room.status;

export function GmRooms() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn btn-sm" onClick={() => setOpen(true)}>GMの部屋一覧</button>
      {open && <RoomList onClose={() => setOpen(false)} />}
    </>
  );
}

function RoomList({ onClose }: { onClose: () => void }) {
  const [rooms, setRooms] = useState<RoomListItem[] | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [state, setState] = useState('');
  const [includeTests, setIncludeTests] = useState(true);

  const load = () => {
    setError('');
    setRooms(null);
    api<RoomListItem[]>('GET', '/api/rooms?role=gm')
      .then(setRooms)
      .catch((e: Error) => setError(e.message));
  };
  useEffect(load, []);

  const query = normalize(search.trim());
  const visible = (rooms ?? []).filter(r =>
    (includeTests || !r.test) && (!state || stateOf(r) === state)
    && (normalize(r.title).includes(query) || normalize(r.code).includes(query)),
  );
  return (
    <Modal open title="GMの部屋一覧" onClose={onClose}>
      <div className="row mb">
        <input className="input grow" type="search" aria-label="タイトルまたは部屋コード" placeholder="タイトル・部屋コード"
          style={{ minWidth: 165 }} value={search} onChange={e => setSearch(e.target.value)} />
        <select className="select" style={{ width: 'auto' }} aria-label="部屋の状態" value={state} onChange={e => setState(e.target.value)}>
          <option value="">すべての状態</option>
          {Object.entries(states).map(([id, s]) => <option key={id} value={id}>{s.label}</option>)}
        </select>
      </div>
      <div className="row mb">
        <label className="check"><input type="checkbox" checked={includeTests} onChange={e => setIncludeTests(e.target.checked)} />テストを含める</label>
        <span className="spacer" />
        {rooms && <span className="small muted" aria-live="polite">{visible.length}件・更新順</span>}
        <button className="btn btn-sm" disabled={!rooms && !error} onClick={load}>更新</button>
      </div>
      {error ? <div className="notice notice-warn" role="alert">{error}</div>
        : !rooms ? <div className="empty">読み込み中…</div>
        : !rooms.length ? <div className="empty">GMを担当している部屋はまだありません。</div>
        : !visible.length ? <div className="empty">条件に合う部屋がありません。</div>
        : visible.map(room => {
          const status = states[stateOf(room)];
          return (
            <a key={room.code} className="recent-item" href={`/r/${room.code}`}>
              <span className="grow">
                <span className="row">
                  <span className={`badge ${status.badge}`}>{status.label}</span>
                  <code>{room.code}</code>
                  {room.test && <span className="badge">テスト</span>}
                </span>
                <strong style={{ overflowWrap: 'anywhere' }}>{room.title || '（無題）'}</strong>
                <span className="row small muted">{date.format(room.updatedAt)} 更新</span>
              </span>
              <span className="small nowrap">{room.status === 'ended' ? '結果を見る' : '部屋に戻る'} →</span>
            </a>
          );
        })}
    </Modal>
  );
}
