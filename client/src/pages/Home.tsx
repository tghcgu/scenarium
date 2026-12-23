import { useEffect, useRef, useState } from 'react';
import type { RoomListItem } from '../../../shared/protocol';
import type { ScenarioListItem, ScenarioTemplate } from '../../../shared/scenario';
import { api, logout } from '../lib/api';
import { useMe } from '../lib/auth';
import { LANGUAGES, type Language } from '../../../shared/texts';
import { Modal } from '../ui/Modal';
import { toast } from '../ui/Toasts';
import { copyText } from '../lib/util';
import { GmRooms } from './GmRooms';

const GM_MODE_LABEL = { gm: 'GM必須', gmless: 'GMレス', both: 'GMあり・なし両対応' } as const;

import { Logo } from './Welcome';
export { Logo };

export function UserChip() {
  const me = useMe();
  return (
    <span className="row row-nowrap" style={{ gap: 8 }}>
      {me.user.avatar ? <img className="avatar" src={me.user.avatar} alt="" /> : <span className="avatar">{me.user.name.slice(0, 1)}</span>}
      <span className="small ellipsis" style={{ maxWidth: 160 }}>
        {me.user.name}
      </span>
      <button className="btn btn-sm btn-ghost" onClick={() => void logout()}>
        ログアウト
      </button>
    </span>
  );
}

