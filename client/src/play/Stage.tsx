// ADV風のステージ（16:9）。背景・画面の要素・立ち絵・テキストウィンドウ・各フェーズの窓
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CharacterV, PlayView, ScriptLineV } from '../../../shared/protocol';
import type { Act } from '../lib/room';
import { copyText, cx, fmtTime } from '../lib/util';
import { Modal } from '../ui/Modal';
import { RichText } from '../ui/RichText';
import { toast } from '../ui/Toasts';
import { ScreenLayer } from './Elements';
import { EndCard } from './EndCard';
import { LobbySetup } from './GmPanel';

function stripMarkup(s: string) {
  return s
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\[(赤|青|緑|黄|金|灰|紫|大|小)\]([\s\S]*?)\[\/\1\]/g, '$2')
    .replace(/[｜|]([^｜|《》\n]+)《[^》\n]+》/g, '$1')
    .replace(/([㐀-鿿々〆ヶ]+)《[^》\n]+》/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '');
}

const TYPE_MS = 28;

function useTypewriter(text: string, key: string) {
  const plain = useMemo(() => stripMarkup(text), [text]);
  const [n, setN] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const instant = localStorage.getItem('nz:instantText') === '1';
  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };
  useEffect(() => {
    if (instant) {
      setN(Number.MAX_SAFE_INTEGER);
      return;
    }
    setN(0);
    let i = 0;
    timer.current = setInterval(() => {
      i += 1;
      setN(i);
      if (i >= plain.length) stop();
    }, TYPE_MS);
    return stop;
  }, [key, plain, instant]);
  const complete = () => {
    stop();
    setN(Number.MAX_SAFE_INTEGER);
  };
  return { done: n >= plain.length, partial: plain.slice(0, n), complete };
}

export function charOf(view: PlayView, id?: string): CharacterV | undefined {
  return id ? view.characters.find((c) => c.id === id) : undefined;
}
export function memberName(view: PlayView, id?: string) {
  return view.members.find((m) => m.id === id)?.name ?? '？';
}
/** 投票者キー（キャラID or メンバーID）を名前に */
export function voterName(view: PlayView, key: string) {
  return charOf(view, key)?.name ?? memberName(view, key);
}

// ---------------------------------------------------------------- テキストウィンドウ
function TextWindow({ view, act, line }: { view: PlayView; act: Act; line: ScriptLineV }) {
  const s = view.script!;
  const tw = useTypewriter(line.text, `${line.n}:${line.text}`);
  const [backlog, setBacklog] = useState(false);
  const style = view.room.textWindow ?? 'dark';

  const advance = () => {
    if (!tw.done) return tw.complete();
    if (s.canAdvance) void act({ t: 'advance', step: s.step }, { silent: true });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement)?.isContentEditable) return;
      if (document.querySelector('.modal-back')) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        advance();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const reader = s.reader;
  const readerMember = reader?.memberId ? memberName(view, reader.memberId) : undefined;
  return (
    <>
      <div className={cx('textwin', `textwin-${style}`)} onClick={advance}>
        {line.kind === 'say' && line.name && (
          <div className="textwin-name" style={line.color ? { background: line.color, color: '#111' } : undefined}>
            {line.name}
          </div>
        )}
        <div className="textwin-tools" onClick={(e) => e.stopPropagation()}>
          {s.canBack && (
            <button onClick={() => void act({ t: 'back' })} title="間違えて「次へ」を押した時に、1つ前に戻します">
              戻る
            </button>
          )}
          <button onClick={() => setBacklog(true)}>履歴</button>
        </div>
        <div className="textwin-body">
          {line.kind === 'heading' ? (
            <div className="textwin-heading">{tw.done ? <RichText inline text={line.text} /> : tw.partial}</div>
          ) : tw.done ? (
            <RichText inline text={line.text} />
          ) : (
            tw.partial
          )}
        </div>
        <div className="textwin-foot">
          {s.myTurn ? (
            <span className="turn-badge">あなたの番です（声に出して読んだら「次へ」）</span>
          ) : reader?.kind === 'char' && readerMember ? (
            <span className="reader-note">{readerMember}さん（{reader.name}）が読んでいます</span>
          ) : reader?.kind === 'narrator' && readerMember ? (
            <span className="reader-note">{readerMember}さんが読んでいます</span>
          ) : reader?.gm && !s.canAdvance ? (
            <span className="reader-note">GMが読んでいます</span>
          ) : null}
          <span className="spacer" />
          {s.canAdvance && tw.done && <span className="textwin-next">▼</span>}
        </div>
      </div>
      <Modal open={backlog} onClose={() => setBacklog(false)} title="これまでのセリフ">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {s.lines.map((l) => (
            <div key={l.n}>
              {l.kind === 'heading' ? (
                <div style={{ fontWeight: 900, textAlign: 'center', margin: '8px 0' }}>― {stripMarkup(l.text)} ―</div>
              ) : (
                <>
                  {l.name && (
                    <div className="small" style={{ fontWeight: 800, color: l.color ?? 'var(--muted)' }}>
                      {l.name}
                    </div>
                  )}
                  <RichText inline text={l.text} />
                </>
              )}
            </div>
          ))}
        </div>
      </Modal>
    </>
  );
}

