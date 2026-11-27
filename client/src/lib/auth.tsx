// Discordでログインしていなければ、ログイン画面を出す
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { api, loginUrl, type Me, type MeUser } from './api';
import { copyText } from './util';
import { toast } from '../ui/Toasts';

const AuthContext = createContext<Me | null>(null);

export function useMe(): Me & { user: MeUser } {
  const me = useContext(AuthContext);
  if (!me?.user) throw new Error('AuthGate の外で useMe が使われました');
  return me as Me & { user: MeUser };
}

function SetupGuide({ me }: { me: Me }) {
  const d = me.discord;
  const copy = async (t: string) => (await copyText(t)) && toast('コピーしました', 'success');
  return (
    <div className="notice notice-warn mt" style={{ textAlign: 'left' }}>
      <b>管理者の方へ：Discordアプリの設定がまだです</b>
      <ol className="steps mt" style={{ color: 'inherit' }}>
        <li>
          <a href="https://discord.com/developers/applications" target="_blank" rel="noreferrer">
            Discord Developer Portal
          </a>{' '}
          でアプリを作る
        </li>
        <li>
          「OAuth2」→「Redirects」に次のURLを追加：
          <br />
          <code>{d.redirectUrl}</code>{' '}
          <button className="btn btn-sm" onClick={() => copy(d.redirectUrl)}>
            コピー
          </button>
        </li>
        <li>アプリの値（Client ID・Client Secret・Public Key・Bot Token）を、READMEの手順で Cloudflare に登録する</li>
      </ol>
      {!d.appSecretReady && <div className="small">※ APP_SECRET も未設定です。</div>}
    </div>
  );
}

function LoginPage({ me }: { me: Me }) {
  const [name, setName] = useState('');
  return (
    <div className="join-page">
      <div className="card join-card center">
        <div className="logo-mark logo-mark-lg">謎</div>
        <h2 style={{ marginBottom: 4 }}>謎卓</h2>
        <p className="muted small">Discordで話しながら、ブラウザで遊ぶマダミス・ADV・脱出ゲームの卓</p>
        {me.discord.loginReady ? (
          <a className="btn btn-primary btn-lg btn-block mt" href={loginUrl()}>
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
    </div>
  );
}

export function AuthGate({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Me>('GET', '/api/auth/me')
      .then(setMe)
      .catch((e) => setError((e as Error).message));
  }, []);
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
  if (!me.user) return <LoginPage me={me} />;
  return <AuthContext.Provider value={me}>{children}</AuthContext.Provider>;
}
