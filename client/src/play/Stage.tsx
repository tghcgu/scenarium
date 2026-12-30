// ADV風のステージ（16:9）。背景・画面の要素・立ち絵・テキストウィンドウ・各フェーズの窓
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { CharacterV, ElementV, PlayView, ScriptLineV } from '../../../shared/protocol';
import { audio } from '../lib/audio';
import type { Act, CutinFx } from '../lib/room';
import { copyText, cx } from '../lib/util';
import { Modal } from '../ui/Modal';
import { RichText } from '../ui/RichText';
import { toast } from '../ui/Toasts';
import { ScreenLayer } from './Elements';
import { BoardLayer } from './BoardLayer';
import { EndCard } from './EndCard';
import { PhaseGameWindow } from './PhaseGame';
import { ProgramButtons } from './ProgramButtons';
import { CutinVisual } from './CutinVisual';
import { Missions } from './Missions';
import { DocumentReader } from './DocumentReader';
import { PhaseOverlay, VideoScene } from './PhaseOverlay';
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

function useTypewriter(text: string, key: string, speed?: number) {
  const plain = useMemo(() => stripMarkup(text), [text]);
  const [n, setN] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const ms = speed ?? TYPE_MS;
  const instant = ms <= 0 || localStorage.getItem('nz:instantText') === '1';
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
    }, ms);
    return stop;
  }, [key, plain, instant, ms]);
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

/** 鳴り終わるまで「次へ」を押せない音（<SE:…|待つ> <ボイス:…>）が鳴っている */
function useAudioBlocked() {
  const [b, setB] = useState(audio.blocked);
  useEffect(() => audio.subscribe(() => setB(audio.blocked)), []);
  return b;
}

/** 今は「次へ」を押せない（<ウェイト:秒> の間・待つ音が鳴っている間）。GMは止められない */
export function useHold(view: PlayView, now: () => number) {
  const s = view.script;
  const audioBlocked = useAudioBlocked();
  const [, force] = useState(0);
  const left = s?.waitUntil ? s.waitUntil - now() : 0;
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => force((x) => x + 1), left + 60);
    return () => clearTimeout(t);
  }, [s?.waitUntil, left > 0]);
  return audioBlocked || left > 0;
}

/** スペース・Enterで進める */
function useAdvanceKey(fn: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement)?.isContentEditable) return;
      if (document.querySelector('.modal-back')) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        fn();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
}

function ReaderNote({ view }: { view: PlayView }) {
  const s = view.script!;
  const reader = s.reader;
  const readerMember = reader?.memberId ? memberName(view, reader.memberId) : undefined;
  if (s.myTurn) return <span className="turn-badge">あなたの番です（声に出して読んだら「次へ」）</span>;
  if (reader?.kind === 'char' && readerMember) return <span className="reader-note">{readerMember}さん（{reader.name}）が読んでいます</span>;
  if (reader?.kind === 'narrator' && readerMember) return <span className="reader-note">{readerMember}さんが読んでいます</span>;
  if (reader?.gm && !s.canAdvance) return <span className="reader-note">GMが読んでいます</span>;
  return null;
}

