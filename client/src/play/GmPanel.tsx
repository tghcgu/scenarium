// GMのパネル
import { type ReactNode, useEffect, useState } from 'react';
import type { PlayView, Role, VarV } from '../../../shared/protocol';
import { api } from '../lib/api';
import { useMe } from '../lib/auth';
import type { Act } from '../lib/room';
import { copyText, cx } from '../lib/util';
import { RichText } from '../ui/RichText';
import { toast } from '../ui/Toasts';
import { CallControl, CallPlace } from './CallUi';
import { charOf } from './Stage';
import { PauseControls } from './Settings';

/** ブラウザからDiscordのサーバーと連携する（スラッシュコマンド不要） */
function DiscordLinker({ act, voice }: { act: Act; voice: boolean }) {
  const me = useMe();
  const [guilds, setGuilds] = useState<{ id: string; name: string }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guild, setGuild] = useState('');
  const [busy, setBusy] = useState(false);
  const loadGuilds = () => {
    setError(null);
    setGuilds(null);
    api<{ id: string; name: string }[]>('GET', '/api/discord/guilds')
      .then((g) => {
        setGuilds(g);
        if (g[0]) setGuild(g[0].id);
      })
      .catch((e) => setError((e as Error).message));
  };
  useEffect(loadGuilds, []);
  if (error) return <div className="small muted">{error}</div>;
  if (!guilds) return <div className="small muted">サーバーを読み込み中…</div>;
  if (!guilds.length)
    return (
      <div className="small muted">
        Botが入っていて、あなたが「チャンネルの管理」権限を持つサーバーがありません。
        {me.discord.inviteUrl && (
          <>
            {' '}
            <a href={me.discord.inviteUrl} target="_blank" rel="noreferrer">
              Botをサーバーに入れる
            </a>
            と使えます。
          </>
        )}{' '}
        <button className="btn btn-sm" onClick={loadGuilds}>
          読み込み直す
        </button>
      </div>
    );
  return (
    <div>
      <div className="small muted mb">{voice
        ? '専用のカテゴリー・進行チャンネル・ボイス（全体・キャラ別・場所別）を作り、参加の案内を出します。場所やフェーズに合わせて、ボイスも自動で移動します。'
        : '専用のカテゴリーと進行チャンネルを作り、参加の案内を出します。'}</div>
      {guilds.length > 1 ? (
        <select className="select select-sm mb" value={guild} onChange={(e) => setGuild(e.target.value)}>
          {guilds.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      ) : (
        <div className="small mb">サーバー：{guilds[0].name}</div>
      )}
      <button
        className="btn btn-sm btn-primary btn-block"
        disabled={!guild || busy}
        onClick={async () => {
          setBusy(true);
          const r = await act({ t: 'gm.discordLink', guildId: guild, channels: true });
          setBusy(false);
          if (r.ok && typeof r.data === 'string') toast(r.data, 'success');
        }}
      >
        {busy ? '用意しています…' : 'Discordに卓を用意する'}
      </button>
    </div>
  );
}

interface FoundUser {
  id: string;
  name: string;
  username: string;
  avatar: string;
  registered: boolean;
}

