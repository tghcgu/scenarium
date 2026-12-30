// 招待URLからの参加。ログインの有無にかかわらず、空いているキャラクターを選ぶ。
import { useEffect, useState } from 'react';
import { api, loginUrl, type Me } from '../lib/api';
import './room-entry.css';

interface Entry {
  code: string;
  title: string;
  status: 'lobby' | 'playing' | 'ended';
  mode: 'gm' | 'gmless';
  cover?: string | null;
  discord: boolean;
  allowGuests: boolean;
  canJoin: boolean;
  full: boolean;
  characters: { id: string; name: string; color?: string; image?: string | null; taken: boolean }[];
}

function closedReason(info: Entry) {
  if (info.status === 'ended') return 'この卓は終了しました。';
  if (!info.allowGuests) return '現在、この部屋では新しい参加者を募集していません。';
  if (!info.canJoin) return '現在、途中参加はできません。再開や配役のタイミングを主催者に確認してください。';
  return null;
}

export function RoomEntry({ code, me, onReturn }: { code: string; me: Me; onReturn?: () => void }) {
  const [info, setInfo] = useState<Entry | null>(null);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const path = `/api/rooms/${encodeURIComponent(code)}`;

  useEffect(() => {
    let active = true;
    setLoadError('');
    setInfo(null);
    api<Entry>('GET', `${path}/entry`)
      .then((value) => { if (active) setInfo(value); })
      .catch((error) => { if (active) setLoadError(error.message); });
    return () => { active = false; };
  }, [path, refresh]);

  const join = async (charId: string, spectator = false) => {
    setBusy(true);
    setNotice('');
    try {
      if (!navigator.cookieEnabled) throw new Error('このブラウザでCookieを許可してください。');
      if (spectator) await api('POST', `${path}/join`, { spectator: true });
      else await api('POST', `${path}/character`, { charId });
      location.reload();
    } catch (error) {
      // 先にほかの人が選んだ場合も、空いている役をその場で選び直せる。
      setNotice((error as Error).message);
      setRefresh((n) => n + 1);
      setBusy(false);
    }
  };

  const closed = info && closedReason(info);
  const canWatch = !onReturn && me.user && !me.user.guest && info?.allowGuests && info.status !== 'ended';
  return (
    <main className="join-page room-entry">
      <div className="card join-card">
        {info?.cover && <img className="join-cover" src={info.cover} alt="" />}
        <div className="small muted">部屋 {code}{info && (info.mode === 'gm' ? '　GMあり' : '　GMレス')}</div>
        <h1>{info?.title ?? '部屋に入る'}</h1>
        {notice && <p className="notice notice-warn" role="alert">{notice}</p>}
        {loadError ? <p role="alert">{loadError}</p> : !info ? (
          <p className="muted" role="status">読み込み中…</p>
        ) : closed ? (
          <p className="muted">{closed}</p>
        ) : (
          <>
            {info.full && <p className="notice" role="status">この部屋は満席です。</p>}
            {info.characters.length > 0 ? (
              <>
                <h2>{info.full ? 'キャラクター' : 'キャラクターを選んで参加'}</h2>
                <div className="seat-list">
                  {info.characters.map((ch) => (
                    <button
                      className="seat" key={ch.id} style={{ borderInlineStartColor: ch.color }}
                      disabled={busy || ch.taken || info.full} onClick={() => void join(ch.id)}
                    >
                      {ch.image ? <img className="avatar" alt="" src={ch.image} /> : <span className="avatar" aria-hidden="true">{Array.from(ch.name)[0]}</span>}
                      <b className="grow">{ch.name}</b>
                      <span className="small">{ch.taken ? '選択済み' : info.full ? '' : '選ぶ'}</span>
                    </button>
                  ))}
                </div>
              </>
            ) : !info.full && (
              <button className="btn btn-primary btn-block btn-lg" disabled={busy} onClick={() => void join('')}>この部屋に参加する</button>
            )}
            {!info.full && <p className="small muted">再入室するときは、同じブラウザでこのURLを開いてください。</p>}
          </>
        )}
        <div className="row mt">
          {onReturn && (info?.full || closed) && <button className="btn btn-sm" onClick={onReturn}>自分の席に戻る</button>}
          {canWatch && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void join('', true)}>観戦する</button>}
          {info?.discord && !me.user && me.discord.loginReady && <a className="small muted" href={loginUrl()}>Discordで登録済みの方</a>}
          <div className="spacer" />
          {info?.status !== 'ended' && (info || loadError) && (
            <button className="btn btn-sm" disabled={busy} onClick={() => { setNotice(''); setRefresh((n) => n + 1); }}>
              {loadError ? '再試行' : '空き状況を更新'}
            </button>
          )}
        </div>
      </div>
    </main>
  );
}