// ---------------------------------------------------------------- テキストウィンドウ
function TextWindow({ view, act, line, now }: { view: PlayView; act: Act; line: ScriptLineV; now: () => number }) {
  const s = view.script!;
  const tw = useTypewriter(line.text, `${line.n}:${line.text}`, view.room.textSpeed);
  const [backlog, setBacklog] = useState(false);
  const style = view.room.textWindow ?? 'dark';
  const hold = useHold(view, now) && view.me.role !== 'gm';

  const advance = () => {
    if (!tw.done) return tw.complete();
    if (hold) return;
    if (s.canAdvance) void act({ t: 'advance', step: s.step }, { silent: true });
  };
  useAdvanceKey(advance);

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
          <ReaderNote view={view} />
          <span className="spacer" />
          {s.canAdvance && tw.done && !hold && <span className="textwin-next">{view.room.nextImage ? <img className="next-icon" src={view.room.nextImage} alt="次へ"/> : '▼'}</span>}
        </div>
      </div>
      <Modal open={backlog} onClose={() => setBacklog(false)} title="これまでのセリフ">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {s.lines
            .filter((l) => l.kind !== 'stop' || (l.mode === 'center' && l.text))
            .map((l) => (
            <div key={l.n}>
              {l.kind === 'heading' ? (
                <div style={{ fontWeight: 900, textAlign: 'center', margin: '8px 0' }}>― {stripMarkup(l.text)} ―</div>
              ) : (
                <>
                  {l.name && (
                    <div className="small" style={{ fontWeight: 800, color: l.color ?? 'var(--muted)' }}>
                      {charOf(view, l.charId)?.readingImage && <img className="reading-portrait" src={charOf(view, l.charId)?.readingImage} alt="" />}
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

// ---------------------------------------------------------------- 文字の窓を出さずに止まる（<空白> <全画面:…> <中央:…> <タイトル演出>）
function StopScreen({ view, act, line, now }: { view: PlayView; act: Act; line: ScriptLineV; now: () => number }) {
  const s = view.script!;
  const hold = useHold(view, now) && view.me.role !== 'gm';
  const advance = () => {
    if (hold) return;
    if (s.canAdvance) void act({ t: 'advance', step: s.step }, { silent: true });
  };
  useAdvanceKey(advance);
  const r = view.room;
  return (
    <div className={cx('stop-layer', `stop-${line.mode ?? 'blank'}`, s.canAdvance && 'stop-can')} onClick={advance}>
      {line.mode === 'center' && (
        <div className="stop-center-text">
          <RichText inline text={line.text} />
        </div>
      )}
      {line.mode === 'title' && (
        <div className="stop-title-box">
          {r.titleBg && <img src={r.titleBg} alt="" draggable={false} />}
          <TitleMark room={r} />
        </div>
      )}
      <div className="stop-foot" onClick={(e) => e.stopPropagation()}>
        {s.canBack && (
          <button className="stop-back" onClick={() => void act({ t: 'back' })} title="間違えて「次へ」を押した時に、1つ前に戻します">
            戻る
          </button>
        )}
        <ReaderNote view={view} />
        <span className="spacer" />
        {s.canAdvance && !hold && (
          <span className="textwin-next" onClick={advance}>
            {r.nextImage ? <img className="next-icon" src={r.nextImage} alt="次へ"/> : '▼'}
          </span>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- カットイン
function CutinLayer({ cutins, onDone }: { cutins: CutinFx[]; onDone: (id: number) => void }) {
  const c = cutins[0];
  useEffect(() => {
    if (!c) return;
    const t = setTimeout(() => onDone(c.id), Math.max(0.3, c.seconds ?? 2) * 1000);
    return () => clearTimeout(t);
  }, [c?.id]);
  if (!c) return null;
  return <CutinVisual key={c.id} value={c} onDone={() => onDone(c.id)}/>;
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
function TitleMark({ room, lobby = false }: { room: PlayView['room']; lobby?: boolean }) {
  const motion = `title-motion-${room.logoMotion ?? 'none'}`;
  return room.titleLogo
    ? <img className={`scenario-logo ${motion}`} src={room.titleLogo} alt={room.title} draggable={false} />
    : <div className={cx(lobby ? 'lobby-title' : 'stop-title-name', motion)}>{room.title}</div>;
}

function Lobby({ view, act, inviteUrl }: { view: PlayView; act: Act; inviteUrl: string }) {
  const r = view.room;
  const [setup, setSetup] = useState(false);
  // 接続しているプレイヤー（テストプレイの仮の参加者も数える）
  const players = view.members.filter((m) => m.role === 'player' && (m.virtual || m.online));
  const selecting = r.mode === 'gmless' && !!view.call && view.characters.some(c => c.playable)
    && view.members.some(m => m.role === 'player' && !m.charId && (m.host || m.online));
  const enough = players.length >= r.playersMin;
  const isGm = view.me.role === 'gm';
  const start = () => {
    if (enough) return void act({ t: 'gm.start' });
    if (isGm && confirm(`プレイヤーが足りません（いま${players.length}人・${r.playersMin}人から遊べます）。それでも始めますか？`)) void act({ t: 'gm.start', force: true });
  };
  return (
    <div className={cx('lobby', `lobby-${r.lobbyPosition ?? 'center'}`)}>
      <TitleMark room={r} lobby />
      {r.description && <div className="lobby-sub lobby-description">{r.description.length > 160 ? `${r.description.slice(0, 160)}…` : r.description}</div>}
      <div className="lobby-members">
        {view.members
          .filter((m) => !m.virtual)
          .map((m) => (
            <span key={m.id} className="lobby-member">
              <span className={cx('dot', m.online && 'dot-on')} />
              {m.name}
              {m.role === 'gm' ? '（GM）' : m.role === 'spectator' ? '（観戦）' : m.charId && charOf(view, m.charId)?.name !== m.name ? `（${charOf(view, m.charId)?.name}）` : ''}
            </span>
          ))}
      </div>
      {view.me.control || (r.mode === 'gmless' && view.me.role === 'player') ? (
        <>
          {!enough && (
            <div className="lobby-sub">
              プレイヤーは {r.playersMin === r.playersMax ? r.playersMin : `${r.playersMin}〜${r.playersMax}`}人 のシナリオです（いま {players.length}人）
            </div>
          )}
          <div className="row" style={{ justifyContent: 'center' }}>
            {!r.test && <button className="btn" onClick={async () => (await copyText(inviteUrl)) && toast('招待URLをコピーしました', 'success')}>
              招待URLをコピー
            </button>}
            {!r.test && r.mode === 'gmless' && view.me.control && (r.discord?.botReady || !view.call) && (
              <button className="btn" onClick={() => setSetup(true)}>
                部屋の設定
              </button>
            )}
            <button className="btn btn-primary" disabled={selecting || (!enough && !isGm)} onClick={start} title={selecting ? 'キャラクターを選択中です' : enough ? undefined : `あと${r.playersMin - players.length}人そろうと始められます`}>
              ▶ ゲームを始める
            </button>
          </div>
          {r.mode === 'gmless' && (
            <div className="lobby-sub">{selecting ? '全員がキャラクターを選ぶのを待っています' : enough ? '全員そろったら、誰かが「ゲームを始める」を押してください' : `あと${r.playersMin - players.length}人そろうと始められます`}</div>
          )}
        </>
      ) : (
        <div className="lobby-sub">GMがゲームを始めるのを待っています…</div>
      )}
      {selecting && !view.me.charId && view.me.role === 'player' && (
        <button className="btn" onClick={() => location.reload()}>キャラクターを選ぶ</button>
      )}
      <ProgramButtons programs={r.programs} place="title" />
      {setup && (
        <Modal open onClose={() => setSetup(false)} title="部屋の設定">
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
                <div className="char-card-img">{(c.characterSelectImage || c.portrait) && <img src={c.characterSelectImage ?? c.portrait} alt="" />}</div>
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
            <Missions handout={current} />
          </>
        ) : (
          <div style={{ textAlign: 'center', opacity: 0.7 }}>{view.me.role === 'spectator' ? '観戦中です。' : 'キャラクターが決まっていません。'}</div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 投票
function VoteWindow({ view, act, now }: { view: PlayView; act: Act; now: () => number }) {
  const v = view.vote!;
  const [pending, setPending] = useState<string[]>();
  const selected = pending ?? v.draft ?? v.myVote ?? [];
  const [clock, setClock] = useState(now);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!v.deadline) return;
    const interval = setInterval(() => setClock(now()), 500);
    return () => clearInterval(interval);
  }, [v.deadline, now]);
  const send = async (option: string[], draft = false) => {
    clearTimeout(timer.current);
    const res = await act({ t: 'vote', option, id: v.id, round: v.round, draft });
    if (!draft && res.ok) setPending(undefined);
  };
  const select = (id: string) => {
    if (v.max === 1) return void send([id]);
    const ids = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
    setPending(ids);
    void send(ids, true);
  };
  const max = Math.max(1, ...(v.results?.map((r) => r.count ?? 0) ?? []));
  const seconds = v.deadline && Math.max(0, Math.ceil((v.deadline - (view.room.pause?.at ?? clock)) / 1000));
  const names = (ids: string[]) => ids.map((k) => voterName(view, k)).join('、');
  const canConfirm = v.free ? !!selected[0]?.trim() : selected.length >= v.min && selected.length <= v.max;
  return (
    <div className="stage-window">
      <div className="sw-head">
        <div className="sw-title">{v.round > 0 && !v.hidden && `決選投票 ${v.round}回目　`}{v.question}</div>
        {!v.hidden && <span className="small">{v.closed ? '締め切り' : `投票済み ${v.voted.length}/${v.voterCount}人`}{seconds != null && `　残り${seconds}秒`}</span>}
      </div>
      {!v.hidden && <div className="sw-body">
        {v.subtitle && <div className="mb center" style={{ whiteSpace: 'pre-line' }}>{v.subtitle}</div>}
        {!v.closed && (
          <>
            {v.free ? v.canVote && (
              <input className="input" value={selected[0] ?? ''} maxLength={200} placeholder="回答を入力（200文字まで）" onChange={(e) => {
                const ids = e.target.value ? [e.target.value] : [];
                setPending(ids);
                clearTimeout(timer.current);
                timer.current = setTimeout(() => void send(ids[0]?.trim() ? ids : [], true), 250);
              }} />
            ) : (
              <div className={cx('vote-options', v.layout === 'vertical' && 'vertical')}>
                {v.options.map((o) => {
                  const ch = charOf(view, o.charId);
                  const active = selected.includes(o.id);
                  return (
                    <button key={o.id} className={cx('vote-opt', active && 'selected')} disabled={!v.canVote || o.disabled || (!active && v.max > 1 && selected.length >= v.max)} aria-pressed={active} onClick={() => select(o.id)}>
                      {(ch?.face || ch?.portrait) && <img src={ch.face ?? ch.portrait} alt="" />}
                      {o.label}{o.disabled && '（自分）'}
                    </button>
                  );
                })}
              </div>
            )}
            {v.canVote && (
              <div className="row mt" style={{ justifyContent: 'center' }}>
                {(v.free || v.max > 1) && <button className="btn btn-primary" disabled={!canConfirm} onClick={() => void send(selected)}>回答を確定</button>}
                {v.allowAbstain && <button className="btn" onClick={() => void send([])}>棄権する</button>}
              </div>
            )}
            <div className="center small mt">
              {v.canVote ? v.myVote && pending === undefined
                ? `${v.myVote.length ? '投票' : '棄権'}しました（締め切りまでは変更できます）`
                : v.max > 1 ? `${v.min}〜${v.max}つ選んで確定してください（現在${selected.length}つ）`
                  : v.free ? '入力して確定してください' : '候補を選ぶと投票できます'
                : '投票の様子を見守っています'}
            </div>
          </>
        )}
        {v.results && (
          <div className="vote-result" style={{ marginTop: v.closed ? 0 : '2cqh' }}>
            {!v.closed && <div className="small">GM用の途中経過</div>}
            {v.results.map((r) => (
              <div key={r.id} className={cx('vote-bar', v.result === r.id && 'winner')}>
                <div style={{ overflowWrap: 'anywhere' }}>{v.options.find((o) => o.id === r.id)?.label}</div>
                {r.count != null && <>
                  <div className="vote-bar-track"><div className="vote-bar-fill" style={{ width: `${(r.count / max) * 100}%` }} /></div>
                  <div>{r.count}票</div>
                </>}
                {!!r.voters?.length && <div className="vote-voters">{names(r.voters)}</div>}
              </div>
            ))}
            {!!(v.abstentions || v.abstained?.length) && <div className="small">棄権　{v.abstentions != null && `${v.abstentions}人　`}{names(v.abstained ?? [])}</div>}
          </div>
        )}
        {v.closed && (
          <div className="center" style={{ marginTop: '1.4cqh', fontWeight: 900, fontSize: '3.4cqh', overflowWrap: 'anywhere' }}>
            {v.needTieBreak ? '同票です。GMが決めます' : v.result === undefined ? '結果は非公開です'
              : v.result ? `結果：${v.options.find((o) => o.id === v.result)?.label}` : '結果：決まりませんでした'}
          </div>
        )}
      </div>}
    </div>
  );
}

// ---------------------------------------------------------------- 自由（議論・待機）
function FreeWindow({ view }: { view: PlayView }) {
  return (
    <div className="stage-window">
      <div className="sw-head">
        <div className="sw-title">{view.phase?.name}</div>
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
            <span className="loc-voice" title={view.call ? '同じ場所にいる人とだけ話せます' : 'Discordでは、この場所のボイスチャンネルに自動で移動します'}>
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
            <button key={l.id} className={cx('move-btn', l.here && 'here')} disabled={l.here || l.full} onClick={() => void act({ t: 'move', location: l.id })}>
              {l.name}
              {l.full ? <span className="move-count">満員</span> : l.occupants && (l.capacity || l.occupants.length) ? <span className="move-count">{l.occupants.length}{l.capacity && `/${l.capacity}`}</span> : null}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function CardSpotlight({ view, now, open }: {view:PlayView; now:()=>number; open:(id:string)=>void}) {
  const mark = view.room.spotlight;
  const [dismissed,setDismissed] = useState<number>();
  useEffect(() => {
    if (!mark) return;
    const timer = setTimeout(() => setDismissed(mark.until), Math.max(0,mark.until-now()));
    return () => clearTimeout(timer);
  },[mark?.until,now]);
  if (!mark || dismissed === mark.until) return null;
  const item = view.items.find(it => it.id === mark.item && it.public);
  if (!item) return null;
  return <div className="card-spotlight" role="status">
    <button type="button" className="btn" onClick={() => {setDismissed(mark.until); open(item.id);}}>
      <span className="ellipsis">{mark.by}が注目　{item.name}</span><b>開く</b>
    </button>
    <button type="button" className="btn" aria-label="注目を閉じる" onClick={() => setDismissed(mark.until)}>×</button>
  </div>;
}

// ---------------------------------------------------------------- 本体
export function Stage({
  view,
  act,
  now,
  inviteUrl,
  onOpenItem,
  overlay,
  cutins,
  onCutinDone,
}: {
  view: PlayView;
  act: Act;
  now: () => number;
  inviteUrl: string;
  onOpenItem: (itemId: string) => void;
  /** 画面の一番上に重ねる物（共通の画面のボタン） */
  overlay?: ReactNode;
  cutins?: CutinFx[];
  onCutinDone?: (id: number) => void;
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
  const speakingChar = line?.kind === 'say' ? line.charId : undefined;
  const stop = line?.kind === 'stop' ? line : undefined;
  const talkAll = !!s?.talk?.includes('*');
  // 自動で並べる立ち絵（左から出た順）
  const autoSprites = s ? s.sprites.filter((sp) => sp.pos === 'auto' && !sp.standing) : [];
  const autoW = Math.min(34, (100 / Math.max(1, autoSprites.length)) * 1.15);
  const showWindowDim = !!ph && (ph.kind === 'handout' || ph.kind === 'vote' || ph.kind === 'charSelect' || ph.kind === 'free');

  const background = (
    <div className={cx('layer', !bg && 'stage-bg-fallback')}>
      {bg && <img className="stage-bg" src={bg} alt="" draggable={false} style={{
        objectFit: ph?.backgroundFit,
        objectPosition: `${ph?.backgroundX ?? 50}% ${ph?.backgroundY ?? 50}%`,
        transformOrigin: `${ph?.backgroundX ?? 50}% ${ph?.backgroundY ?? 50}%`,
        transform: ph?.backgroundScale ? `scale(${ph.backgroundScale / 100})` : undefined,
      }} />}
    </div>
  );
  const layer = (elements: ElementV[]) => (
    <ScreenLayer
      elements={elements}
      act={act}
      onAnswer={async (id, text) => {
        const res = await act({ t: 'answer', element: id, text });
        return res.ok && (res.data as { correct?: boolean })?.correct === true;
      }}
      onOpenItem={onOpenItem}
    />
  );
  const screen = r.status === 'lobby' ? undefined : view.screen;
  return (
    <div className={cx('stage', r.font === 'mincho' && 'font-mincho')} data-theme={r.theme} style={{ '--accent':r.accent } as CSSProperties}>
      {screen && (screen.zoomable || screen.elements.some(e => e.movable || e.pinned)) ? (
        <BoardLayer key={JSON.stringify([ph?.id,screen.key,view.me.memberId])} screen={screen} act={act} background={background}>{layer}</BoardLayer>
      ) : <>{background}{screen && screen.elements.length > 0 && layer(screen.elements)}</>}

      {r.status === 'lobby' ? (
        <Lobby view={view} act={act} inviteUrl={inviteUrl} />
      ) : (
        <>
          {s && s.sprites.length > 0 && stop?.mode !== 'center' && (
            <div className="layer" style={{ zIndex: 4, pointerEvents: 'none' }}>
              {s.sprites.map((sp) => {
                const ai = autoSprites.indexOf(sp);
                const dim = !!speakingChar && speakingChar !== sp.charId && !talkAll && !s.talk?.includes(sp.charId);
                return (
                  <div
                    key={sp.charId}
                    className={cx('sprite', `sprite-${sp.pos}`, dim && 'sprite-dim', speakingChar === sp.charId && 'sprite-speaking')}
                    style={sp.standing ? {
                      left: `${sp.standing.x}%`, right: 'auto', bottom: `${sp.standing.bottom}%`, translate: '-50% 0',
                      scale: sp.standing.scale / 100, transformOrigin: 'center bottom',
                    } : ai >= 0 ? { left: `${((ai + 0.5) / autoSprites.length) * 100 - autoW / 2}%`, width: `${autoW}%` } : undefined}
                  >
                    {sp.image && <img src={sp.image} alt="" />}
                  </div>
                );
              })}
            </div>
          )}
          {s?.still && (
            <div className="layer" style={{ zIndex: 4, pointerEvents: 'none' }}>
              <img key={s.still.url} className={cx('stage-still', s.still.fade && 'stage-still-fade')} src={s.still.url} alt="" draggable={false} />
            </div>
          )}
          {s?.images && s.images.length > 0 && (
            <div className="layer" style={{ zIndex: 4, pointerEvents: 'none' }}>
              {s.images.map((im, i) => (
                <img
                  key={`${im.url}:${i}`}
                  className="stage-img"
                  src={im.url}
                  alt=""
                  draggable={false}
                  style={{ left: `${im.x}%`, top: `${im.y}%`, width: `${im.scale}%` }}
                />
              ))}
            </div>
          )}
          {s?.full && (
            <div className="layer" style={{ zIndex: 5, pointerEvents: 'none', background: '#000' }}>
              <img className="stage-full" src={s.full} alt="" draggable={false} />
            </div>
          )}
          {(showWindowDim || view.vote) && <div className="layer stage-dim" style={{ zIndex: 6 }} />}
          {s && !view.vote && line && !s.choice && !stop && <TextWindow key={`${ph?.id}:${s.groupId}`} view={view} act={act} line={line} now={now} />}
          {s?.groupName && !view.vote && <span className="reading-group-name">{s.groupName}{s.done && !ph?.complete ? '　ほかの会話の終了を待っています' : ''}</span>}
          {s && !view.vote && stop && !s.choice && (stop.mode === 'video' && !s.done
            ? <VideoScene key={`${ph?.id}:${s.step}`} view={view} act={act} line={stop} pane={!inviteUrl} />
            : <StopScreen view={view} act={act} line={stop} now={now} />)}
          {s?.choice && <Choices view={view} act={act} />}
          {s && !line && !s.choice && s.done && (
            <div className="stage-caption">この場面は終わりました。{view.ready.enabled ? '「準備完了」を押してください' : 'GMが次へ進めるのを待っています'}</div>
          )}
          {ph?.kind === 'charSelect' && <CharSelectWindow view={view} act={act} />}
          {ph?.kind === 'handout' && (ph.documents
            ? <DocumentReader key={JSON.stringify([ph.id,ph.enteredAt,view.me.memberId,view.me.charId])} view={view} docs={ph.documents} act={act}/>
            : <HandoutWindow view={view} />)}
          {view.vote && <VoteWindow key={`${view.me.memberId}:${view.vote.id}:${view.vote.round}:${view.vote.closed}`} view={view} act={act} now={now} />}
          {ph?.kind === 'free' && (ph.game && r.status === 'playing'
            ? <PhaseGameWindow key={ph.game.round + view.me.memberId} game={ph.game} body={ph.body} act={act}/>
            : <FreeWindow view={view} />)}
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
                  閉じる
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
      <CardSpotlight view={view} now={now} open={onOpenItem}/>
      {ph && <ProgramButtons key={ph.enteredAt} programs={r.programs} place="overlay" />}
      {ph && r.status === 'playing' && <PhaseOverlay key={`${ph.id}:${ph.enteredAt}`} phase={ph} act={act} now={now} />}
      {cutins && onCutinDone && <CutinLayer cutins={cutins} onDone={onCutinDone} />}
    </div>
  );
}
