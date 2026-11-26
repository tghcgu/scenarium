// /r/:code — 部屋に入る（専用リンクのトークン or ゲスト参加）
import { useEffect, useState } from 'react';
import { api, clearToken, rememberRoom, saveToken, tokenFor } from '../lib/api';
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
}

function takeTokenFromHash(code: string): string | null {
  const m = /[#&]t=([^&]+)/.exec(location.hash);
  if (m) {
    saveToken(code, decodeURIComponent(m[1]));
    history.replaceState(null, '', location.pathname);
  }
  return tokenFor(code);
}

function JoinGate({ code, invalid, onJoined }: { code: string; invalid: boolean; onJoined: (token: string) => void }) {
  const [info, setInfo] = useState<RoomInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(localStorage.getItem('nz:name') ?? '');
  const [spectator, setSpectator] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<RoomInfo>('GET', `/api/rooms/${code}`)
      .then(setInfo)
      .catch((e) => setError(e.message));
  }, [code]);
  const join = async () => {
    if (!name.trim()) return toast('名前を入れてください', 'error');
    setBusy(true);
    try {
      localStorage.setItem('nz:name', name.trim());
      const r = await api<{ token: string }>('POST', `/api/rooms/${code}/join`, { name: name.trim(), spectator });
      onJoined(r.token);
    } catch (e) {
      toast((e as Error).message, 'error');
      setBusy(false);
    }
  };
  return (
    <div className="join-page">
      <div className="card join-card">
        {error ? (
          <>
            <h2>部屋が見つかりません</h2>
            <p className="muted">{error}</p>
            <a className="btn" href="/">
              トップへ
            </a>
          </>
        ) : !info ? (
          <div className="empty">読み込み中…</div>
        ) : (
          <>
            <div className="join-cover" style={info.cover ? { backgroundImage: `url(${info.cover})` } : undefined} />
            <h2 style={{ marginBottom: 4 }}>{info.title}</h2>
            <div className="row mb">
              <span className="badge">部屋 {info.code}</span>
              <span className="badge">{info.mode === 'gm' ? 'GMあり' : 'GMレス'}</span>
              <span className="badge">
                👥 {info.playersMin}〜{info.playersMax}人
              </span>
              <span className="badge">{info.status === 'lobby' ? '募集中' : info.status === 'playing' ? 'プレイ中' : '終了'}</span>
            </div>
            {invalid && <div className="notice notice-warn mb">保存されていた参加情報が使えなくなりました（退出したか、リンクが再発行されました）。</div>}
            {info.test ? (
              <p className="muted">これはテストプレイ用の部屋です。</p>
            ) : !info.allowGuests ? (
              <p className="muted">
                この部屋は{info.discord ? 'Discordの卓の案内にある「参加する」ボタン' : '進行役から送られる専用リンク'}から入ってください。
              </p>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void join();
                }}
              >
                <div className="field">
                  <label>あなたの名前（Discordの名前など）</label>
                  <input className="input" autoFocus value={name} maxLength={32} onChange={(e) => setName(e.target.value)} />
                </div>
                <div className="field">
                  <label className="check">
                    <input type="checkbox" checked={spectator} onChange={(e) => setSpectator(e.target.checked)} />
                    観戦者として入る（プレイには参加しません）
                  </label>
                </div>
                <button className="btn btn-primary btn-block btn-lg" disabled={busy} type="submit">
                  入室する
                </button>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function RoomPage({ code }: { code: string }) {
  const [token, setToken] = useState<string | null>(() => takeTokenFromHash(code));
  const room = useRoom(code, token);
  const v = room.view;

  useEffect(() => {
    const onHash = () => setToken(takeTokenFromHash(code));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [code]);

  useEffect(() => {
    if (!v) return;
    const role = v.me.role === 'gm' ? 'GM' : v.me.role === 'spectator' ? '観戦' : v.me.host ? '進行役' : 'プレイヤー';
    rememberRoom({ code, title: v.room.title + (v.room.test ? '（テスト）' : ''), role, ts: Date.now() });
  }, [code, v?.room.title, v?.me.role, v?.me.host, v?.room.test]);

  useEffect(() => {
    if (room.status === 'auth' || room.status === 'kicked') clearToken(code);
  }, [room.status, code]);

  if (room.status === 'kicked')
    return (
      <div className="join-page">
        <div className="card join-card">
          <h2>部屋から退出しました</h2>
          <p className="muted">進行役によって退出させられました。</p>
          <a className="btn" href="/">
            トップへ
          </a>
        </div>
      </div>
    );
  if (!token || room.status === 'auth')
    return (
      <JoinGate
        code={code}
        invalid={room.status === 'auth'}
        onJoined={(t) => {
          saveToken(code, t);
          setToken(t);
        }}
      />
    );
  if (!v)
    return (
      <div className="join-page">
        <div className="empty">{room.status === 'disconnected' ? 'サーバーに接続できません。再接続しています…' : '接続中…'}</div>
      </div>
    );
  return <PlayScreen room={room} />;
}
