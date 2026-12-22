// 最初の設定：Discordのアプリを作って、2つの値を貼るだけ
import { APP_MARK, APP_NAME } from '../../../shared/brand';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { copyText } from '../lib/util';
import { toast } from '../ui/Toasts';

interface Status {
  configured: boolean;
  source: 'env' | 'setup' | null;
  appName: string | null;
  appId: string | null;
  canSetup: boolean;
  appSecretReady: boolean;
  loggedIn: boolean;
  inviteUrl: string | null;
  redirectUrl: string;
  interactionsUrl: string;
}

interface Result {
  appName: string;
  inviteUrl: string;
  redirectUrl: string;
  redirect: 'ok' | 'manual';
  interactions: 'ok' | 'skipped' | 'failed';
  interactionsUrl: string;
  interactionsError?: string;
  commands: 'ok' | 'failed';
}

const PORTAL = 'https://discord.com/developers/applications';

function CopyRow({ text }: { text: string }) {
  return (
    <div className="row row-nowrap mt-sm">
      <code className="ellipsis grow">{text}</code>
      <button className="btn btn-sm" onClick={async () => (await copyText(text)) && toast('コピーしました', 'success')}>
        コピー
      </button>
    </div>
  );
}

function Done({ r }: { r: Result }) {
  return (
    <>
      <div className="setup-step">
        <div className="setup-num">済</div>
        <div className="grow">
          <b>「{r.appName}」とつながりました</b>
          {r.redirect === 'manual' && (
            <div className="notice notice-warn mt-sm">
              あと1つだけ：Developer Portal の左の<b>「OAuth2」</b>→ Redirects の<b>「Add Redirect」</b>に、このURLを貼って<b>「Save Changes」</b>
              <CopyRow text={r.redirectUrl} />
            </div>
          )}
          {r.interactions === 'failed' && (
            <div className="notice mt-sm">
              Discordのボタン・コマンドの登録に失敗しました。Developer Portal の「General Information」→「Interactions Endpoint URL」にこのURLを貼って保存してください（ブラウザだけで遊ぶなら不要です）。
              <CopyRow text={r.interactionsUrl} />
            </div>
          )}
        </div>
      </div>
      <div className="setup-step">
        <div className="setup-num">3</div>
        <div className="grow">
          <b>Botをサーバーに入れる</b>
          <div className="small muted mt-sm">遊ぶDiscordサーバーを選んで「認証」を押します。</div>
          <a className="btn btn-primary btn-block mt-sm" href={r.inviteUrl} target="_blank" rel="noreferrer">
            Botをサーバーに入れる
          </a>
        </div>
      </div>
      <a className="btn btn-block mt" href="/api/auth/login?return=/">
        Discordでログインして始める
      </a>
    </>
  );
}

export function SetupPage() {
  const k = new URLSearchParams(location.search).get('k') ?? undefined;
  const [st, setSt] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    api<Status>('GET', `/api/setup${k ? `?k=${encodeURIComponent(k)}` : ''}`)
      .then(setSt)
      .catch((e) => setError((e as Error).message));
  }, [k]);

  const save = async () => {
    setBusy(true);
    try {
      setResult(await api<Result>('POST', '/api/setup', { k, token, clientSecret: secret }));
      // 鍵はもう使えないので、URLから消しておく
      history.replaceState(null, '', '/setup');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  let body;
  if (error) body = <p className="muted">{error}</p>;
  else if (!st) body = <p className="muted">読み込み中…</p>;
  else if (result) body = <Done r={result} />;
  else if (st.source === 'env')
    body = (
      <>
        <p className="small muted">Cloudflareの環境変数で設定されています。変更はCloudflareの設定画面から行ってください。</p>
        {st.inviteUrl && (
          <a className="btn btn-block" href={st.inviteUrl} target="_blank" rel="noreferrer">
            Botをサーバーに入れる
          </a>
        )}
      </>
    );
  else if (!st.appSecretReady) body = <p className="small muted">サーバーの秘密の値（APP_SECRET）が設定されていません。先にCloudflare Pages の設定で APP_SECRET を追加してください。</p>;
  else if (!st.canSetup)
    body = st.configured ? (
      <>
        <p className="small muted">設定は済んでいます{st.appName ? `（${st.appName}）` : ''}。設定を変えられるのは管理者だけです。</p>
        {st.inviteUrl && (
          <a className="btn btn-block" href={st.inviteUrl} target="_blank" rel="noreferrer">
            Botをサーバーに入れる
          </a>
        )}
        {!st.loggedIn && (
          <a className="btn btn-primary btn-block mt-sm" href="/api/auth/login?return=/setup">
            管理者としてログイン
          </a>
        )}
      </>
    ) : (
      <p className="small muted">
        このリンクは使えません（期限切れか、使用済みです）。パソコンで <code>npm run setup</code> を実行すると、新しいリンクが開きます。
      </p>
    );
  else
    body = (
      <>
        {st.configured && <div className="notice mb">いまは「{st.appName ?? 'Discordアプリ'}」とつながっています。値を貼り直すと、つなぎ直します。</div>}
        <div className="setup-step">
          <div className="setup-num">1</div>
          <div className="grow">
            <b>Discordでアプリを作る</b>
            <div className="small muted mt-sm">開いたページの右上「作成」→「空白のアプリを作成」→ 名前（例：{APP_NAME}）を入れて作成。</div>
            <a className="btn btn-block mt-sm" href={PORTAL} target="_blank" rel="noreferrer">
              Discord Developer Portal を開く
            </a>
          </div>
        </div>
        <div className="setup-step">
          <div className="setup-num">2</div>
          <div className="grow">
            <b>2つの値をコピーして貼る</b>
            <div className="small muted mt-sm">左の「Bot」→ トークンの「リセット」（Reset Token）→「コピー」</div>
            <input className="input mt-sm" type="password" autoComplete="off" placeholder="Botのトークン" value={token} onChange={(e) => setToken(e.target.value)} />
            <div className="small muted mt">左の「OAuth2」→ クライアントシークレットの「リセット」（Reset Secret）→「コピー」</div>
            <input className="input mt-sm" type="password" autoComplete="off" placeholder="Client Secret" value={secret} onChange={(e) => setSecret(e.target.value)} />
            <button className="btn btn-primary btn-block mt" disabled={busy || !token.trim() || !secret.trim()} onClick={() => void save()}>
              {busy ? 'つないでいます…' : 'つなぐ'}
            </button>
          </div>
        </div>
      </>
    );

  return (
    <div className="join-page">
      <div className="card join-card">
        <div className="row mb">
          <span className="logo-mark">{APP_MARK}</span>
          <h2 style={{ margin: 0 }}>Discordとつなぐ</h2>
        </div>
        {body}
      </div>
    </div>
  );
}
