// /r/:code — 自分の席なら再開、初めてなら役を選んで参加
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/auth';
import { useRoom } from '../lib/room';
import { RoomEntry } from './RoomEntry';
import { PlayScreen } from './PlayScreen';

interface RoomInfo {
  me: { member: boolean; needsCharacter?: boolean };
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

export function RoomPage({ code }: { code: string }) {
  const me = useMe();
  const [info, setInfo] = useState<RoomInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);
  const room = useRoom(code, joined);

  useEffect(() => {
    api<RoomInfo>('GET', `/api/rooms/${code}`)
      .then((i) => {
        setInfo(i);
        if (i.me.member && !i.me.needsCharacter) setJoined(true);
      })
      .catch((e) => setError((e as Error).message));
  }, [code]);

  if (error) return <Message title="部屋が見つかりません" body={error} />;
  if (!info) return <div className="join-page empty">読み込み中…</div>;
  if (!joined) return <RoomEntry code={code} me={me} onReturn={info.me.member ? () => setJoined(true) : undefined} />;
  if (room.status === 'kicked') return <Message title="部屋から退出しました" body="GMによって退出させられたか、部屋がなくなりました。" />;
  if (room.status === 'notFound') return <Message title="部屋が見つかりません" body="部屋が削除された可能性があります。" />;
  if (room.status === 'notMember') return <RoomEntry code={code} me={me} />;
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