/** 参加者を先に登録しておく（本人はURLを開いて、一覧から自分を選ぶだけで入れる） */
function RegisterPlayers({ code }: { code: string }) {
  const [q, setQ] = useState('');
  const [users, setUsers] = useState<FoundUser[]>([]);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    const query = q.trim();
    if (!query) {
      setUsers([]);
      setNote(null);
      return;
    }
    const t = setTimeout(() => {
      api<{ users: FoundUser[]; note?: string }>('GET', `/api/rooms/${code}/discord-search?q=${encodeURIComponent(query)}`)
        .then((r) => {
          setUsers(r.users);
          setNote(r.note ?? (r.users.length ? null : '見つかりません（ユーザー名の先頭を入れてください）'));
        })
        .catch((e) => setNote((e as Error).message));
    }, 300);
    return () => clearTimeout(t);
  }, [q, code]);
  const add = async (u: FoundUser) => {
    try {
      await api('POST', `/api/rooms/${code}/players`, { discordId: u.id });
      toast(`${u.name}さんを登録しました`, 'success');
      setUsers((list) => list.map((x) => (x.id === u.id ? { ...x, registered: true } : x)));
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  return (
    <div className="register mt">
      <input className="input input-sm" placeholder="参加者を登録：Discordの名前で探す" value={q} onChange={(e) => setQ(e.target.value)} />
      {users.map((u) => (
        <div key={u.id} className="member-row">
          <img className="avatar" src={u.avatar} alt="" />
          <span className="grow ellipsis">
            <b>{u.name}</b> <span className="faint small">{u.username}</span>
          </span>
          <button className="btn btn-sm" disabled={u.registered} onClick={() => void add(u)}>
            {u.registered ? '登録済み' : '登録'}
          </button>
        </div>
      ))}
      {note && <div className="small faint mt-sm">{note}</div>}
      <div className="field-help mt-sm">事前登録はDiscordでログインする人向けです。通常は招待URLを渡せば、参加者がキャラクターを選べます。</div>
    </div>
  );
}

function Block({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <div className="gm-block">
      <div className="gm-block-title">
        {title}
        <span className="spacer" />
        {right}
      </div>
      {children}
    </div>
  );
}

function VarEditor({ v, view, act }: { v: VarV; view: PlayView; act: Act }) {
  const set = (value: string | number | boolean, char?: string) => void act({ t: 'gm.var', var: v.id, value, char });
  const input = (value: unknown, char?: string) =>
    v.type === 'flag' ? (
      <input type="checkbox" checked={!!value} onChange={(e) => set(e.target.checked, char)} />
    ) : (
      <input
        className="input input-sm"
        style={{ width: v.type === 'number' ? 70 : 120 }}
        type={v.type === 'number' ? 'number' : 'text'}
        defaultValue={String(value ?? '')}
        key={String(value)}
        onBlur={(e) => {
          if (e.target.value !== String(value ?? '')) set(v.type === 'number' ? Number(e.target.value) : e.target.value, char);
        }}
      />
    );
  if (!v.perCharacter)
    return (
      <>
        <span>{v.name}</span>
        <span>{input(v.value)}</span>
      </>
    );
  return (
    <>
      <span>{v.name}</span>
      <span className="row">
        {Object.entries(v.values ?? {}).map(([cid, val]) => (
          <span key={cid} className="row small" style={{ gap: 4 }}>
            {charOf(view, cid)?.name.split(/\s/).pop()}
            {input(val, cid)}
          </span>
        ))}
      </span>
    </>
  );
}

/** GMレスのロビー：部屋を作った人が、ゲームの前に通話とDiscordの連携、参加者の登録をする */
export function LobbySetup({ view, act }: { view: PlayView; act: Act }) {
  const discord = view.room.discord;
  return (
    <>
      <div className="field-label mb">通話</div>
      <CallPlace view={view} act={act} />
      {discord?.botReady && <>
      <div className="field-label mb">Discordのサーバー</div>
      {discord.linked ? <div className="small muted">{discord.guildName} と連携しています</div> : <DiscordLinker act={act} voice={!view.call} />}
      <div className="field-label mt">参加者の登録（任意）</div>
      <RegisterPlayers code={view.room.code} />
      </>}
    </>
  );
}

function fmtSec(sec?: number) {
  const v = Math.max(0, Math.round(sec ?? 0));
  return v >= 60 ? `${Math.floor(v / 60)}分${v % 60 ? `${v % 60}秒` : ''}` : `${v}秒`;
}

export function GmPanel({ view, act, inviteUrl }: { view: PlayView; act: Act; inviteUrl: string }) {
  const gm = view.me.gm;
  const ph = view.phase;
  const [gotoId, setGotoId] = useState('');
  const [minutes, setMinutes] = useState(5);
  const [track, setTrack] = useState('');
  const [popupTo, setPopupTo] = useState('all');
  const [popupText, setPopupText] = useState('');
  const [itemTarget, setItemTarget] = useState<Record<string, string>>({});
  const [hoTarget, setHoTarget] = useState<Record<string, string>>({});
  const t = view.timer;
  const playable = view.characters.filter((c) => c.playable);
  const discord = view.room.discord;

  const runDiscord = async (op: 'voice-main' | 'voice-private' | 'mute' | 'unmute' | 'setup' | 'cleanup') => {
    if (op === 'cleanup' && !confirm('この卓のために作ったDiscordのカテゴリー・チャンネルを削除します。よろしいですか？')) return;
    const r = await act({ t: 'gm.discord', op });
    if (r.ok && typeof r.data === 'string') toast(r.data, 'success');
  };

  return (
    <div>
      <Block title={gm ? '進行（GM）' : '進行'}>
        {view.room.status === 'lobby' ? (
          <button className="btn btn-primary btn-block" onClick={() => void act({ t: 'gm.start' })}>
            ▶ ゲームを始める
          </button>
        ) : (
          <>
            <div className="row mb">
              <span className="phase-pill">
                {ph ? `${ph.index + 1}. ${ph.name}` : '―'}
              </span>
              {ph && !ph.complete && <span className="badge badge-yellow">進行中</span>}
              {ph?.complete && <span className="badge badge-green">完了</span>}
            </div>
            <PauseControls view={view} act={act} />
            {view.readingGroups && <div className="row mt mb">
              {view.readingGroups.map((g) => (
                <button key={g.id} className={cx('btn btn-sm', view.script?.groupId === g.id && 'btn-on')}
                  onClick={() => void act({ t: 'reading.focus', id: g.id })}>{g.done ? '✓ ' : ''}{g.name}</button>
              ))}
            </div>}
            {view.gm?.guide && (
              <div className="gm-guide mb">
                <RichText text={view.gm.guide} />
              </div>
            )}
            <div className="row">
              <button className="btn btn-primary" disabled={view.room.status !== 'playing'} onClick={() => void act({ t: 'gm.next' })}>
                {ph?.gate ? '確認を終える' : ph?.gmNextLabel || '次のフェーズへ'} ▶
              </button>
              <span className="small muted">
                準備完了 {view.ready.count}/{view.ready.total}
              </span>
            </div>
            {view.phases && (
              <div className="row mt">
                <select className="select select-sm grow" value={gotoId} onChange={(e) => setGotoId(e.target.value)}>
                  <option value="">フェーズを選んで移動…</option>
                  {view.phases.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.index + 1}. {p.name}
                    </option>
                  ))}
                </select>
                <button className="btn btn-sm" disabled={!gotoId} onClick={() => void act({ t: 'gm.goto', phase: gotoId })}>
                  移動
                </button>
              </div>
            )}
          </>
        )}
      </Block>

      {view.room.status === 'playing' && (
        <Block title="タイマー">
          <div className="row">
            {t.running ? (
              <button className="btn btn-sm" onClick={() => void act({ t: 'gm.timer', op: 'pause' })}>
                一時停止
              </button>
            ) : t.remaining ? (
              <button className="btn btn-sm" onClick={() => void act({ t: 'gm.timer', op: 'resume' })}>
                再開
              </button>
            ) : null}
            <button className="btn btn-sm" onClick={() => void act({ t: 'gm.timer', op: 'add', seconds: 60 })}>
              ＋1分
            </button>
            <button className="btn btn-sm" onClick={() => void act({ t: 'gm.timer', op: 'add', seconds: -60 })}>
              －1分
            </button>
          </div>
          <div className="row mt">
            <input className="input input-sm" type="number" min={1} max={180} style={{ width: 70 }} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />
            <span className="small">分で</span>
            <button className="btn btn-sm" onClick={() => void act({ t: 'gm.timer', op: 'start', seconds: minutes * 60 })}>
              新しく開始
            </button>
          </div>
        </Block>
      )}

      {!view.room.test && <Block title="通話"><CallControl view={view} act={act} /></Block>}

      {view.gm && view.gm.audio.length > 0 && <Block title="BGM・効果音">
        <select className="select select-sm mb" aria-label="音声素材" value={track} onChange={(e) => setTrack(e.target.value)}>
          <option value="">音声を選択…</option>
          {view.gm.audio.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <div className="row">
          {(['bgm', 'se'] as const).map((op) => (
            <div className="row" key={op}>
              <button className="btn btn-sm" disabled={!track} onClick={() => void act({ t: 'gm.audio', op, asset: track })}>{op === 'bgm' ? 'BGM再生' : 'SE再生'}</button>
              <button className="btn btn-sm" onClick={() => void act({ t: 'gm.audio', op, asset: null })}>{op === 'bgm' ? 'BGM停止' : 'SE停止'}</button>
            </div>
          ))}
        </div>
      </Block>}
      {view.room.status === 'playing' && gm && (view.gm?.triggers.length ?? 0) > 0 && (
        <Block title="時間・合図で動く処理（このフェーズ）">
          {view.gm!.triggers.map((tr) => (
            <div key={tr.id} className="row mb">
              <span className="grow small">
                {tr.name}
                <span className="faint">
                  　{tr.when === 'cue' ? '台本の合図' : tr.when === 'elapsed' ? `始まって${fmtSec(tr.seconds)}` : `残り${fmtSec(tr.seconds)}`}
                  {tr.fired ? '・動いた' : ''}
                </span>
              </span>
              <button className="btn btn-sm" onClick={() => void act({ t: 'gm.fire', trigger: tr.id })}>
                {tr.fired ? 'もう一度動かす' : '今すぐ動かす'}
              </button>
            </div>
          ))}
        </Block>
      )}

      {view.room.status === 'playing' && gm && (view.gm?.hos.length ?? 0) > 0 && (
        <Block title="HOを配る">
          {view.gm!.hos.map((h) => (
            <div key={h.id} className="row mb">
              <span className="grow small">
                {h.name}
                <span className="faint">　{h.to === 'all' ? '全員に配った' : h.to?.length ? `${h.to.map((c) => charOf(view, c)?.name ?? c).join('、')}に配った` : 'まだ'}</span>
              </span>
              <select className="select select-sm" style={{ width: 'auto' }} value={hoTarget[h.id] ?? 'owner'} onChange={(e) => setHoTarget({ ...hoTarget, [h.id]: e.target.value })}>
                <option value="owner">持ち主</option>
                <option value="all">全員</option>
                {playable.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <button className="btn btn-sm" onClick={() => void act({ t: 'gm.handout', handout: h.id, to: hoTarget[h.id] ?? 'owner' })}>
                配る
              </button>
            </div>
          ))}
        </Block>
      )}

      {view.vote && (
        <Block title="投票の操作">
          <div className="row">
            {!view.vote.closed ? (
              <button className="btn btn-sm" onClick={() => void act({ t: 'gm.vote', op: 'close' })}>
                締め切る
              </button>
            ) : (
              <button className="btn btn-sm" onClick={() => void act({ t: 'gm.vote', op: 'reopen' })}>
                投票をやり直す
              </button>
            )}
          </div>
          {(gm || view.vote.needTieBreak) && (
            <div className="mt">
              <div className="mini-label mb">結果を決める{view.vote.needTieBreak ? '（同票です）' : ''}</div>
              <div className="row">
                {view.vote.options.filter((o) => !view.vote?.tied || view.vote.tied.includes(o.id)).map((o) => (
                  <button key={o.id} className="btn btn-sm" onClick={() => void act({ t: 'gm.vote', op: 'decide', option: o.id })}>
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </Block>
      )}

      <Block
        title={`参加者（${view.members.filter((m) => !m.virtual).length}）`}
        right={
          playable.length > 0 && view.room.status !== 'ended' ? (
            <button className="btn btn-sm" onClick={() => void act({ t: 'gm.randomAssign' })}>
              ランダム配役
            </button>
          ) : undefined
        }
      >
        {view.members.map((m) => (
          <div key={m.id} className="member-row">
            <span className={cx('dot', m.online && 'dot-on')} title={m.online ? '接続中' : '未接続'} />
            {m.avatar ? <img className="avatar" src={m.avatar} alt="" /> : <span className="avatar">{m.name.slice(0, 1)}</span>}
            <span className="grow ellipsis" style={{ minWidth: 80 }}>
              <b>{m.name}</b>
              {m.host && <span className="badge" style={{ marginLeft: 4 }}>ホスト</span>}
              {m.discord && <span className="badge" style={{ marginLeft: 4 }}>Discord</span>}
              {m.virtual && <span className="badge" style={{ marginLeft: 4 }}>テスト用</span>}
              {m.ready && <span className="badge badge-green" style={{ marginLeft: 4 }}>準備完了</span>}
            </span>
            <select
              className="select select-sm"
              style={{ width: 112 }}
              value={m.role}
              disabled={m.id === view.me.memberId}
              onChange={(e) => void act({ t: 'gm.role', member: m.id, role: e.target.value as Role })}
            >
              {gm && (m.role === 'gm' || m.discord || m.virtual) && <option value="gm">GM</option>}
              <option value="player">プレイヤー</option>
              <option value="spectator">観戦</option>
            </select>
            {playable.length > 0 && m.role === 'player' && (
              <select className="select select-sm" style={{ width: 120 }} value={m.charId ?? ''} onChange={(e) => void act({ t: 'gm.assign', member: m.id, charId: e.target.value || null })}>
                <option value="">（キャラなし）</option>
                {playable.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
            {m.id !== view.me.memberId && !m.virtual && (
              <button className="icon-btn" title="退出させる" onClick={() => confirm(`${m.name}さんを退出させますか？`) && void act({ t: 'gm.kick', member: m.id })}>
                退出
              </button>
            )}
          </div>
        ))}
        {view.room.discord?.linked && view.room.discord.botReady && view.room.status !== 'ended' && !view.test && <RegisterPlayers code={view.room.code} />}
      </Block>

      {gm && view.gm && view.gm.items.length > 0 && (
        <Block title="情報・アイテム（配布・回収）">
          {view.gm.items.map((it) => (
            <div key={it.id} className="member-row">
              <span className="grow" style={{ minWidth: 100 }}>
                <b className="small">{it.name}</b>
                <br />
                <span className="small muted">{it.public ? '公開中' : it.holder ? `${(it.holders ?? [it.holder]).map((id) => charOf(view, id)?.name).join('、')}が所持` : '未配布'}</span>
              </span>
              <select className="select select-sm" style={{ width: 110 }} value={itemTarget[it.id] ?? ''} onChange={(e) => setItemTarget({ ...itemTarget, [it.id]: e.target.value })}>
                <option value="">渡す相手…</option>
                {playable.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <button className="btn btn-sm" disabled={!itemTarget[it.id]} onClick={() => void act({ t: 'gm.item', item: it.id, op: 'give', to: itemTarget[it.id] })}>
                渡す
              </button>
              {!it.public ? (
                <button className="btn btn-sm" onClick={() => void act({ t: 'gm.item', item: it.id, op: 'reveal' })}>
                  公開
                </button>
              ) : (
                <button className="btn btn-sm" onClick={() => void act({ t: 'gm.item', item: it.id, op: 'hide' })}>
                  非公開
                </button>
              )}
              {(it.holder || it.public) && (
                <button className="btn btn-sm btn-ghost" onClick={() => void act({ t: 'gm.item', item: it.id, op: 'take' })}>
                  回収
                </button>
              )}
            </div>
          ))}
        </Block>
      )}

      {gm && view.gm && view.gm.vars.length > 0 && (
        <Block title="変数・フラグ">
          <div className="kv">
            {view.gm.vars.map((v) => (
              <VarEditor key={v.id} v={v} view={view} act={act} />
            ))}
          </div>
        </Block>
      )}

      {gm && (
        <Block title="ポップアップを送る">
          <select className="select select-sm mb" value={popupTo} onChange={(e) => setPopupTo(e.target.value)}>
            <option value="all">全員</option>
            {view.members
              .filter((m) => !m.virtual && m.id !== view.me.memberId)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.charId ? `（${charOf(view, m.charId)?.name}）` : ''}
                </option>
              ))}
          </select>
          <textarea className="textarea" style={{ minHeight: 60 }} value={popupText} onChange={(e) => setPopupText(e.target.value)} placeholder="画面に表示する文（その場で追加の情報を渡すときなどに）" />
          <button
            className="btn btn-sm mt"
            disabled={!popupText.trim()}
            onClick={async () => {
              const r = await act({ t: 'gm.popup', to: popupTo === 'all' ? 'all' : [popupTo], text: popupText });
              if (r.ok) {
                setPopupText('');
                toast('送りました', 'success');
              }
            }}
          >
            送る
          </button>
        </Block>
      )}

      {!view.room.test && discord?.botReady && (
        <Block title="Discord">
          {!discord.linked ? (
            <DiscordLinker act={act} voice={!view.call} />
          ) : (
            <>
              <div className="small muted mb">{discord.guildName} と連携中</div>
              {discord.locVoice && (
                <div className="small faint mb">場所を移動するたびにDiscordで入室音が鳴ります。気になる人は、各自のDiscordの 設定 → 通知 → サウンド で消せます（Botでは消せません）。</div>
              )}
              {!view.call && <div className="row">
                <button className="btn btn-sm" onClick={() => runDiscord('voice-main')} disabled={!discord.voice}>
                  全員を全体ボイスへ
                </button>
                <button className="btn btn-sm" onClick={() => runDiscord('voice-private')} disabled={!discord.voice}>
                  キャラ別の個室へ
                </button>
                <button className="btn btn-sm" onClick={() => runDiscord('mute')}>
                  全員ミュート
                </button>
                <button className="btn btn-sm" onClick={() => runDiscord('unmute')}>
                  ミュート解除
                </button>
              </div>}
              <div className="row mt">
                {(!discord.channels || (!view.call && !discord.voice)) && (
                  <button className="btn btn-sm" onClick={() => runDiscord('setup')}>
                    {discord.channels ? 'ボイスチャンネルを作成' : 'カテゴリー・チャンネルを作成'}
                  </button>
                )}
                {discord.channels && (
                  <button className="btn btn-sm btn-danger" onClick={() => runDiscord('cleanup')}>
                    作ったチャンネルを削除
                  </button>
                )}
              </div>
            </>
          )}
        </Block>
      )}

      <Block title="部屋">
        {!view.room.test && <div className="row mb">
          <button className="btn btn-sm" onClick={async () => (await copyText(inviteUrl)) && toast('招待URLをコピーしました', 'success')}>
            招待URLをコピー
          </button>
          {gm && view.members.some(m => m.id === view.me.memberId && m.discord) && <button className="btn btn-sm" title="全員の秘密を含む、操作のできない観戦画面" onClick={async () => {
            try {
              const { key } = await api<{ key: string }>('GET', `/api/rooms/${view.room.code}/watch-key`);
              const url = `${location.origin}/watch/${view.room.code}#${key}`;
              if (await copyText(url)) toast('全員の秘密が見られる観戦用URLをコピーしました。渡す相手にご注意ください。', 'success');
              else prompt('観戦用URL（全員の秘密を含みます）', url);
            } catch (e) { toast((e as Error).message, 'error'); }
          }}>観戦URLをコピー</button>}
          <label className="check small">
            <input type="checkbox" checked={view.room.allowGuests} onChange={(e) => void act({ t: 'gm.settings', allowGuests: e.target.checked })} />
            URLから誰でも参加できる
          </label>
        </div>}
        <div className="row">
          {view.room.status === 'playing' && (
            <button className="btn btn-sm" onClick={() => confirm('ゲームを終了してエンドカードを表示しますか？') && void act({ t: 'gm.end' })}>
              ゲーム終了
            </button>
          )}
          {(gm || view.room.status === 'ended') && (
            <button className="btn btn-sm" onClick={() => void act({ t: 'gm.revealAll', value: !view.room.revealAll })}>
              {view.room.revealAll ? '全公開をやめる' : 'すべての情報を公開（感想戦）'}
            </button>
          )}
          <button className="btn btn-sm btn-danger" onClick={() => confirm('最初からやり直します（配役はそのまま）。よろしいですか？') && void act({ t: 'gm.restart' })}>
            最初から
          </button>
        </div>
      </Block>
    </div>
  );
}
