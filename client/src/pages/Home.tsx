import { useEffect, useRef, useState } from 'react';
import type { ScenarioSummary, ScenarioTemplate } from '../../../shared/scenario';
import { type AppConfig, api, forgetRoom, recentRooms, rememberRoom, saveToken, setEditorKey } from '../lib/api';
import { Modal } from '../ui/Modal';
import { toast } from '../ui/Toasts';

const GM_MODE_LABEL = { gm: 'GM必須', gmless: 'GMレス', both: 'GMあり・なし両対応' } as const;

export function Logo() {
  return (
    <a className="logo" href="/">
      <span className="logo-mark">🔎</span>謎卓
    </a>
  );
}

export function Home() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [list, setList] = useState<ScenarioSummary[] | null>(null);
  const [creating, setCreating] = useState<ScenarioSummary | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [code, setCode] = useState('');
  const [recent, setRecent] = useState(recentRooms());
  const fileRef = useRef<HTMLInputElement>(null);

  const load = () => {
    api<AppConfig>('GET', '/api/config').then(setConfig).catch(() => {});
    api<ScenarioSummary[]>('GET', '/api/scenarios')
      .then(setList)
      .catch((e) => toast(e.message, 'error'));
  };
  useEffect(load, []);

  const canEdit = !!config?.editor.authed;

  const startTest = async (id: string) => {
    const w = window.open('about:blank', '_blank');
    try {
      const r = await api<{ code: string; token: string }>('POST', `/api/scenarios/${id}/test`, {});
      const url = `/r/${r.code}#t=${encodeURIComponent(r.token)}`;
      if (w) w.location.href = url;
      else location.href = url;
    } catch (e) {
      w?.close();
      toast((e as Error).message, 'error');
    }
  };

  const importJson = async (file: File) => {
    try {
      const json = JSON.parse(await file.text());
      const sc = await api<ScenarioSummary>('POST', '/api/scenarios/import', json);
      toast(`「${sc.title}」を読み込みました`, 'success');
      load();
    } catch (e) {
      toast(`読み込めませんでした：${(e as Error).message}`, 'error');
    }
  };

  const duplicate = async (id: string) => {
    try {
      await api('POST', `/api/scenarios/${id}/duplicate`);
      toast('複製しました', 'success');
      load();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  const remove = async (sc: ScenarioSummary) => {
    if (!confirm(`「${sc.title}」を削除します。元に戻せません。よろしいですか？`)) return;
    try {
      await api('DELETE', `/api/scenarios/${sc.id}`);
      toast('削除しました');
      load();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <div className="home">
      <div className="home-hero">
        <Logo />
        <div className="home-tagline">Discordで話しながら、ブラウザで遊ぶ。マダミス・ADV・脱出ゲームの卓ツール</div>
      </div>
      <div className="home-grid">
        <div>
          <div className="section-title">
            シナリオ
            <span className="spacer" />
            {canEdit && (
              <>
                <button className="btn btn-sm" onClick={() => fileRef.current?.click()}>
                  JSONを読み込む
                </button>
                <button className="btn btn-sm btn-primary" onClick={() => setNewOpen(true)}>
                  ＋ 新しいシナリオ
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="application/json,.json"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void importJson(f);
                    e.target.value = '';
                  }}
                />
              </>
            )}
          </div>
          {!list ? (
            <div className="empty">読み込み中…</div>
          ) : !list.length ? (
            <div className="card empty">シナリオがありません。{canEdit ? '「＋ 新しいシナリオ」から作れます。' : ''}</div>
          ) : (
            <div className="sc-grid">
              {list.map((sc) => (
                <div key={sc.id} className="sc-card">
                  <div className="sc-cover" style={sc.cover ? { backgroundImage: `url(${sc.cover})` } : undefined}>
                    <div className="sc-cover-title">{sc.title || '（無題）'}</div>
                  </div>
                  <div className="sc-body">
                    <div className="row">
                      <span className="badge">
                        👥 {sc.playersMin === sc.playersMax ? sc.playersMin : `${sc.playersMin}〜${sc.playersMax}`}人
                      </span>
                      {sc.durationMin ? <span className="badge">⏱ {sc.durationMin}分</span> : null}
                      <span className="badge badge-accent">{GM_MODE_LABEL[sc.gmMode]}</span>
                    </div>
                    <div className="sc-desc">{sc.description || 'ー'}</div>
                    <div className="sc-actions">
                      <button className="btn btn-primary btn-sm" onClick={() => setCreating(sc)}>
                        部屋を作る
                      </button>
                      {canEdit && (
                        <>
                          <a className="btn btn-sm" href={`/edit/${sc.id}`}>
                            編集
                          </a>
                          <button className="btn btn-sm" onClick={() => startTest(sc.id)} title="自分がGMになり、全キャラを切り替えながら試せます">
                            ▶ テスト
                          </button>
                          <span className="spacer" />
                          <button className="icon-btn" title="複製" onClick={() => duplicate(sc.id)}>
                            ⧉
                          </button>
                          <button className="icon-btn" title="削除" onClick={() => remove(sc)}>
                            🗑
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div>
          <div className="card side-card">
            <div className="section-title">部屋コードで参加</div>
            <form
              className="row row-nowrap"
              onSubmit={(e) => {
                e.preventDefault();
                const c = code.trim().toUpperCase();
                if (c) location.href = `/r/${c}`;
              }}
            >
              <input className="input code-input grow" placeholder="ABC123" maxLength={8} value={code} onChange={(e) => setCode(e.target.value)} />
              <button className="btn btn-primary" type="submit">
                参加
              </button>
            </form>
          </div>

          {recent.length > 0 && (
            <div className="card side-card">
              <div className="section-title">最近の部屋</div>
              {recent.map((r) => (
                <div key={r.code} className="row row-nowrap">
                  <a className="recent-item grow" href={`/r/${r.code}`}>
                    <span className="badge">{r.code}</span>
                    <span className="grow ellipsis">{r.title}</span>
                    <span className="faint small">{r.role}</span>
                  </a>
                  <button
                    className="icon-btn"
                    title="一覧から消す"
                    onClick={() => {
                      forgetRoom(r.code);
                      setRecent(recentRooms());
                    }}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="card side-card">
            <div className="section-title">Discord連携</div>
            {!config ? null : config.discord.ready ? (
              <>
                <div className="row mb">
                  <span className="dot dot-on" /> Botは動作中です
                </div>
                <div className="small muted mb">
                  Discordのチャンネルで <code>/game new</code> を使うと卓が作られ、参加ボタンを押した人に専用リンクが届きます。
                </div>
                {config.discord.inviteUrl && (
                  <a className="btn btn-sm btn-block" href={config.discord.inviteUrl} target="_blank" rel="noreferrer">
                    Botをサーバーに招待する
                  </a>
                )}
              </>
            ) : config.discord.enabled ? (
              <div className="small muted">Botに接続中…（しばらく待っても変わらない場合はトークンを確認してください）</div>
            ) : (
              <div className="small muted">
                Botは未設定です。<code>.env</code> に <code>DISCORD_TOKEN</code> を書くと、Discordから卓を作ったり、キャラ別のボイスチャンネルに自動で移動したりできます（README参照）。
              </div>
            )}
            {config && config.publicUrl.includes('localhost') && (
              <div className="notice notice-warn mt small">
                参加者に配るURLが <code>localhost</code> のままです。友達と遊ぶには <code>npm run share</code> で公開URLを作ってください。
              </div>
            )}
          </div>

          {config && !config.editor.authed && <EditorLogin config={config} onDone={load} />}

          <div className="card side-card">
            <div className="section-title">遊び方</div>
            <ol className="steps">
              <li>Discordのボイスチャンネルに集まる</li>
              <li>シナリオの「部屋を作る」（またはDiscordで /game new）</li>
              <li>部屋のURLをDiscordに貼って、みんなに開いてもらう</li>
              <li>話しながら、画面の指示に沿って進める</li>
            </ol>
          </div>
        </div>
      </div>

      {creating && <CreateRoomModal sc={creating} config={config} onClose={() => setCreating(null)} />}
      {newOpen && <NewScenarioModal onClose={() => setNewOpen(false)} />}
    </div>
  );
}

function EditorLogin({ config, onDone }: { config: AppConfig; onDone: () => void }) {
  const [pw, setPw] = useState('');
  if (!config.editor.passwordSet)
    return (
      <div className="card side-card small muted">
        このPC以外からはシナリオの編集・GMありの部屋作成はできません（<code>.env</code> の <code>EDITOR_PASSWORD</code> を設定すると、パスワードで使えるようになります）。
      </div>
    );
  return (
    <div className="card side-card">
      <div className="section-title">エディターにログイン</div>
      <form
        className="row row-nowrap"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const r = await api<{ key: string }>('POST', '/api/editor/login', { password: pw });
            setEditorKey(r.key);
            toast('ログインしました', 'success');
            onDone();
          } catch (err) {
            toast((err as Error).message, 'error');
          }
        }}
      >
        <input className="input grow" type="password" placeholder="パスワード" value={pw} onChange={(e) => setPw(e.target.value)} />
        <button className="btn" type="submit">
          ログイン
        </button>
      </form>
    </div>
  );
}

function CreateRoomModal({ sc, config, onClose }: { sc: ScenarioSummary; config: AppConfig | null; onClose: () => void }) {
  const canGm = !!config?.editor.authed;
  const defaultMode = sc.gmMode === 'gmless' || !canGm ? 'gmless' : 'gm';
  const [mode, setMode] = useState<'gm' | 'gmless'>(sc.gmMode === 'gm' ? 'gm' : defaultMode);
  const [name, setName] = useState(localStorage.getItem('nz:name') ?? '');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      localStorage.setItem('nz:name', name);
      const r = await api<{ code: string; token: string }>('POST', '/api/rooms', { scenarioId: sc.id, mode, name });
      saveToken(r.code, r.token);
      rememberRoom({ code: r.code, title: sc.title, role: mode === 'gm' ? 'GM' : '進行役', ts: Date.now() });
      location.href = `/r/${r.code}`;
    } catch (e) {
      toast((e as Error).message, 'error');
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={`「${sc.title}」の部屋を作る`}
      size="sm"
      footer={
        <>
          <button className="btn" onClick={onClose}>
            やめる
          </button>
          <button className="btn btn-primary" disabled={busy || (mode === 'gm' && !canGm)} onClick={submit}>
            作成して入室
          </button>
        </>
      }
    >
      <div className="field">
        <label>進行のしかた</label>
        <label className="check">
          <input type="radio" checked={mode === 'gm'} disabled={!canGm} onChange={() => setMode('gm')} />
          GMあり（あなたがGM。すべての秘密が見えます）
        </label>
        <label className="check">
          <input type="radio" checked={mode === 'gmless'} disabled={sc.gmMode === 'gm'} onChange={() => setMode('gmless')} />
          GMレス（あなたもプレイヤーとして参加。進行役になります）
        </label>
        {!canGm && <div className="field-help">GMありの部屋は、シナリオを編集できる人だけが作れます（GMは全ての秘密を見られるため）。</div>}
        {sc.gmMode === 'gm' && <div className="field-help">このシナリオはGMが必要です。</div>}
      </div>
      <div className="field">
        <label>あなたの名前</label>
        <input className="input" value={name} maxLength={32} placeholder={mode === 'gm' ? 'GM' : 'ホスト'} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="small muted">作成後、部屋のURLをDiscordに貼って参加者に開いてもらいましょう。</div>
    </Modal>
  );
}

function NewScenarioModal({ onClose }: { onClose: () => void }) {
  const [title, setTitle] = useState('');
  const [template, setTemplate] = useState<ScenarioTemplate>('murder');
  const submit = async () => {
    try {
      const sc = await api<ScenarioSummary>('POST', '/api/scenarios', { title: title || '新しいシナリオ', template });
      location.href = `/edit/${sc.id}`;
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="新しいシナリオ"
      size="sm"
      footer={
        <>
          <button className="btn" onClick={onClose}>
            やめる
          </button>
          <button className="btn btn-primary" onClick={submit}>
            作成してエディターを開く
          </button>
        </>
      }
    >
      <div className="field">
        <label>シナリオ名</label>
        <input className="input" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例：雨夜の洋館殺人事件" />
      </div>
      <div className="field">
        <label>ひな形</label>
        {(
          [
            ['murder', 'マーダーミステリー', 'キャラ選択→オープニング→HO→調査→議論→投票→分岐エンディング'],
            ['adv', 'ADV・協力型', 'キャラ選択→章（読み合わせ・選択肢）→エンディング'],
            ['blank', '空っぽ', 'フェーズ1つだけ'],
          ] as const
        ).map(([v, label, help]) => (
          <label key={v} className="check" style={{ alignItems: 'flex-start' }}>
            <input type="radio" checked={template === v} onChange={() => setTemplate(v)} style={{ marginTop: 3 }} />
            <span>
              <b>{label}</b>
              <br />
              <span className="small muted">{help}</span>
            </span>
          </label>
        ))}
      </div>
    </Modal>
  );
}