export function Home() {
  const [list, setList] = useState<ScenarioListItem[] | null>(null);
  const [rooms, setRooms] = useState<RoomListItem[]>([]);
  const [creating, setCreating] = useState<ScenarioListItem | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [code, setCode] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const load = () => {
    api<ScenarioListItem[]>('GET', '/api/scenarios')
      .then(setList)
      .catch((e) => toast((e as Error).message, 'error'));
    api<RoomListItem[]>('GET', '/api/rooms')
      .then(setRooms)
      .catch(() => {});
  };
  useEffect(load, []);
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('create');
    if (!id || !list) return;
    const sc = list.find(s => s.id === id);
    if (sc) setCreating(sc);
    else toast('作品が見つかりません。公開状況を確認してください','error');
    history.replaceState(null, '', '/');
  }, [list]);

  const startTest = async (id: string) => {
    const w = window.open('about:blank', '_blank');
    try {
      const r = await api<{ code: string }>('POST', `/api/scenarios/${id}/test`, {});
      const url = `/r/${r.code}`;
      if (w) w.location.href = url;
      else location.href = url;
    } catch (e) {
      w?.close();
      toast((e as Error).message, 'error');
    }
  };

  const importJson = async (file: File) => {
    try {
      const { readScenario } = await import('../lib/archive');
      const json = await readScenario(file);
      const sc = await api<{ id: string; title: string }>('POST', '/api/scenarios/import', json);
      toast(`「${sc.title}」を読み込みました`, 'success');
      load();
    } catch (e) {
      toast(`読み込めませんでした：${(e as Error).message}`, 'error');
    }
  };

  const duplicate = async (sc: ScenarioListItem) => {
    try {
      const r = await api<{ id: string }>('POST', `/api/scenarios/${sc.id}/duplicate`);
      toast('複製しました。自分のシナリオとして編集できます', 'success');
      location.href = `/edit/${r.id}`;
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  const remove = async (sc: ScenarioListItem) => {
    if (!confirm(`「${sc.title}」を削除します。元に戻せません。よろしいですか？`)) return;
    try {
      await api('DELETE', `/api/scenarios/${sc.id}`);
      toast('削除しました');
      load();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  const mine = (list ?? []).filter((s) => s.mine || s.shared);
  const others = (list ?? []).filter((s) => !s.mine && !s.shared);

  const card = (sc: ScenarioListItem) => (
    <div key={sc.id} className="sc-card">
      <div className="sc-cover" style={sc.cover ? { backgroundImage: `url(${sc.cover})` } : undefined}>
        <div className="sc-cover-title">{sc.title || '（無題）'}</div>
      </div>
      <div className="sc-body">
        <div className="row">
          <span className="badge">{sc.playersMin === sc.playersMax ? sc.playersMin : `${sc.playersMin}〜${sc.playersMax}`}人</span>
          {sc.durationMin ? <span className="badge">{sc.durationMin}分</span> : null}
          <span className="badge badge-accent">{GM_MODE_LABEL[sc.gmMode]}</span>
          {sc.shared && <span className="badge">共同制作</span>}
          {sc.keyRequired && <span className="badge">作成キーあり</span>}
          {sc.mine && <span className={sc.visibility === 'public' ? 'badge badge-green' : 'badge'}>{sc.visibility === 'public' ? '公開中' : '非公開'}</span>}
          {!sc.mine && sc.ownerName && <span className="badge">作：{sc.ownerName}</span>}
        </div>
        <div className="sc-desc">{sc.description || 'ー'}</div>
        <div className="sc-actions">
          <button className="btn btn-primary btn-sm" onClick={() => setCreating(sc)}>
            部屋を作る
          </button>
          {sc.visibility === 'public' && <a className="btn btn-sm" href={`/solo/${sc.id}`}>1人用</a>}
          {sc.visibility === 'public' && sc.mine && (
            <button className="btn btn-sm" title="秘密を含む全データを読めるリンクです" onClick={async () => {
              try {
                const { key } = await api<{ key: string }>('GET', `/api/scenarios/${sc.id}/solo-key`);
                const link = `${location.origin}/solo/${sc.id}#${key}`;
                if (await copyText(link)) toast('1人用リンクをコピーしました。全員の秘密が見られるので、渡す相手にご注意ください。', 'success');
                else prompt('1人用リンク（全員の秘密を含みます）', link);
              } catch (e) { toast((e as Error).message, 'error'); }
            }}>1人用リンク</button>
          )}
          {sc.canEdit && (
            <>
              <a className="btn btn-sm" href={`/edit/${sc.id}`}>
                編集
              </a>
              <button className="btn btn-sm" onClick={() => startTest(sc.id)} title="自分がGMになり、全キャラを切り替えながら試せます">
                ▶ テスト
              </button>
            </>
          )}
          <span className="spacer" />
          {(!sc.keyRequired || sc.canEdit) && <button className="icon-btn" title="複製して自分のシナリオにする" onClick={() => duplicate(sc)}>
            複製
          </button>}
          {sc.mine && (
            <button className="icon-btn" title="削除" onClick={() => remove(sc)}>
              削除
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="home">
      <div className="home-hero">
        <Logo />
        <a href="/guide">使い方</a>
        <a href="/about">紹介</a>
        <div className="home-tagline grow">ブラウザのみで遊ぶマダミス・ADV・脱出ゲームのシナリオ作成＆オンライン卓ツール</div>
        <UserChip />
      </div>
      <div className="home-grid">
        <div>
          <div className="section-title">
            自分のシナリオ
            <span className="spacer" />
            <button className="btn btn-sm" onClick={() => fileRef.current?.click()}>
              JSON・ZIPを読み込む
            </button>
            <button className="btn btn-sm btn-primary" onClick={() => setNewOpen(true)}>
              ＋ 新しいシナリオ
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json,.zip"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importJson(f);
                e.target.value = '';
              }}
            />
          </div>
          {!list ? (
            <div className="empty">読み込み中…</div>
          ) : !mine.length ? (
            <div className="card empty mb">まだありません。「＋ 新しいシナリオ」で作るか、下のシナリオを「複製」して改造できます。</div>
          ) : (
            <div className="sc-grid mb">{mine.map(card)}</div>
          )}
          <div className="section-title mt">みんなのシナリオ（公開）</div>
          {list && !others.length ? <div className="card empty">公開されているシナリオはまだありません。</div> : <div className="sc-grid">{others.map(card)}</div>}
        </div>

        <div>
          <div className="card side-card">
            <div className="section-title">
              部屋コードで参加
              <span className="spacer" />
              <GmRooms />
            </div>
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

          {rooms.length > 0 && (
            <div className="card side-card">
              <div className="section-title">最近の部屋</div>
              {rooms.map((r) => (
                <a key={r.code} className="recent-item" href={`/r/${r.code}`}>
                  <span className="badge">{r.code}</span>
                  <span className="grow ellipsis">
                    {r.title}
                    {r.test ? '（テスト）' : ''}
                  </span>
                  <span className="faint small">{r.status === 'ended' ? '終了' : r.role === 'gm' ? 'GM' : r.role === 'spectator' ? '観戦' : 'PL'}</span>
                </a>
              ))}
            </div>
          )}

          <DiscordCard />

          <div className="card side-card">
            <div className="section-title">遊び方</div>
            <ol className="steps">
              <li>シナリオの「部屋を作る」（通話は、このサイトかDiscordを選べます）</li>
              <li>仲間に参加URLを送る。通常の部屋はゲストでも参加できます</li>
              <li>部屋に入ったら「通話に入る」を押す</li>
              <li>あとは画面のクリックだけで進みます</li>
            </ol>
          </div>
        </div>
      </div>

      {creating && <CreateRoomModal sc={creating} onClose={() => setCreating(null)} />}
      {newOpen && <NewScenarioModal onClose={() => setNewOpen(false)} />}
    </div>
  );
}

function DiscordCard() {
  const me = useMe();
  const d = me.discord;
  return (
    <div className="card side-card">
      <div className="section-title">Discord連携</div>
      {d.botReady ? (
        <>
          <div className="row mb">
            <span className="dot dot-on" /> {d.appName ? `「${d.appName}」とつながっています` : 'Botは使えます'}
          </div>
          <div className="small muted mb">部屋に入ってGMパネルの「Discord」から、サーバーと連携できます。Discordで <code>/game new</code> を使うこともできます。</div>
          {d.inviteUrl && (
            <a className="btn btn-sm btn-block" href={d.inviteUrl} target="_blank" rel="noreferrer">
              Botをサーバーに招待する
            </a>
          )}
        </>
      ) : (
        <div className="small muted">Botはまだ設定されていません（ログインだけ使えます）。</div>
      )}
      {me.admin && (
        <a className="btn btn-sm btn-block btn-ghost mt-sm" href="/setup">
          Discordの設定（管理者）
        </a>
      )}
    </div>
  );
}

function CreateRoomModal({ sc, onClose }: { sc: ScenarioListItem; onClose: () => void }) {
  const me = useMe();
  const needsKey = !!sc.keyRequired && !sc.canEdit;
  const [key,setKey] = useState('');
  const canGm = (sc.canEdit || needsKey) && sc.gmMode !== 'gmless';
  const [language, setLanguage] = useState('');
  const [mode, setMode] = useState<'gm' | 'gmless'>(sc.gmMode === 'gm' || (canGm && sc.gmMode !== 'gmless') ? 'gm' : 'gmless');
  const [busy, setBusy] = useState(false);
  const [talk, setTalk] = useState<'site' | 'discord'>('site');
  // 卓の準備：Discordに進行チャンネルやボイスを用意する（Botが入っていて、管理できるサーバーがある時）
  const [guilds, setGuilds] = useState<{ id: string; name: string }[] | null>(me.discord.botReady ? null : []);
  const [guild, setGuild] = useState('');
  const [prepare, setPrepare] = useState(false);
  useEffect(() => {
    if (!me.discord.botReady) return;
    api<{ id: string; name: string }[]>('GET', '/api/discord/guilds')
      .then((g) => {
        setGuilds(g);
        if (g[0]) setGuild(g[0].id);
      })
      .catch(() => setGuilds([]));
  }, [me.discord.botReady]);
  const submit = async () => {
    setBusy(true);
    try {
      const r = await api<{ code: string; discordError?: string }>('POST', '/api/rooms', { scenarioId: sc.id, mode, language, key:key.trim(), call: talk, guildId: prepare && guild ? guild : undefined });
      if (r.discordError) alert(`部屋はできましたが、Discordの準備に失敗しました：${r.discordError}\n（部屋の中から、もう一度用意できます）`);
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
          <button className="btn btn-primary" disabled={busy || (needsKey && !key.trim()) || (mode === 'gm' && !canGm) || (mode === 'gmless' && sc.gmMode === 'gm')} onClick={submit}>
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
        <label className="check">
          <input type="radio" checked={mode === 'gm'} disabled={!canGm} onChange={() => setMode('gm')} />
          GMあり（あなたがGM。すべての秘密が見えます）
        </label>
        <label className="check">
          <input type="radio" checked={mode === 'gmless'} disabled={sc.gmMode === 'gm'} onChange={() => setMode('gmless')} />
          GMレス（GMなし。あなたもプレイヤーとして参加します）
        </label>
        {!canGm && <div className="field-help">{sc.gmMode === 'gmless' ? 'この作品はGMレス専用です。' : 'GMはすべての秘密を見られるため、この作品では制作者だけがGMを担当できます。'}</div>}
        {sc.gmMode === 'gm' && !canGm && <div className="field-help">このシナリオはGMが必要なため、作者に部屋を作ってもらってください。</div>}
        <div className="field-label mt mb">通話</div>
        <label className="check">
          <input type="radio" checked={talk === 'site'} onChange={() => { setTalk('site'); setPrepare(false); }} />
          このサイトで話す（部屋の画面だけで話せます。場所を移動すると、話せる相手も切り替わります）
        </label>
        <label className="check">
          <input type="radio" checked={talk === 'discord'} onChange={() => { setTalk('discord'); setPrepare(true); }} />
          Discordで話す
        </label>
        {guilds === null ? (
          <div className="small muted mt">Discordのサーバーを確認しています…</div>
        ) : guilds.length > 0 ? (
          <div className="mt">
            <label className="check">
              <input type="checkbox" checked={prepare} onChange={(e) => setPrepare(e.target.checked)} />
              {talk === 'site' ? 'Discordに進行チャンネルと参加の案内も用意する' : 'Discordにボイスチャンネルなどを用意する'}
            </label>
            {prepare && guilds.length > 1 && (
              <select className="select select-sm mt-sm" value={guild} onChange={(e) => setGuild(e.target.value)}>
                {guilds.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            )}
            {prepare && (
              <div className="field-help mt-sm">
                「{guilds.find((g) => g.id === guild)?.name}」に、専用のカテゴリー・進行チャンネル{talk === 'discord' && '・ボイス（全体・キャラ別・場所別）'}を作り、参加の案内を出します。
              </div>
            )}
          </div>
        ) : me.discord.botReady && talk === 'discord' ? (
          <div className="field-help mt">Botが入っていて、あなたが管理しているDiscordサーバーがないため、ボイスチャンネルは用意しません。</div>
        ) : null}
      </div>
      <div className="small muted">みんなは部屋のURLを開いて、自分の名前を選ぶか、DiscordのIDを入れるだけで参加できます（Discordを用意した時は、進行チャンネルに参加の案内も出ます）。</div>
    </Modal>
  );
}

function NewScenarioModal({ onClose }: { onClose: () => void }) {
  const [title, setTitle] = useState('');
  const [template, setTemplate] = useState<ScenarioTemplate>('murder');
  const submit = async () => {
    try {
      const sc = await api<{ id: string }>('POST', '/api/scenarios', { title: title || '新しいシナリオ', template });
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
