import { useEffect, useState, type ReactNode } from 'react';
import type { RoomListItem } from '../../../shared/protocol';
import type { ScenarioListItem } from '../../../shared/scenario';
import { LANGUAGES, type Language } from '../../../shared/texts';
import { api, loginUrl } from '../lib/api';
import { Modal } from '../ui/Modal';

const GM_MODE_LABEL = { gm: 'GM必須', gmless: 'GMレス', both: 'GMあり・なし両対応' } as const;

export function ScenarioCard({ sc, children, browser }: { sc: ScenarioListItem; children: ReactNode; browser?: boolean }) {
  return (
    <div className="sc-card">
      <div className="sc-cover" style={sc.cover ? { backgroundImage: `url(${sc.cover})` } : undefined}>
        <div className="sc-cover-title">{sc.title || '（無題）'}</div>
      </div>
      <div className="sc-body">
        <div className="row">
          <span className="badge">{sc.playersMin === sc.playersMax ? sc.playersMin : `${sc.playersMin}〜${sc.playersMax}`}人</span>
          {sc.durationMin ? <span className="badge">{sc.durationMin}分</span> : null}
          <span className="badge badge-accent">{browser && !sc.keyRequired ? 'GMレス' : GM_MODE_LABEL[sc.gmMode]}</span>
          {!browser && sc.shared && <span className="badge">共同制作</span>}
          {sc.keyRequired && <span className="badge">作成キーあり</span>}
          {!browser && sc.mine && <span className={sc.visibility === 'public' ? 'badge badge-green' : 'badge'}>{sc.visibility === 'public' ? '公開中' : '非公開'}</span>}
          {!sc.mine && sc.ownerName && <span className="badge">作：{sc.ownerName}</span>}
        </div>
        <div className="sc-desc">{sc.description || 'ー'}</div>
        <div className="sc-actions">
          {children}
        </div>
      </div>
    </div>
  );
}

export function RecentRooms({ rooms }: { rooms: RoomListItem[] }) {
  return rooms.map((r) => (
    <a key={r.code} className="recent-item" href={`/r/${r.code}`}>
      <span className="badge">{r.code}</span>
      <span className="grow ellipsis">
        {r.title}
        {r.test ? '（テスト）' : ''}
      </span>
      <span className="faint small">{r.status === 'ended' ? '終了' : r.role === 'gm' ? 'GM' : r.role === 'spectator' ? '観戦' : 'PL'}</span>
    </a>
  ));
}

