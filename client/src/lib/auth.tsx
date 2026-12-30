// プレイと公開作品の部屋作成にはログイン不要。作品管理は従来のアカウントで行う。
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { RoomEntry } from '../play/RoomEntry';
import { RoomCodeForm, Welcome } from '../pages/Welcome';
import { Modal } from '../ui/Modal';
import { BrowserRooms } from '../pages/RoomCreation';
import { api, loginUrl, type Me, type MeUser } from './api';

const AuthContext = createContext<Me | null>(null);

export function useMe(): Me & { user: MeUser } {
  const me = useContext(AuthContext);
  if (!me?.user) throw new Error('AuthGate の外で useMe が使われました');
  return me as Me & { user: MeUser };
}

function LoginPage({ me }: { me: Me }) {
  const [loginOpen, setLoginOpen] = useState(false);
  if (location.pathname !== '/') return <Welcome><AuthorLogin me={me} /></Welcome>;
  return (
    <Welcome>
      <RoomCodeForm />
      <BrowserRooms hasHistory={!!me.user?.guest} canLogin={me.discord.loginReady}>
        {(me.discord.loginReady || me.devLogin) && (
          <button aria-haspopup="dialog" onClick={() => setLoginOpen(true)}>作者ログイン</button>
        )}
      </BrowserRooms>
      <Modal open={loginOpen} onClose={() => setLoginOpen(false)} title="作者ログイン" size="sm">
        <AuthorLogin me={me} />
      </Modal>
    </Welcome>
  );
}

function AuthorLogin({ me }: { me: Me }) {
  const [name, setName] = useState('');
  return (
    <div className="pub-auth">
      {me.discord.loginReady ? (
        <>
          <a className="btn" href={loginUrl()}>Discordでログイン</a>
          <p className="small mt-sm">作者のアカウント名とアイコンを使います。遊ぶだけならログインは不要です。</p>
        </>
      ) : !me.devLogin && (
        <div className="notice notice-warn">
          作者用のログインは未設定です。管理者は設定用のリンクを開いてください。
        </div>
      )}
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
      {me.devLogin && !me.discord.loginReady && <a className="btn btn-sm mt-sm" href="/setup">設定画面を開く（このPCだけ）</a>}
    </div>
  );
}

/** 招待された人は、利用開始画面を経由せずに入室できる。 */
export function AuthGate({ children, room }: { children: ReactNode; room?: string }) {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Me>('GET', '/api/auth/me')
      .then(setMe)
      .catch((e) => setError((e as Error).message));
  }, []);
  if (error && !room && location.pathname === '/') return <Welcome><RoomCodeForm /><div className="notice mt">サーバーに接続できません。<button className="btn btn-sm" onClick={() => location.reload()}>再試行</button></div></Welcome>;
  if (error)
    return (
      <div className="join-page">
        <div className="card join-card">
          <h2>サーバーにつながりません</h2>
          <p className="muted">{error}</p>
          <button className="btn" onClick={() => location.reload()}>再試行</button>
        </div>
      </div>
    );
  if (!me) return <div className="join-page empty">読み込み中…</div>;
  if (!me.user && room) return <RoomEntry code={room} me={me} />;
  if (!me.user || (me.user.guest && !room)) return <LoginPage me={me} />;
  return <AuthContext.Provider value={me}>{children}</AuthContext.Provider>;
}
