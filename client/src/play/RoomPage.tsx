// /r/:code — 部屋に入る（Discordでログインした本人として）
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/auth';
import { useRoom } from '../lib/room';
import { toast } from '../ui/Toasts';
import { PlayScreen } from './PlayScreen';

interface RoomInfo {
  code: string;
  title: string;
  description?: string;
  status: 'lobby' | 'playing' | 'ended';
  mode: 'gm' | 'gmless';
  allowGuests: boolean;
  cover?: string;
  playersMin: number;
  playersMax: number;
  memberCount: number;
  test: boolean;
  discord: boolean;
  me: { member: boolean; role?: string };
}

function Message({ title, body }: { title: string; body?: string }) {
  return (
    <div className="join-page">
      <div className="card join-card">
        <h2>{title}</h2>
        {body && <p className="muted">{body}</p>}
        <a className="btn" href="/">
          トップへ
        </a>
      </div>
    </div>
  );
}

function JoinGate({ info, onJoined }: { info: RoomInfo; onJoined: () => void }) {
  const me = useMe();
  const [spectator, setSpectator] = useState(false);
  const [busy, setBusy] = useState(false);
  const join = async () => {
    setBusy(true);
    try {
      await api('POST', `/api/rooms/${info.code}/join`, { spectator });
      onJoined();
    } catch (e) {
      toast((e as Error).message, 'error');
      setBusy(false);
    }
  };
  return (
    <div className="join-page">
      <div className="card join-card">
        <div className="join-cover" style={info.cover ? { backgroundImage: `url(${info.cover})` } : undefined} />
        <h2 style={{ marginBottom: 4 }}>{info.title}</h2>
        <div className="row mb">
          <span className="badge">部屋 {info.code}</span>
          <span className="badge">{info.mode === 'gm' ? 'GMあり' : 'GMレス'}</span>
          <span className="badge">
            {info.playersMin === info.playersMax ? info.playersMin : `${info.playersMin}〜${info.playersMax}`}人
          </span>
          <span className="badge">{info.status === 'lobby' ? '募集中' : info.status === 'playing' ? 'プレイ中' : '終了'}</span>
        </div>
        {info.test ? (
          <p className="muted">これはテストプレイ用の部屋です。</p>
        ) : !info.allowGuests ? (
          <p className="muted">この部屋は、Discordに出た案内の「参加する」ボタンを押してから入ってください。</p>
        ) : (
          <>
            <div className="row mb">
              {me.user.avatar ? <img className="avatar" src={me.user.avatar} alt="" /> : <span className="avatar">{me.user.name.slice(0, 1)}</span>}
              <span>
                <b>{me.user.name}</b> として参加します
              </span>
            </div>
            <label className="check mb">
              <input type="checkbox" checked={spectator} onChange={(e) => setSpectator(e.target.checked)} />
              観戦者として入る（プレイには参加しません）
            </label>
            <button className="btn btn-primary btn-block btn-lg" disabled={busy} onClick={join}>
              入室する
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export function RoomPage({ code }: { code: string }) {
  const [info, setInfo] = useState<RoomInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);
  const room = useRoom(code, joined);

  useEffect(() => {
    api<RoomInfo>('GET', `/api/rooms/${code}`)
      .then((i) => {
        setInfo(i);
        if (i.me.member) setJoined(true);
      })
      .catch((e) => setError((e as Error).message));
  }, [code]);

  if (error) return <Message title="部屋が見つかりません" body={error} />;
  if (!info) return <div className="join-page empty">読み込み中…</div>;
  if (!joined) return <JoinGate info={info} onJoined={() => setJoined(true)} />;
  if (room.status === 'kicked') return <Message title="部屋から退出しました" body="GMによって退出させられたか、部屋がなくなりました。" />;
  if (room.status === 'notFound') return <Message title="部屋が見つかりません" body="部屋が削除された可能性があります。" />;
  if (room.status === 'notMember') return <JoinGate info={info} onJoined={() => location.reload()} />;
  if (!room.view) return <div className="join-page empty">{room.status === 'disconnected' ? 'サーバーに接続できません。再接続しています…' : '読み込み中…'}</div>;
  return <PlayScreen room={room} />;
}

/** 観戦専用。部屋の参加者として登録せず、操作用のAPIも呼ばない。 */
export function WatchPage({ code }: { code: string }) {
  const room = useRoom(code, true, { watch: location.hash.slice(1) });
  if (room.status === 'notMember' || room.status === 'notFound' || room.status === 'kicked')
    return <Message title="観戦できません" body="GMから届いた観戦用リンクを確認してください。" />;
  if (!room.view) return <div className="join-page empty">観戦画面を開いています…</div>;
  return <PlayScreen room={room} />;
}