/** 公開作品から卓を作る。作品管理のAPIやDiscordには接続しない。 */
export function BrowserRooms({ hasHistory, canLogin, children }: { hasHistory: boolean; canLogin: boolean; children: ReactNode }) {
  const [requested, setRequested] = useState(() => new URLSearchParams(location.search).get('create'));
  const [panel, setPanel] = useState<'scenarios' | 'rooms' | null>(requested ? 'scenarios' : null);
  const [scenarios, setScenarios] = useState<ScenarioListItem[]>([]);
  const [rooms, setRooms] = useState<RoomListItem[]>([]);
  const [creating, setCreating] = useState<ScenarioListItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!panel) return;
    let live = true;
    setLoading(true);
    setError('');
    const task = panel === 'rooms'
      ? api<RoomListItem[]>('GET', '/api/play/rooms').then(list => { if (live) setRooms(list); })
      : api<ScenarioListItem[]>('GET', '/api/play/scenarios').then(list => {
        if (!live) return;
        setScenarios(list);
        if (requested) setCreating(list.find(sc => sc.id === requested) ?? null);
      });
    task.catch((e: Error) => { if (live) setError(e.message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [panel, requested, retry]);

  const close = () => {
    if (requested) {
      setRequested(null);
      history.replaceState(null, '', '/');
    }
    setCreating(null);
    setLoading(true);
    setPanel(null);
  };

  return (
    <>
      <button className="btn welcome-create" onClick={() => setPanel('scenarios')} aria-haspopup="dialog">
        <span aria-hidden="true">＋</span>部屋を作る
      </button>
      <nav className="welcome-links">
        {hasHistory && <button onClick={() => setPanel('rooms')} aria-haspopup="dialog">最近の部屋</button>}
        <a href="/guide">使い方</a>
        {children}
      </nav>
      {creating ? (
        <CreateRoomModal browser sc={creating} onClose={requested ? close : () => setCreating(null)} />
      ) : panel && (
        <Modal open onClose={close} title={panel === 'rooms' ? '最近の部屋' : '遊ぶシナリオを選ぶ'} size={panel === 'rooms' ? 'md' : 'lg'}>
          {loading ? <p role="status">読み込み中…</p>
            : error ? <div role="alert">{error} <button className="btn btn-sm" onClick={() => setRetry(n => n + 1)}>再試行</button></div>
            : panel === 'rooms' ? (rooms.length ? <RecentRooms rooms={rooms} /> : <p>このブラウザから戻れる部屋はありません。</p>)
            : requested ? (
              <>
                <p>この作品は公開されていないか、作者だけが部屋を作れる設定です。</p>
                {canLogin && <a className="btn" href={loginUrl()}>作者としてDiscordでログイン</a>}
              </>
            ) : scenarios.length ? (
              <div className="sc-grid">
                {scenarios.map(sc => (
                  <ScenarioCard key={sc.id} browser sc={sc}>
                    <button className="btn btn-primary btn-sm" onClick={() => setCreating(sc)}>この作品で遊ぶ</button>
                  </ScenarioCard>
                ))}
              </div>
            ) : <p>部屋を作れる公開作品はまだありません。</p>}
        </Modal>
      )}
    </>
  );
}

type CreateRoomProps = { sc: ScenarioListItem; onClose: () => void } & (
  { browser: true } | { browser?: false; botReady: boolean }
);

export function CreateRoomModal(props: CreateRoomProps) {
  const { sc, onClose, browser } = props;
  const canEdit = !browser && sc.canEdit;
  const needsKey = !!sc.keyRequired && !canEdit;
  const [key, setKey] = useState('');
  const canGm = (canEdit || needsKey) && sc.gmMode !== 'gmless';
  const [language, setLanguage] = useState('');
  const [mode, setMode] = useState<'gm' | 'gmless'>(sc.gmMode === 'gm' || (!browser && canGm) ? 'gm' : 'gmless');
  const [busy, setBusy] = useState(false);
  // Discordでログイン済みの主催者だけ、進行用のチャンネルを任意で作成できる。
  const canLinkDiscord = !props.browser && props.botReady;
  const [error, setError] = useState('');
  const [guilds, setGuilds] = useState<{ id: string; name: string }[] | null>(null);
  const [guild, setGuild] = useState('');
  const [prepare, setPrepare] = useState(false);
  useEffect(() => {
    if (!canLinkDiscord || !prepare || guilds !== null) return;
    api<{ id: string; name: string }[]>('GET', '/api/discord/guilds')
      .then((g) => {
        setGuilds(g);
        if (g[0]) setGuild(g[0].id);
      })
      .catch(() => setGuilds([]));
  }, [canLinkDiscord, prepare, guilds]);
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const options = { scenarioId: sc.id, mode, language: language || undefined, key: needsKey ? key.trim() : undefined };
      const r = await api<{ code: string; discordError?: string }>(
        'POST', browser ? '/api/play/rooms' : '/api/rooms',
        browser ? options : { ...options, call: 'site', guildId: prepare && guild ? guild : undefined },
      );
      if (r.discordError) alert(`部屋はできましたが、Discordの準備に失敗しました：${r.discordError}\n（部屋の中から、もう一度用意できます）`);
      location.href = `/r/${r.code}`;
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={() => { if (!busy) onClose(); }}
      title={`「${sc.title}」の部屋を作る`}
      size="sm"
      footer={
        <>
          <button className="btn" disabled={busy} onClick={onClose}>
            やめる
          </button>
          <button className="btn btn-primary" disabled={busy || (prepare && !guild) || (needsKey && !key.trim()) || (mode === 'gm' && !canGm) || (mode === 'gmless' && sc.gmMode === 'gm')} onClick={submit}>
            {busy ? (prepare && guild ? 'Discordに用意しています…' : '作成しています…') : '作成して入室'}
          </button>
        </>
      }
    >
      <div className="field">
        {needsKey && <label>部屋作成キー<input className="input mb" type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} placeholder="作者から受け取ったキー"/></label>}
        {!!sc.languages?.length && <label>作品の言語
          <select className="select" value={language} onChange={e => setLanguage(e.target.value)}>
            <option value="">原文</option>{sc.languages.map(lang => <option key={lang} value={lang}>{LANGUAGES[lang as Language]}</option>)}
          </select>
        </label>}
        {canGm && sc.gmMode === 'both' ? (
          <>
            <label className="check">
              <input type="radio" name="mode" checked={mode === 'gm'} onChange={() => setMode('gm')} />
              GMあり（あなたがGM。すべての秘密が見えます）
            </label>
            <label className="check">
              <input type="radio" name="mode" checked={mode === 'gmless'} onChange={() => setMode('gmless')} />
              GMレス（あなたもプレイヤーとして参加します）
            </label>
          </>
        ) : sc.gmMode === 'gm' ? (
          <div>{canGm ? 'あなたがGMを担当します。すべての秘密が見えます。' : 'このシナリオはGMが必要です。作者に部屋を作ってもらってください。'}</div>
        ) : (
          <div>GMレスで遊びます。あなたもプレイヤーとして参加します。</div>
        )}
        {canLinkDiscord && (
          <div className="mt">
            <label className="check">
              <input type="checkbox" checked={prepare} onChange={(e) => setPrepare(e.target.checked)} />
              Discordに進行チャンネルと参加の案内も用意する
            </label>
            {prepare && !guilds && <div className="small muted mt">Discordのサーバーを確認しています…</div>}
            {prepare && guilds?.length === 0 && <div className="field-help">利用できるサーバーがありません。チェックを外すとブラウザだけで遊べます。</div>}
            {prepare && guilds && guilds.length > 1 && (
              <select className="select select-sm mt-sm" value={guild} onChange={(e) => setGuild(e.target.value)}>
                {guilds.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            )}
            {prepare && guilds && guild && (
              <div className="field-help mt-sm">
                「{guilds.find((g) => g.id === guild)?.name}」に、専用のカテゴリーと進行チャンネルを作り、参加の案内を出します。
              </div>
            )}
          </div>
        )}
      </div>
      <div className="small muted">部屋の招待URLを参加者に送ってください。入室時にキャラを選べば、通話も資料の受け取りもブラウザでできます。</div>
      {browser && <p className="field-help">同じブラウザから、部屋が残っている間は再入室できます。Cookieを消したり、30日間の有効期限が切れたりすると戻れません。</p>}
      {error && <div className="notice notice-warn mt" role="alert">{error}</div>}
    </Modal>
  );
}
