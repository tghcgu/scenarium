// Discordでログインしていなければ、ログイン画面を出す
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { RoomEntry } from '../play/RoomEntry';
import { Welcome } from '../pages/Welcome';
import { api, loginUrl, type Me, type MeUser } from './api';

const AuthContext = createContext<Me | null>(null);

export function useMe(): Me & { user: MeUser } {
  const me = useContext(AuthContext);
  if (!me?.user) throw new Error('AuthGate の外で useMe が使われました');
  return me as Me & { user: MeUser };
}

function SetupGuide({ me }: { me: Me }) {
  return (
    <div className="notice notice-warn mt" style={{ textAlign: 'left' }}>
      <b>まだDiscordとつながっていません</b>
      <div className="mt-sm">
        管理者の方は、設定用のリンクを開いてください（パソコンで <code>npm run setup</code> を実行すると開きます）。
      </div>
      {me.devLogin && (
        <a className="btn btn-sm mt-sm" href="/setup">
          設定画面を開く（このPCだけ）
        </a>
      )}
    </div>
  );
}

function LoginPage({ me, note }: { me: Me; note?: string }) {
  const [name, setName] = useState('');
  return (
    <Welcome>
      <div className="pub-auth">
        {note && <div className="notice mt">{note}</div>}
        {me.discord.loginReady ? (
          <a className="btn btn-block" href={loginUrl()}>
            Discordでログイン
          </a>
        ) : (
          <SetupGuide me={me} />
        )}
        <p className="faint small mt">Discordのアカウント名とアイコンだけを使います。メッセージやサーバーの中身は読みません。</p>
        {me.devLogin && (
          <form
            className="row row-nowrap mt"
            onSubmit={(e) => {
              e.preventDefault();
              location.href = `/api/auth/dev-login?name=${encodeURIComponent(name || 'テスト')}&return=${encodeURIComponent(location.pathname + location.search)}`;
            }}
          >
            <input className="input grow" placeholder="開発用の仮ログイン名" value={name} onChange={(e) => setName(e.target.value)} />
            <button className="btn" type="submit">
              仮ログイン
            </button>
          </form>
        )}
      </div>
    </Welcome>
  );
}

/** room：部屋のURLを開いた時。ログインしていなくても、一覧から選ぶ／IDを入れるだけで入れる */
export function AuthGate({ children, room }: { children: ReactNode; room?: string }) {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Me>('GET', '/api/auth/me')
      .then(setMe)
      .catch((e) => setError((e as Error).message));
  }, []);
  if (error && !room && location.pathname === '/') return <Welcome><div className="notice">ログインサーバーに接続できません。<button className="btn btn-sm" onClick={() => location.reload()}>再試行</button></div></Welcome>;
  if (error)
    return (
      <div className="join-page">
        <div className="card join-card">
          <h2>サーバーにつながりません</h2>
          <p className="muted">{error}</p>
        </div>
      </div>
    );
  if (!me) return <div className="join-page empty">読み込み中…</div>;
  if (!me.user) return room ? <RoomEntry code={room} me={me} /> : <LoginPage me={me} />;
  if (me.user.guest && !room) return <LoginPage me={me} note="シナリオを作ったり部屋を作ったりするには、Discordでログインしてください。" />;
  return <AuthContext.Provider value={me}>{children}</AuthContext.Provider>;
}