// ---------------------------------------------------------------- 選択肢
function Choices({ view, act }: { view: PlayView; act: Act }) {
  const c = view.script!.choice!;
  const isVote = c.who.mode === 'vote';
  return (
    <div className="choices">
      {c.prompt && <div className="choice-prompt">{c.prompt}</div>}
      <div className="choice-who">
        {isVote
          ? `みんなで投票して決めます（${c.voted ?? 0}/${c.voterCount ?? 0}人）`
          : c.canChoose
            ? c.who.mode === 'anyone'
              ? '誰が選んでもOK（早い者勝ち）'
              : `${c.who.label}が選びます`
            : `${c.who.label}が選ぶのを待っています…`}
      </div>
      {c.options.map((o) => (
        <button
          key={o.index}
          className={cx('choice-btn', c.myVote === o.index && 'mine')}
          disabled={!c.canChoose}
          onClick={() => void act({ t: 'choose', index: o.index })}
        >
          {o.label}
          {isVote && o.votes ? <span className="choice-votes">{o.votes}票</span> : null}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- ロビー
function Lobby({ view, act, inviteUrl }: { view: PlayView; act: Act; inviteUrl: string }) {
  const r = view.room;
  const [setup, setSetup] = useState(false);
  // 接続しているプレイヤー（テストプレイの仮の参加者も数える）
  const players = view.members.filter((m) => m.role === 'player' && (m.virtual || m.online));
  const enough = players.length >= r.playersMin;
  const isGm = view.me.role === 'gm';
  const start = () => {
    if (enough) return void act({ t: 'gm.start' });
    if (isGm && confirm(`プレイヤーが足りません（いま${players.length}人・${r.playersMin}人から遊べます）。それでも始めますか？`)) void act({ t: 'gm.start', force: true });
  };
  return (
    <div className="lobby">
      <div className="lobby-title">{r.title}</div>
      {r.description && <div className="lobby-sub">{r.description.length > 160 ? `${r.description.slice(0, 160)}…` : r.description}</div>}
      <div className="lobby-members">
        {view.members
          .filter((m) => !m.virtual)
          .map((m) => (
            <span key={m.id} className="lobby-member">
              <span className={cx('dot', m.online && 'dot-on')} />
              {m.name}
              {m.role === 'gm' ? '（GM）' : m.role === 'spectator' ? '（観戦）' : m.charId ? `（${charOf(view, m.charId)?.name}）` : ''}
            </span>
          ))}
      </div>
      {view.me.control || (r.mode === 'gmless' && view.me.role === 'player') ? (
        <>
          {!enough && (
            <div className="lobby-sub">
              プレイヤーは {r.playersMin}〜{r.playersMax}人 のシナリオです（いま {players.length}人）
            </div>
          )}
          <div className="row" style={{ justifyContent: 'center' }}>
            <button className="btn" onClick={async () => (await copyText(inviteUrl)) && toast('招待URLをコピーしました。Discordに貼りましょう', 'success')}>
              招待URLをコピー
            </button>
            {r.mode === 'gmless' && view.me.control && (
              <button className="btn" onClick={() => setSetup(true)}>
                Discordと参加者の設定
              </button>
            )}
            <button className="btn btn-primary" disabled={!enough && !isGm} onClick={start} title={enough ? undefined : `あと${r.playersMin - players.length}人そろうと始められます`}>
              ▶ ゲームを始める
            </button>
          </div>
          {r.mode === 'gmless' && (
            <div className="lobby-sub">{enough ? '全員そろったら、誰かが「ゲームを始める」を押してください' : `あと${r.playersMin - players.length}人そろうと始められます`}</div>
          )}
        </>
      ) : (
        <div className="lobby-sub">GMがゲームを始めるのを待っています…</div>
      )}
      {setup && (
        <Modal open onClose={() => setSetup(false)} title="Discordと参加者の設定">
          <LobbySetup view={view} act={act} />
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- キャラ選択
function CharSelectWindow({ view, act }: { view: PlayView; act: Act }) {
  const chars = view.characters.filter((c) => c.playable);
  const players = view.members.filter((m) => m.role === 'player');
  const chosen = players.filter((m) => m.charId).length;
  return (
    <div className="stage-window stage-window-wide">
      <div className="sw-head">
        <div className="sw-title">キャラクター選択</div>
        <span className="small">
          {chosen}/{players.length}人が選択済み
        </span>
      </div>
      <div className="sw-body">
        {view.phase?.body && (
          <div style={{ marginBottom: '1.4cqh' }}>
            <RichText text={view.phase.body} />
          </div>
        )}
        <div className="char-cards">
          {chars.map((c) => {
            const mine = view.me.charId === c.id;
            const takenBy = c.memberId && !mine ? memberName(view, c.memberId) : undefined;
            return (
              <div key={c.id} className={cx('char-card', mine && 'mine')}>
                <div className="char-card-img">{c.portrait && <img src={c.portrait} alt="" />}</div>
                <div className="char-card-body">
                  <div className="char-card-name" style={{ color: c.color }}>
                    {c.name}
                  </div>
                  <div className="char-card-profile">
                    <RichText text={c.profile} />
                  </div>
                  {view.me.role === 'player' &&
                    (mine ? (
                      <button className="btn" onClick={() => void act({ t: 'chooseChar', charId: null })}>
                        選択をやめる
                      </button>
                    ) : takenBy ? (
                      <button className="btn" disabled>
                        {takenBy}さんが選択中
                      </button>
                    ) : (
                      <button className="btn btn-primary" onClick={() => void act({ t: 'chooseChar', charId: c.id })}>
                        このキャラにする
                      </button>
                    ))}
                  {view.me.role !== 'player' && <div className="small">{takenBy ? `担当：${takenBy}` : mine ? '' : '未選択'}</div>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- HO読み込み
function HandoutWindow({ view }: { view: PlayView }) {
  const list = view.handouts;
  const [sel, setSel] = useState<string | undefined>(undefined);
  const current = list.find((h) => h.charId === sel) ?? list.find((h) => h.charId === view.me.charId) ?? list[0];
  return (
    <div className="stage-window">
      <div className="sw-head">
        <div className="sw-title">{view.phase?.name}</div>
        {list.length > 1 && (
          <div className="ho-tabs">
            {list.map((h) => (
              <button key={h.charId} className={cx('ho-tab', current?.charId === h.charId && 'active')} onClick={() => setSel(h.charId)}>
                {charOf(view, h.charId)?.name}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="sw-body">
        {view.phase?.body && (
          <div style={{ marginBottom: '1.6cqh', opacity: 0.8 }}>
            <RichText text={view.phase.body} />
          </div>
        )}
        {current ? (
          <>
            <div className="ho-section-title">HANDOUT ― {charOf(view, current.charId)?.name}</div>
            <RichText text={current.handout || '（HOはありません）'} />
            {current.goals && (
              <>
                <div className="ho-section-title">目標</div>
                <RichText text={current.goals} />
              </>
            )}
          </>
        ) : (
          <div style={{ textAlign: 'center', opacity: 0.7 }}>{view.me.role === 'spectator' ? '観戦中です。' : 'キャラクターが決まっていません。'}</div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 投票
function VoteWindow({ view, act }: { view: PlayView; act: Act }) {
  const v = view.vote!;
  const total = v.results?.reduce((s, r) => s + r.count, 0) ?? 0;
  const max = Math.max(1, ...(v.results?.map((r) => r.count) ?? [1]));
  return (
    <div className="stage-window">
      <div className="sw-head">
        <div className="sw-title">{v.question}</div>
        <span className="small">{v.closed ? '締め切り' : `投票済み ${v.voted.length}/${v.voterCount}人`}</span>
      </div>
      <div className="sw-body">
        {!v.closed && (
          <div className="vote-options">
            {v.options.map((o) => {
              const ch = charOf(view, o.charId);
              return (
                <button key={o.id} className={cx('vote-opt', v.myVote === o.id && 'selected')} disabled={!v.canVote} onClick={() => void act({ t: 'vote', option: o.id })}>
                  {ch?.portrait && <img src={ch.portrait} alt="" />}
                  {o.label}
                </button>
              );
            })}
          </div>
        )}
        {!v.closed && (
          <div className="center small" style={{ marginTop: '1.6cqh', opacity: 0.8 }}>
            {v.canVote ? (v.myVote ? '投票しました（締め切りまでは変更できます）' : '一人一票。全員が投票すると結果が出ます') : '投票の様子を見守っています'}
          </div>
        )}
        {v.results && (
          <div className="vote-result" style={{ marginTop: v.closed ? 0 : '2cqh' }}>
            {!v.closed && <div className="small" style={{ opacity: 0.7 }}>（GMだけに見えている途中経過）</div>}
            {v.results.map((r) => {
              const o = v.options.find((x) => x.id === r.id);
              return (
                <div key={r.id} className={cx('vote-bar', v.result === r.id && 'winner')}>
                  <div className="ellipsis">{o?.label}</div>
                  <div className="vote-bar-track">
                    <div className="vote-bar-fill" style={{ width: `${(r.count / max) * 100}%` }} />
                  </div>
                  <div>{r.count}票</div>
                  {r.voters && r.voters.length > 0 && <div className="vote-voters">{r.voters.map((k) => voterName(view, k)).join('、')}</div>}
                </div>
              );
            })}
            {v.closed && (
              <div className="center" style={{ marginTop: '1.4cqh', fontWeight: 900, fontSize: '3.4cqh' }}>
                {v.needTieBreak
                  ? '同票です。GMが決めます'
                  : v.result
                    ? `結果：${v.options.find((o) => o.id === v.result)?.label}`
                    : total
                      ? '結果：決まりませんでした'
                      : '投票がありませんでした'}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 自由（議論・待機）
function FreeWindow({ view, now }: { view: PlayView; now: () => number }) {
  const t = view.timer;
  const [, tick] = useState(0);
  useEffect(() => {
    const i = setInterval(() => tick((x) => x + 1), 500);
    return () => clearInterval(i);
  }, []);
  const left = t.running && t.endsAt ? t.endsAt - now() : (t.remaining ?? 0);
  return (
    <div className="stage-window">
      <div className="sw-head">
        <div className="sw-title">{view.phase?.name}</div>
        {(t.running || t.remaining) && <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 900, fontSize: '4cqh' }}>{fmtTime(left)}</span>}
      </div>
      <div className="sw-body">
        <RichText text={view.phase?.body || '自由に話し合ってください。'} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 探索（場所の移動）
function ExploreHud({ view, act }: { view: PlayView; act: Act }) {
  const loc = view.location;
  const list = view.locations ?? [];
  const here = list.find((l) => l.here);
  const [descHidden, setDescHidden] = useState<string | null>(null);
  useEffect(() => {
    if (!loc?.description) return;
    const id = loc.id;
    const t = setTimeout(() => setDescHidden(id), 8000);
    return () => clearTimeout(t);
  }, [loc?.id, loc?.description]);
  return (
    <>
      {loc && (
        <div className="loc-label">
          {loc.name}
          {here?.voice && (
            <span className="loc-voice" title="Discordでは、この場所のボイスチャンネルに自動で移動します">
              VC
            </span>
          )}
          {/* ここにいる人（場所の名前の横に並べる） */}
          {here?.occupants && here.occupants.length > 0 && (
            <span className="loc-occupants" title="ここにいる人">
              {here.occupants.map((o) => (
                <span key={o.memberId} className="loc-occ" title={o.name}>
                  {o.avatar ? <img src={o.avatar} alt="" /> : o.name.slice(0, 1)}
                </span>
              ))}
            </span>
          )}
        </div>
      )}
      {loc?.description && descHidden !== loc.id && (
        <div className="stage-caption" onClick={() => setDescHidden(loc.id)} title="クリックで隠す">
          <RichText inline text={loc.description} />
        </div>
      )}
      {view.moveMenu && list.length > 0 && (
        <div className="move-menu">
          {list.map((l) => (
            <button key={l.id} className={cx('move-btn', l.here && 'here')} disabled={l.here} onClick={() => void act({ t: 'move', location: l.id })}>
              {l.name}
              {l.occupants?.length ? <span className="move-count">{l.occupants.length}</span> : null}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- 本体
export function Stage({
  view,
  act,
  now,
  inviteUrl,
  onOpenItem,
  overlay,
}: {
  view: PlayView;
  act: Act;
  now: () => number;
  inviteUrl: string;
  onOpenItem: (itemId: string) => void;
  /** 画面の一番上に重ねる物（共通の画面のボタン） */
  overlay?: ReactNode;
}) {
  const r = view.room;
  const ph = view.phase;
  const s = view.script;
  const [endHidden, setEndHidden] = useState(false);
  const [captionHidden, setCaptionHidden] = useState<string | null>(null);
  useEffect(() => {
    if (r.status !== 'ended') setEndHidden(false);
  }, [r.status]);
  // 盤面の説明は10秒で自動的に隠す（クリックでもすぐ隠せる）
  useEffect(() => {
    if ((ph?.kind !== 'board' && ph?.kind !== 'explore') || !ph.body) return;
    const id = ph.id;
    const t = setTimeout(() => setCaptionHidden(id), 10000);
    return () => clearTimeout(t);
  }, [ph?.id, ph?.kind, ph?.body]);

  const bg = r.status === 'lobby' ? r.titleBg : (s?.bg ?? view.screen?.bg ?? (ph ? undefined : r.titleBg));
  const lines = s ? s.lines.slice(s.pageStart) : [];
  const line = lines[lines.length - 1];
  const speakingChar = s?.reader?.charId ?? (line?.kind === 'say' ? line.charId : undefined);
  const showWindowDim = !!ph && (ph.kind === 'handout' || ph.kind === 'vote' || ph.kind === 'charSelect' || ph.kind === 'free');

  return (
    <div className={cx('stage', r.font === 'mincho' && 'font-mincho')}>
      <div className={cx('layer', !bg && 'stage-bg-fallback')}>{bg && <img className="stage-bg" src={bg} alt="" draggable={false} />}</div>

      {r.status === 'lobby' ? (
        <Lobby view={view} act={act} inviteUrl={inviteUrl} />
      ) : (
        <>
          {view.screen && view.screen.elements.length > 0 && (
            <ScreenLayer
              elements={view.screen.elements}
              onClick={(id) => void act({ t: 'click', element: id })}
              onAnswer={async (id, text) => {
                const res = await act({ t: 'answer', element: id, text });
                return res.ok && (res.data as { correct?: boolean })?.correct === true;
              }}
              onOpenItem={onOpenItem}
            />
          )}
          {s && s.sprites.length > 0 && (
            <div className="layer" style={{ zIndex: 4, pointerEvents: 'none' }}>
              {s.sprites.map((sp) => (
                <div key={sp.charId} className={cx('sprite', `sprite-${sp.pos}`, speakingChar && speakingChar !== sp.charId && 'sprite-dim', speakingChar === sp.charId && 'sprite-speaking')}>
                  {sp.image && <img src={sp.image} alt="" />}
                </div>
              ))}
            </div>
          )}
          {showWindowDim && <div className="layer stage-dim" style={{ zIndex: 6 }} />}
          {s && line && !s.choice && <TextWindow key={ph?.id} view={view} act={act} line={line} />}
          {s?.choice && <Choices view={view} act={act} />}
          {s && !line && !s.choice && s.done && (
            <div className="stage-caption">この場面は終わりました。{view.ready.enabled ? '「準備完了」を押してください' : 'GMが次へ進めるのを待っています'}</div>
          )}
          {ph?.kind === 'charSelect' && <CharSelectWindow view={view} act={act} />}
          {ph?.kind === 'handout' && <HandoutWindow view={view} />}
          {ph?.kind === 'vote' && view.vote && <VoteWindow view={view} act={act} />}
          {ph?.kind === 'free' && <FreeWindow view={view} now={now} />}
          {ph?.kind === 'explore' && <ExploreHud view={view} act={act} />}
          {(ph?.kind === 'board' || (ph?.kind === 'explore' && !view.location?.description)) && ph.body && captionHidden !== ph.id && (
            <div className="stage-caption" onClick={() => setCaptionHidden(ph.id)} title="クリックで隠す">
              <RichText inline text={ph.body} />
            </div>
          )}
          {r.status === 'ended' && !endHidden && (
            <div className="ending-screen">
              <div className="ending-label">THE END</div>
              <div className="ending-name">{r.endingName ? `エンディング「${r.endingName}」` : 'おつかれさまでした'}</div>
              <EndCard view={view} />
              <div className="row" style={{ justifyContent: 'center' }}>
                <button className="btn" onClick={() => setEndHidden(true)}>
                  閉じて感想戦へ
                </button>
                {view.me.control && r.discord?.channels && (
                  <button
                    className="btn"
                    onClick={() => confirm('Discordに作ったカテゴリーとチャンネルを消しますか？') && void act({ t: 'gm.discord', op: 'cleanup' })}
                  >
                    Discordのチャンネルを片付ける
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      )}
      {r.status === 'ended' && endHidden && (
        <button className="btn btn-sm" style={{ position: 'absolute', right: '2%', top: '11%', zIndex: 9 }} onClick={() => setEndHidden(false)}>
          エンドカード
        </button>
      )}
      {overlay}
    </div>
  );
}
