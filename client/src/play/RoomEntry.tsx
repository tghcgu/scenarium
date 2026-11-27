// URLから部屋に入る（ログインなし）：GMが登録した一覧から自分を選ぶ／DiscordのIDを入れる
import { useEffect, useState } from 'react';
import { api, loginUrl, type Me } from '../lib/api';
import { toast } from '../ui/Toasts';

interface Seat {
  id: string;
  name: string;
  avatar?: string;
  char?: string;
  color?: string;
  entered: boolean;
}
interface Entry {
  title: string;
  status: string;
  cover?: string | null;
  allowGuests: boolean;
  canUseId: boolean;
  seats: Seat[];
}

export function RoomEntry({ code, me }: { code: string; me: Me }) {
  const [info, setInfo] = useState<Entry | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Entry>('GET', `/api/rooms/${code}/entry`)
      .then(setInfo)
      .catch((e) => setError((e as Error).message));
  }, [code]);

  const enter = async (path: string, body: unknown) => {
    setBusy(true);
    try {
      await api('POST', `/api/rooms/${code}/${path}`, body);
      location.reload();
    } catch (e) {
      toast((e as Error).message, 'error');
      setBusy(false);
    }
  };

  let body;
  if (error) body = <p className="muted">{error}</p>;
  else if (!info) body = <p className="muted">読み込み中…</p>;
  else
    body = (
      <>
        {info.seats.length > 0 && (
          <>
            <div className="field-label mb">あなたはどれ？</div>
            <div className="seat-list">
              {info.seats.map((s) => (
                <button key={s.id} className="seat" disabled={busy} onClick={() => void enter('claim', { memberId: s.id })}>
                  {s.avatar ? <img className="avatar" src={s.avatar} alt="" /> : <span className="avatar">{s.name.slice(0, 1)}</span>}
                  <span className="grow ellipsis">
                    <b>{s.name}</b>
                    {s.char && <span style={{ color: s.color }}>（{s.char}）</span>}
                  </span>
                  {s.entered && <span className="badge">入室済み</span>}
                </button>
              ))}
            </div>
          </>
        )}
        {info.canUseId && (
          <form
            className={info.seats.length ? 'mt' : ''}
            onSubmit={(e) => {
              e.preventDefault();
              if (input.trim()) void enter('guest', { discord: input.trim() });
            }}
          >
            <div className="field-label mb">{info.seats.length ? '一覧にいない人は、DiscordのIDで入る' : 'DiscordのIDを入れて入る'}</div>
            <div className="row row-nowrap">
              <input className="input grow" placeholder="Discordのユーザー名" value={input} onChange={(e) => setInput(e.target.value)} autoFocus={!info.seats.length} />
              <button className="btn btn-primary" type="submit" disabled={busy || !input.trim()}>
                入る
              </button>
            </div>
            <div className="field-help mt-sm">Discordのプロフィールに出ている英数字の名前です（例：sangeki_123）。</div>
          </form>
        )}
        {!info.seats.length && !info.canUseId && <p className="small muted">この部屋には、GMに登録してもらうと入れます。</p>}
      </>
    );

  return (
    <div className="join-page">
      <div className="card join-card">
        {info?.cover && <div className="join-cover" style={{ backgroundImage: `url(${info.cover})` }} />}
        <h2 style={{ margin: '10px 0 14px' }}>{info?.title ?? '部屋に入る'}</h2>
        {body}
        {me.discord.loginReady && (
          <a className="small muted mt" style={{ display: 'inline-block' }} href={loginUrl()}>
            Discordでログインして入る
          </a>
        )}
      </div>
    </div>
  );
}
