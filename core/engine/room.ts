// =====================================================================
// 部屋（1回のプレイ）のゲームエンジン。状態はすべてサーバーが持つ。
// =====================================================================
import type {
  Action,
  AdvanceMode,
  Condition,
  Item,
  Location,
  Phase,
  Scenario,
  Screen,
  ScreenElement,
  TimerPool,
  Variable,
  VarValue,
} from '../../shared/scenario';
import { defaultHud, findAsset, findCharacter, findRef, normalizeAnswer, normalizeName } from '../../shared/scenario';
import { boardPoint, movableElement, phaseScreen } from '../../shared/board';
import { canDeal, deckRules, drawOptions, shuffleDecks, type Decks } from './decks';
import type { DisplayOp, ScriptOp, ScriptProgram } from '../../shared/script';
import { compileCondition, compileScript, isDisplayOp } from '../../shared/script';
import { makeCutin } from '../../shared/cutin';
import { findVote, phaseVotes } from '../../shared/voting';
import { callEvent, type CallState } from './call';
import { applyRules, ballotError, candidates, choices, commitDrafts, concealed, currentPoll, decide, displayAnswer, electorate, ranked, tally, undoRules, voteState, type Poll } from './votes';
import type { FxEvent, PauseKind, Role, RoomMode, RoomStatus } from '../../shared/protocol';

export class GameError extends Error {}

export interface Member {
  id: string;
  token: string;
  name: string;
  avatar?: string;
  discordId?: string;
  /** プレイ専用のブラウザ。Discordには送らない。 */
  browserId?: string;
  role: Role;
  charId?: string;
  host: boolean;
  ready: boolean;
  notes: string;
  joinedAt: number;
  virtual?: boolean;
  location?: string; // 今いる場所（探索フェーズ）
}

export interface ItemState {
  holder: string | null;
  holders?: string[]; // 何人でも調べられるカードの持ち主
  acquired?: string[]; // 調べたキャラ（譲渡した後も残す）
  public: boolean;
  shared: string[];
  at?: number;
}

export interface SpriteState {
  char: string;
  asset?: string;
  pos: 'left' | 'center' | 'right' | 'auto';
  /** 最後に話した時（自動で並べる立ち絵が多すぎる時、古い物から消す） */
  last?: number;
}

export interface ScriptImage {
  asset: string;
  x?: number;
  y?: number;
  scale?: number;
}

/** 「戻る」で元に戻す見た目の状態 */
export interface ScriptLook {
  pageStart: number;
  bg: string | null;
  sprites: SpriteState[];
  reader?: string; // 台本の @読み手 で決めた、地の文を進める人（'anyone' | 'gm' | 'char:ID'）
  images?: ScriptImage[]; // <画像名> で置いた画像
  full?: string | null; // <全画面:…>
  still?: { asset: string; fade?: boolean } | null; // <スチル:…>
  talk?: string[]; // <会話:…> 話していなくても暗くしないキャラ（'*' = 全員）
  ctrl?: string; // <進行担当:…> 全部の行を進めるキャラ
  ctrlTemp?: string; // <進行担当一時:…> 次に出る1行だけ
  ctrlLine?: string; // 今出ている行の進行担当一時
}

export interface ScriptState extends ScriptLook {
  phaseId: string;
  cursor?: string;
  groupId?: string;
  ip: number;
  shown: number[];
  done: boolean;
  choice: { ip: number; votes: Record<string, number> } | null;
  voteId?: string;
  /** <ウェイト:秒> で「次へ」を押せない時間 */
  waitUntil?: number;
  /** 「戻る」用：「次へ」を押す前の状態（新しい物が最後）。アイテムや変数が変わる処理をまたいでは戻れない */
  back?: { by: string; ip: number; shownLen: number; bgm: string | null; look: ScriptLook }[];
}

const LOOK_KEYS = ['pageStart', 'bg', 'sprites', 'reader', 'images', 'full', 'still', 'talk', 'ctrl', 'ctrlTemp', 'ctrlLine'] as const;
function snapshotLook(s: ScriptState): ScriptLook {
  const o: Record<string, unknown> = {};
  for (const k of LOOK_KEYS) if (s[k] !== undefined) o[k] = structuredClone(s[k]);
  return o as unknown as ScriptLook;
}
function restoreLook(s: ScriptState, look: ScriptLook) {
  for (const k of LOOK_KEYS) delete (s as unknown as Record<string, unknown>)[k];
  Object.assign(s, structuredClone(look));
}

export interface VoteState {
  ballots: Record<string, string | string[]>;
  drafts?: Record<string, string[]>;
  round?: number;
  deadline?: number;
  runoff?: string[];
  changes?: { id: string; before: VarValue; after: VarValue }[];
  closed: boolean;
  result?: string | null;
  tie?: string[];
}

export interface TimerState {
  running: boolean;
  endsAt?: number;
  remaining?: number;
  total?: number;
}

export interface ChatMsg {
  id: string;
  ts: number;
  from?: string;
  to?: string[];
  text: string;
  kind: 'chat' | 'system' | 'dice';
}

export interface LogMsg {
  id: string;
  ts: number;
  text: string;
  to?: string[];
  gmOnly?: boolean;
}

export interface DiscordLink {
  guildId: string;
  guildName?: string;
  channelId: string;
  panelMessageId?: string;
  categoryId?: string;
  textChannelId?: string;
  mainVoiceId?: string;
  charVoice: Record<string, string>;
  created: string[];
  muted: string[];
  locVoice?: Record<string, string>; // 場所ID → ボイスチャンネルID
}

interface Reading {
  id: string;
  name: string;
  members: string[];
  script: ScriptState;
}

export interface RoomData {
  spotlight?: { item: string; by: string; until: number };
  gameRound?: { id: string; players: string[]; finished: string[]; closed: boolean };
  v: 1;
  id: string;
  code: string;
  createdAt: number;
  updatedAt: number;
  scenario: Scenario;
  mode: RoomMode;
  test: boolean;
  allowGuests: boolean;
  status: RoomStatus;
  pause?: { kind: PauseKind; by: string; at: number; channels?: Record<string, string> };
  members: Member[];
  phaseIndex: number;
  visited: string[];
  script: ScriptState | null;
  readings?: Reading[];
  readingFocus?: Record<string, string>;
  readingHistory?: { phase: string; group?: string; shown: number[] }[];
  groupBgm?: Record<string, string | null>;
  screenBg: string | null;
  vars: Record<string, VarValue>;
  charVars: Record<string, Record<string, VarValue>>;
  items: Record<string, ItemState>;
  clicks: Record<string, string[]>;
  decks?: Decks;
  cardPositions?: Record<string, { x: number; y: number }>;
  votes: Record<string, VoteState>;
  voteIndex?: number;
  timer: TimerState;
  bgm: string | null;
  chat: ChatMsg[];
  log: LogMsg[];
  revealAll: boolean;
  startedAt?: number;
  endedAt?: number;
  endingPhase?: string;
  discord?: DiscordLink;
  /** サイトの中の通話。無ければ通話はDiscord */
  call?: CallState;
  /** 届け先ごとの一時的な通知（ポップアップ・効果音など）。ブラウザは seq で新しい物だけ受け取る */
  fx?: FxRecord[];
  fxSeq?: number;
  /** 配ったHO：HOのID → 受け取ったキャラID（'all' = 全員） */
  hos?: Record<string, string[] | 'all'>;
  /** 今のフェーズに入った時刻と、もう動いた「時間・合図で動く処理」 */
  phaseAt?: number;
  /** 入場とプレイ開始を分ける。確認待ちの時間はプレイ時間に含めない。 */
  enteredAt?: number;
  chapter?: boolean;
  gate?: { id: string; stage: 'start' | 'timer' | 'end' | 'chapter'; by: 'all' | 'gm'; confirmed: string[]; line?: number; until?: number };
  poolRemaining?: Record<string, number>; // ミリ秒。使用中のプールは timer の方が最新
  fired?: string[];
}

export interface FxRecord {
  seq: number;
  ts: number;
  to: string[] | 'all';
  fx: InternalFx;
}

export type DiscordEvent =
  | { type: 'emergency'; at: number; restore?: Record<string, string> }
  | { type: 'phase'; phase: Phase }
  | { type: 'ended' }
  | { type: 'message'; text: string }
  | { type: 'voice'; mode: 'main' | 'private' }
  | { type: 'mute'; on: boolean }
  | { type: 'members' }
  | { type: 'reveal'; itemId: string }
  | { type: 'timer' }
  /** placed：フェーズの最初の配置 */
  | { type: 'moved'; moves: { memberId: string; location: string; from?: string }[]; placed?: boolean };

export type InternalFx = FxEvent | { kind: 'item'; itemId: string; title: string; text?: string };

export interface RoomHooks {
  changed(room: Room): void;
  fx(room: Room, to: string[] | 'all', fx: InternalFx): void;
  discord(room: Room, ev: DiscordEvent): void;
  mediaUrl(room: Room, ref: string | null | undefined): string | undefined;
}

export interface Ctx {
  actorChar?: string;
  actorMember?: string;
  /** 文を見ているのがGM・観戦者（「このキャラなら」の条件はどれも当てはまる扱い） */
  viewerAll?: boolean;
}

/** 文を見ている人（{自分の名前} や [[if:pc:…]] で使う） */
export interface TextViewer {
  charId?: string;
  memberId?: string;
  all?: boolean;
}

export interface Viewer {
  memberId: string;
  role: Role;
  charId?: string;
}

function randomBytes(n: number): Uint8Array {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return a;
}

export function randomId(bytes = 6) {
  return Array.from(randomBytes(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomToken() {
  return btoa(String.fromCharCode(...randomBytes(18)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function cleanName(s: string, fallback = '名無し') {
  const t = String(s ?? '')
    .replace(/[\u0000-\u001f]/g, '')
    .trim()
    .slice(0, 32);
  return t || fallback;
}

export function createRoomData(
  sc: Scenario,
  opts: { code: string; mode: RoomMode; test?: boolean; allowGuests?: boolean; call?: boolean },
): RoomData {
  const now = Date.now();
  const d: RoomData = {
    v: 1,
    id: randomId(8),
    code: opts.code,
    createdAt: now,
    updatedAt: now,
    scenario: structuredClone(sc),
    mode: opts.mode,
    test: !!opts.test,
    allowGuests: opts.allowGuests ?? true,
    status: 'lobby',
    members: [],
    phaseIndex: -1,
    visited: [],
    script: null,
    screenBg: null,
    vars: {},
    charVars: {},
    items: {},
    clicks: {},
    votes: {},
    timer: { running: false },
    bgm: null,
    chat: [],
    log: [],
    revealAll: false,
    call: opts.call ? { at: {} } : undefined,
  };
  resetGameState(d);
  return d;
}

function resetGameState(d: RoomData) {
  const sc = d.scenario;
  const playable = sc.characters.filter((c) => c.playable);
  d.vars = {};
  d.charVars = {};
  for (const v of sc.variables) {
    if (v.perCharacter) d.charVars[v.id] = Object.fromEntries(playable.map((c) => [c.id, v.initial]));
    else d.vars[v.id] = v.initial;
  }
  d.items = {};
  for (const it of sc.items) {
    const init = it.initial ?? '';
    const holder = init && init !== 'public' && sc.characters.some((c) => c.id === init) ? init : null;
    d.items[it.id] = { holder, public: init === 'public', shared: [] };
  }
  d.clicks = {};
  d.decks = shuffleDecks(sc, () => randomId(12));
  d.cardPositions = {};
  d.votes = {};
  d.hos = {};
  d.fired = [];
  d.phaseAt = undefined;
  d.gameRound = undefined;
  d.spotlight = undefined;
  d.enteredAt = undefined;
  d.chapter = undefined;
  d.gate = undefined;
  d.poolRemaining = Object.fromEntries((sc.timerPools ?? []).map((p) => [p.id, p.initialSeconds * 1000]));
  d.visited = [];
  d.script = null;
  d.readings = undefined;
  d.readingFocus = undefined;
  d.readingHistory = undefined;
  d.groupBgm = undefined;
  d.screenBg = null;
  d.phaseIndex = -1;
  d.timer = { running: false };
  d.bgm = sc.look.titleBgm ?? null;
  d.revealAll = false;
  d.startedAt = undefined;
  d.endedAt = undefined;
  d.endingPhase = undefined;
  d.status = 'lobby';
  d.pause = undefined;
  if (d.call) d.call = { at: {} };
}

function coerce(type: Variable['type'], value: VarValue): VarValue {
  if (type === 'number') {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }
  if (type === 'flag') {
    if (typeof value === 'string') return !['', '0', 'false', 'いいえ', 'オフ', 'off'].includes(value.trim().toLowerCase());
    return Boolean(value);
  }
  return String(value);
}

function compare(a: VarValue | undefined, cmp: string, b: VarValue | undefined): boolean {
  if (cmp === 'truthy') return !!a && a !== '0';
  if (cmp === 'falsy') return !a || a === '0';
  const na = Number(a);
  const nb = Number(b);
  const numeric = a !== '' && b !== '' && Number.isFinite(na) && Number.isFinite(nb) && typeof a !== 'boolean' && typeof b !== 'boolean';
  if (cmp === '==') return numeric ? na === nb : String(a) === String(b);
  if (cmp === '!=') return numeric ? na !== nb : String(a) !== String(b);
  if (!numeric) return false;
  switch (cmp) {
    case '>':
      return na > nb;
    case '>=':
      return na >= nb;
    case '<':
      return na < nb;
    case '<=':
      return na <= nb;
  }
  return false;
}

function onlyCharConds(c: Condition): boolean {
  if (c.op === 'char') return true;
  if (c.op === 'and' || c.op === 'or') return c.conds.every(onlyCharConds);
  return false;
}

function parseDice(text: string): { expr: string; rolls: number[]; mod: number; total: number } | null {
  const m = /^(?:\/r(?:oll)?\s+)?(\d{0,2})\s*[dDｄＤ]\s*(\d{1,4})(?:\s*([+\-])\s*(\d{1,4}))?$/.exec(text.normalize('NFKC').trim());
  if (!m) return null;
  const n = Math.min(Math.max(Number(m[1] || 1), 1), 50);
  const sides = Math.min(Math.max(Number(m[2]), 2), 10000);
  const mod = m[3] ? (m[3] === '-' ? -1 : 1) * Number(m[4]) : 0;
  const rolls = Array.from({ length: n }, () => 1 + Math.floor(Math.random() * sides));
  const total = rolls.reduce((s, x) => s + x, 0) + mod;
  return { expr: `${n}d${sides}${mod ? (mod > 0 ? `+${mod}` : mod) : ''}`, rolls, mod, total };
}

export class Room {
  /** 接続中のソケット数（保存しない） */
  online = new Map<string, number>();
  /** 通話に入っている人（参加者ID → 接続先の番号。保存しない） */
  callPeers = new Map<string, string>();
  private programs = new Map<string, ScriptProgram>();
  private pendingJump: { phase?: string; next?: boolean } | null = null;
  /** 台本を進めた間に、アイテム・変数などが変わる処理があったか（あれば「戻る」はできない） */
  private scriptSideEffect = false;
  /** GMがフェーズを指定して移動した直後は、自動進行を1回止める（キャラ選択などを確認できるように） */
  private suppressAutoOnce = false;

  private hooks: RoomHooks;
  constructor(
    public d: RoomData,
    hooks: RoomHooks,
  ) {
    this.hooks = {
      ...hooks,
      discord: (room, ev) => {
        callEvent(room, ev);
        hooks.discord(room, ev);
      },
    };
  }

  get id() {
    return this.d.id;
  }
  get sc() {
    return this.d.scenario;
  }

  // -------------------------------------------------------------------
  // 参照系
  // -------------------------------------------------------------------
  phase(): Phase | undefined {
    return this.d.phaseIndex >= 0 ? this.sc.phases[this.d.phaseIndex] : undefined;
  }
  member(id?: string | null) {
    return id ? this.d.members.find((m) => m.id === id) : undefined;
  }
  memberByToken(token?: string | null) {
    return token ? this.d.members.find((m) => m.token === token) : undefined;
  }
  memberByDiscord(discordId: string) {
    return this.d.members.find((m) => m.discordId === discordId);
  }
  memberOfChar(charId?: string | null) {
    return charId ? this.d.members.find((m) => m.charId === charId && m.role === 'player') : undefined;
  }
  character(charId?: string | null) {
    return charId ? this.sc.characters.find((c) => c.id === charId) : undefined;
  }
  /** 変化の条件はキャラ本人の持ち物・変数で判定する。台本の参照には元の名前を使う。 */
  appearance(charId?: string | null) {
    const c = this.character(charId);
    if (!c) return;
    const variant = c.variants?.find((v) => this.evalCond(v.condition, { actorChar: c.id, actorMember: this.memberOfChar(c.id)?.id }));
    if (!variant) return c;
    return {
      ...c, name: variant.name || c.name, portrait: variant.image || c.portrait, face: variant.face || c.face,
      tokenImage: variant.tokenImage || c.tokenImage, readingImage: variant.readingImage || c.readingImage,
      speakingImage: variant.image ? undefined : c.speakingImage, idleImage: variant.image ? undefined : c.idleImage,
    };
  }
  charName(charId?: string | null) {
    return this.appearance(charId)?.name ?? '？？？';
  }
  displayName(m: Member) {
    const ch = this.appearance(m.charId);
    return ch ? ch.name : m.name;
  }
  isOnline(memberId: string) {
    return (this.online.get(memberId) ?? 0) > 0;
  }
  isGm(m: Member) {
    return m.role === 'gm';
  }
  canControl(m: Member) {
    return m.role === 'gm' || m.host;
  }
  players() {
    return this.d.members.filter((m) => m.role === 'player');
  }
  hasPlayableChars() {
    return this.sc.characters.some((c) => c.playable);
  }
  /** 準備完了・投票の対象になる人（キャラが決まった人がいればその人たち、まだなら全員） */
  activePlayers() {
    // 接続が切れている人は待たない（GMレスで止まらないように）。接続状況が分からない時は全員
    const ps = this.players().filter((m) => !this.online.size || (!m.discordId && !m.browserId) || this.online.has(m.id));
    if (!this.hasPlayableChars()) return ps;
    const withChar = ps.filter((m) => m.charId);
    return withChar.length ? withChar : ps;
  }
  voterKey(m: Member) {
    return m.charId ?? m.id;
  }
  viewerOf(m: Member): Viewer {
    return { memberId: m.id, role: m.role, charId: m.charId };
  }
  program(ph: Phase, groupId = this.d.script?.groupId): ScriptProgram {
    const key = JSON.stringify([ph.id, groupId]);
    let p = this.programs.get(key);
    if (!p) {
      const group = groupId && ph.readingGroups?.find((g) => g.id === groupId);
      p = compileScript((group ? group.body : ph.body) ?? '', this.sc, ph);
      this.programs.set(key, p);
    }
    return p;
  }
  effAdvance(ph: Phase): AdvanceMode {
    if (ph.progressFlow?.gmOnly && this.d.mode === 'gm') return 'gm';
    if (this.d.mode === 'gmless' && ph.advance === 'gm') return 'ready';
    return ph.advance;
  }
  /** 地の文・NPCのセリフを進める人：台本の @読み手 → フェーズの設定 → GMあり=GM／GMレス=誰でも */
  narratorOf(ph: Phase): { mode: 'gm' | 'anyone' | 'char'; charId?: string } {
    const o = this.d.script?.reader;
    let mode: string;
    let charId: string | undefined;
    if (o) {
      mode = o.startsWith('char:') ? 'char' : o;
      charId = o.startsWith('char:') ? o.slice(5) : undefined;
    } else {
      mode = ph.narrator ?? (this.d.mode === 'gm' ? 'gm' : 'anyone');
      charId = ph.narratorChar;
    }
    if (mode === 'host') mode = 'anyone'; // 進行役はいない（以前の設定）
    if (mode === 'char' && !(charId && this.memberOfChar(charId))) mode = this.d.mode === 'gm' ? 'gm' : 'anyone'; // そのキャラのPLがいない時
    if (mode === 'gm' && this.d.mode === 'gmless') mode = 'anyone';
    return mode === 'char' ? { mode: 'char', charId } : { mode: mode as 'gm' | 'anyone' };
  }
  private condCache = new Map<string, Condition>();
  /** 本文の [[if:…]] の条件（同じ文字列は1回だけ変換する） */
  textCond(expr: string): Condition {
    let c = this.condCache.get(expr);
    if (!c) {
      c = compileCondition(expr, this.sc).cond;
      if (this.condCache.size > 500) this.condCache.clear();
      this.condCache.set(expr, c);
    }
    return c;
  }

  private fmtValue(val: VarValue | undefined) {
    if (val === undefined) return '―';
    if (typeof val === 'boolean') return val ? 'はい' : 'いいえ';
    return String(val);
  }

  /** [[for:キャラA,キャラB]] がその人に当てはまるか */
  private forMatches(spec: string, charId?: string) {
    if (!charId) return false;
    return spec.split(/[,、]/).some((x) => {
      const r = x.trim();
      return !!r && (r === charId || findCharacter(this.sc.characters, r)?.id === charId);
    });
  }

  /** [[viewpoint]] [[target:キャラ]] … [[fallback]] … [[/viewpoint]] */
  private renderViewpoints(text: string, v: TextViewer): string {
    return text.replace(/\[\[viewpoint\]\]\n?([\s\S]*?)\n?\[\[\/viewpoint\]\]/gi, (_all, inner: string) => {
      const parts: { targets: string | null; body: string }[] = [];
      const re = /\[\[(target\s*:\s*([^\]]*)|fallback)\]\]\n?/gi;
      let last = 0;
      let cur: { targets: string | null; body: string } | null = null;
      for (const m of inner.matchAll(re)) {
        if (cur) cur.body = inner.slice(last, m.index).replace(/\n$/, '');
        cur = { targets: m[2] !== undefined ? m[2] : null, body: '' };
        parts.push(cur);
        last = (m.index ?? 0) + m[0].length;
      }
      if (cur) cur.body = inner.slice(last).replace(/\n$/, '');
      if (v.all) {
        // GM・観戦者には全部を見せる
        return parts
          .map((p) => {
            const label = p.targets === null ? 'ほかの人' : p.targets.split(/[,、]/).map((x) => findCharacter(this.sc.characters, x.trim())?.name ?? x.trim()).join('・');
            return `［${label}］\n${p.body}`;
          })
          .join('\n');
      }
      const hit = parts.find((p) => p.targets !== null && this.forMatches(p.targets, v.charId)) ?? parts.find((p) => p.targets === null);
      return hit?.body ?? '';
    });
  }

  /** 投票フェーズの順位（1 = 1位）の選択肢の名前 */
  private voteRankLabel(phaseRef: string, rank: number, viewer: TextViewer): string {
    const ref = findVote(this.sc, phaseRef);
    const state = ref && (this.d.votes[this.voteKey(ref.id)] ?? this.d.votes[ref.id]);
    const member = this.member(viewer.memberId) ?? this.memberOfChar(viewer.charId);
    if (!ref || !state || concealed(this, ref.vote, member)) return '―';
    if (member?.role !== 'gm' && rank > 1 && ref.vote.resultVisibility === 'winner') return '―';
    const poll = { ...ref, state };
    const id = ranked(this, poll, rank);
    const label = candidates(this, poll).find((o) => o.id === id)?.label ?? '―';
    return ref.vote.options === 'free' ? displayAnswer(label) : label;
  }

  /**
   * 台本・HO・説明文を、見ている人に合わせて仕上げる
   * [[if:…]] [[for:…]] [[viewpoint]] / {変数名} {{flag:…}} {{変数:…}} {{vote:…:1}} {自分の名前} {プレイヤー名:キャラ}
   * [[太]] [[赤]] [[アイコン:画像]] / <画像名> / ![](素材)
   */
  renderText(text: string, viewer?: string | TextViewer): string {
    const v: TextViewer = typeof viewer === 'string' ? { charId: viewer } : (viewer ?? {});
    const ctx: Ctx = { actorChar: v.charId, actorMember: v.memberId, viewerAll: v.all };
    let out = text;
    if (out.includes('//')) out = out.replace(/^[ \t]*\/\/.*(?:\n|$)/gm, '');
    out = out.replace(/[<＜]メモ[:：][^<>＜＞\n]*[>＞]/g, '');
    if (out.includes('[[')) {
      out = this.renderViewpoints(out, v);
      for (let guard = 0; guard < 60; guard++) {
        const m = /\[\[\s*(if|for)\s*:([^\]]*)\]\]((?:(?!\[\[\s*(?:if|for)\s*:)[\s\S])*?)\[\[\s*\/\1\s*\]\]/i.exec(out);
        if (!m) break;
        const show = m[1].toLowerCase() === 'for' ? !!v.all || this.forMatches(m[2], v.charId) : this.evalCond(this.textCond(m[2]), ctx);
        out = out.slice(0, m.index) + (show ? m[3] : '') + out.slice(m.index + m[0].length);
      }
      out = out
        .replace(/\[\[太\]\]|\[\[\/太\]\]/g, '**')
        .replace(/\[\[赤\]\]/g, '[赤]')
        .replace(/\[\[\/赤\]\]/g, '[/赤]')
        .replace(/\[\[アイコン[:：]([^\]\n]+)\]\]/g, (_a, ref: string) => `![](${ref.trim()})`);
    }
    if (out.includes('{')) {
      out = out.replace(/\{\{\s*(flag|変数|var|vote|input)\s*[:：]([^{}\n]+)\}\}/gi, (_all, kind: string, arg: string) => {
        const k = kind.toLowerCase();
        if (k === 'input') return '';
        if (k === 'vote') {
          const m = /^(.+?)\s*[:：]\s*(\d+)$/.exec(arg.trim());
          return m ? this.voteRankLabel(m[1], Number(m[2]), v) : this.voteRankLabel(arg.trim(), 1, v);
        }
        const vv = findRef(this.sc.variables, arg.trim());
        return vv ? this.fmtValue(this.getVar(vv.id, v.charId)) : '―';
      });
      out = out.replace(/\{自分の名前\}/g, () => this.member(v.memberId)?.name ?? (v.charId ? this.memberOfChar(v.charId)?.name : undefined) ?? 'あなた');
      out = out.replace(/\{プレイヤー名[:：]([^{}\n]+)\}/g, (all, ref: string) => {
        const ch = findCharacter(this.sc.characters, ref.trim());
        return ch ? (this.memberOfChar(ch.id)?.name ?? ch.name) : all;
      });
      out = out.replace(/\{([^{}\n]{1,40})\}/g, (all, name: string) => {
        const vv = findRef(this.sc.variables, name.trim());
        if (!vv) return all;
        return this.fmtValue(this.getVar(vv.id, v.charId));
      });
    }
    // HO・資料の文の中の <画像名>
    if (/[<＜]/.test(out)) {
      out = out.replace(/[<＜]([^<>＜＞\n]{1,60})[>＞]/g, (all, name: string) => {
        const a = findAsset(this.sc.assets, name.trim());
        return a && a.kind === 'image' ? `![](${a.id})` : all;
      });
    }
    out = out.replace(/!\[([^\]\n]*)\]\(([^)\n]+)\)/g, (all, alt: string, ref: string) => {
      const url = /^https?:\/\//.test(ref.trim()) ? ref.trim() : this.hooks.mediaUrl(this, ref.trim());
      return url ? `![${alt}](${url})` : all;
    });
    return out;
  }
  mediaUrl(ref: string | null | undefined) {
    return this.hooks.mediaUrl(this, ref);
  }

  // -------------------------------------------------------------------
  // 記録
  // -------------------------------------------------------------------
  log(text: string, opts: { to?: string[]; gmOnly?: boolean } = {}) {
    this.d.log.push({ id: randomId(5), ts: Date.now(), text, ...opts });
    if (this.d.log.length > 500) this.d.log.splice(0, this.d.log.length - 500);
  }
  system(text: string) {
    this.d.chat.push({ id: randomId(5), ts: Date.now(), text, kind: 'system' });
    if (this.d.chat.length > 400) this.d.chat.splice(0, this.d.chat.length - 400);
  }
  toast(to: string[] | 'all', text: string, level: 'info' | 'error' | 'success' = 'info') {
    this.hooks.fx(this, to, { kind: 'toast', text, level });
  }
  changed() {
    this.d.updatedAt = Date.now();
    this.hooks.changed(this);
  }

  // -------------------------------------------------------------------
  // 参加者
  // -------------------------------------------------------------------
  addMember(input: { name: string; role: Role; avatar?: string; discordId?: string; browserId?: string; host?: boolean; virtual?: boolean; charId?: string }): Member {
    const m: Member = {
      id: randomId(5),
      token: randomToken(),
      name: cleanName(input.name),
      avatar: input.avatar,
      discordId: input.discordId,
      browserId: input.browserId,
      role: input.role,
      host: !!input.host,
      ready: false,
      notes: '',
      joinedAt: Date.now(),
      virtual: input.virtual,
      charId: input.charId,
    };
    this.d.members.push(m);
    if (!m.virtual) this.log(`${m.name} が参加しました`);
    this.hooks.discord(this, { type: 'members' });
    this.changed();
    return m;
  }
  /** 参加者・配役が変わったことをDiscord連携へ知らせる（案内の更新・ボイスの見える範囲） */
  notifyMembers() {
    this.hooks.discord(this, { type: 'members' });
  }

  rename(m: Member, name: string) {
    m.name = cleanName(name, m.name);
    this.hooks.discord(this, { type: 'members' });
    this.changed();
  }
  setNotes(m: Member, text: string) {
    m.notes = String(text ?? '').slice(0, 20000);
    this.changed();
  }
  reissueToken(m: Member) {
    m.token = randomToken();
    this.changed();
    return m.token;
  }

  // -------------------------------------------------------------------
  // 進行
  // -------------------------------------------------------------------
  /** ロビーにそろっているプレイヤーの数（接続している人。テストプレイの仮の参加者も数える） */
  presentPlayers() {
    return this.players().filter((m) => m.virtual || (!m.discordId && !m.browserId) || !this.online.size || this.online.has(m.id)).length;
  }

  start(by: Member, force = false) {
    if (!this.canControl(by) && !(this.d.mode === 'gmless' && by.role === 'player')) throw new GameError('ゲームを開始できるのはGMだけです');
    if (this.d.status !== 'lobby') throw new GameError('すでに始まっています');
    if (this.d.mode === 'gmless' && this.d.call && this.hasPlayableChars()
      && this.players().some(m => !m.charId && (m.host || this.isOnline(m.id)))) {
      throw new GameError('全員がキャラクターを選ぶまでお待ちください');
    }
    const n = this.presentPlayers();
    const min = this.sc.meta.playersMin;
    // GMレスはそろうまで始められない。GMありはGMが確認すれば始められる
    if (n < min && !(force && by.role === 'gm')) throw new GameError(`プレイヤーがそろっていません（いま${n}人・${min}人から遊べます）`);
    if (!this.sc.phases.length) throw new GameError('このシナリオにはフェーズがありません');
    this.d.status = 'playing';
    this.d.startedAt = Date.now();
    this.log('ゲーム開始');
    this.system('ゲームが始まりました');
    // 最初から配るHO
    for (const ho of this.sc.handouts ?? []) if (ho.atStart) this.giveHandout(ho.id, 'owner', {}, false);
    this.enterPhase(0);
    this.settle();
  }

  restart(by: Member) {
    if (!this.canControl(by)) throw new GameError('GMだけが操作できます');
    resetGameState(this.d);
    for (const m of this.d.members) {
      m.ready = false;
      m.location = undefined;
    }
    this.programs.clear();
    this.pendingJump = null;
    this.log('最初からやり直します');
    this.changed();
  }

  forceEnd(by: Member) {
    if (!this.canControl(by)) throw new GameError('GMだけが操作できます');
    this.end();
    this.changed();
  }

  gmGoto(by: Member, phaseId: string, line?: number) {
    if (!this.isGm(by)) throw new GameError('GMだけが操作できます');
    const idx = this.sc.phases.findIndex((p) => p.id === phaseId);
    if (idx < 0) throw new GameError('フェーズが見つかりません');
    if (this.d.status !== 'playing') {
      this.d.status = 'playing';
      this.d.startedAt ??= Date.now();
      this.d.endedAt = undefined;
    }
    this.enterPhase(idx, { line });
    this.suppressAutoOnce = true;
    this.settle();
  }

  gmNext(by: Member) {
    if (!this.canControl(by)) throw new GameError('GMだけが操作できます');
    if (this.d.status === 'lobby') return this.start(by);
    if (this.d.status !== 'playing') throw new GameError('ゲームは終了しています');
    if (this.d.gate) {
      this.finishGate();
      this.settle();
      return;
    }
    this.pendingJump = { next: true };
    this.settle();
  }

  private exitPhase(prev: Phase) {
    this.closeGame('skip');
    if (prev.endSeId) this.playSe(prev.endSeId, 'all');
    if (prev.stopBgmOnExit) this.d.bgm = null;
    this.runActions(prev.onExit ?? [], {});
    this.savePool(prev);
  }

  private enterPhase(index: number, opts: { line?: number; exited?: boolean } = {}) {
    const prev = this.phase();
    this.rememberReading();
    if (prev && !opts.exited && this.d.status === 'playing') {
      if (this.d.phaseIndex !== index) this.exitPhase(prev);
      else this.savePool(prev);
    }
    const previousBg = this.d.script?.bg ?? this.d.screenBg ?? prev?.screen?.background ?? null;
    this.pendingJump = null;
    this.d.gate = undefined;
    // 時間を使い切った場面、担当PCが未配役の場面は開始・終了の処理も飛ばす。
    const skipped = new Set<number>();
    while (this.sc.phases[index]) {
      const candidate = this.sc.phases[index];
      const pool = this.pool(candidate);
      const unassigned = candidate.skipIfUnassigned && !this.memberOfChar(candidate.skipIfUnassigned);
      if (!unassigned && (!pool || this.poolMs(pool) > 0)) break;
      if (skipped.has(index)) {
        this.log('スキップするフェーズが循環しています。進行を終了します。', { gmOnly: true });
        index = -1;
        break;
      }
      skipped.add(index);
      index = this.resolveNext(candidate, index);
    }
    if (index < 0 || index >= this.sc.phases.length) {
      this.end();
      return;
    }
    this.d.phaseIndex = index;
    const ph = this.sc.phases[index];
    const first = !this.d.visited.includes(ph.id);
    if (first) this.d.visited.push(ph.id);
    for (const m of this.d.members) m.ready = false;
    this.d.enteredAt = Date.now();
    this.d.chapter = first && !!ph.chapterTitle;
    this.d.phaseAt = undefined;
    this.d.gameRound = undefined;
    this.d.spotlight = undefined;
    this.d.fired = [];
    this.d.timer = { running: false };
    if (ph.bgm !== undefined) this.d.bgm = ph.bgm;
    this.d.screenBg = ph.inheritPreviousBackground ? previousBg : null;
    this.d.script = null;
    this.d.readings = undefined;
    this.d.readingFocus = undefined;
    this.d.groupBgm = undefined;
    this.log(`▶ ${ph.name}`);
    this.hooks.discord(this, { type: 'phase', phase: ph });
    if (!this.d.discord && ph.discord?.message) this.hooks.fx(this, 'all', { kind: 'popup', title: ph.name, text: this.renderText(ph.discord.message) });
    if (ph.seId) this.playSe(ph.seId, 'all');
    if (this.d.chapter && ph.chapterTitle?.voiceRef) this.playSe(ph.chapterTitle.voiceRef, 'all');
    if (this.d.chapter && ph.chapterTitle) {
      const hold = ph.chapterTitle.holdForGm && this.d.mode === 'gm';
      return this.openGate('chapter', 'gm', opts.line, hold ? undefined : this.d.enteredAt + (ph.chapterTitle.seconds ?? 3) * 1000);
    }
    this.beginPhase(ph, opts.line);
  }

  private openGate(stage: NonNullable<RoomData['gate']>['stage'], by: 'all' | 'gm' | 'auto', line?: number, until?: number) {
    const gm = by === 'gm' || (by === 'auto' && this.d.mode === 'gm') || !this.activePlayers().length;
    this.d.gate = { id: randomId(), stage, by: gm ? 'gm' : 'all', confirmed: [], line, until };
  }

  confirmPhase(m: Member, id: string) {
    const gate = this.d.gate;
    if (!gate || id !== gate.id || this.d.status !== 'playing') return;
    if (gate.by === 'gm') {
      if (!this.canControl(m)) throw new GameError('進行役の確認を待っています');
    } else {
      const players = this.activePlayers();
      if (!players.includes(m)) throw new GameError('プレイヤーの確認を待っています');
      if (!gate.confirmed.includes(m.id)) gate.confirmed.push(m.id);
      if (players.some((p) => !gate.confirmed.includes(p.id))) return this.changed();
    }
    this.finishGate();
    this.settle();
  }

  private finishGate() {
    const gate = this.d.gate;
    const ph = this.phase();
    if (!gate || !ph) return;
    this.d.gate = undefined;
    if (gate.stage === 'end') this.advancePhase(true);
    else {
      this.d.chapter = false;
      this.beginPhase(ph, gate.line, gate.stage);
    }
  }

  private beginPhase(ph: Phase, line?: number, after?: 'chapter' | 'start' | 'timer') {
    if (ph.progressFlow?.startGate && (!after || after === 'chapter')) return this.openGate('start', ph.introCloseBy ?? 'all', line);
    const now = Date.now();
    const pool = this.pool(ph);
    const ms = pool ? this.poolMs(pool) : (ph.timer ?? 0) * 1000;
    if (ph.timerStartsAfterReady && ms > 0 && after !== 'timer') return this.openGate('timer', ph.timerStartBy ?? 'all', line);
    this.d.phaseAt = now;
    if (ph.kind === 'free' && ph.game) {
      const game = ph.game;
      const players = this.activePlayers().filter(m => game.mode !== 'single' || (game.character && m.charId === game.character));
      this.d.gameRound = { id: randomId(), players: players.map(m => m.id), finished: [], closed: false };
    }
    this.d.timer = ms > 0 ? { running: true, endsAt: now + ms, total: ms } : { running: false };
    if (ph.startCutin) this.showCutin(ph.startCutin, ph.name, {}, 'all');
    if (ph.kind === 'vote') {
      this.d.voteIndex = 0;
      const first = phaseVotes(this.sc, ph)[0];
      if (first) this.d.votes[first.id] = voteState(first.vote);
    }
    if (ph.isEnding) this.d.endingPhase = ph.id;
    this.runActions(ph.onEnter ?? [], {});
    if (this.pendingJump) return;
    if (ph.kind === 'explore') this.placeForExplore(ph);
    if (this.pendingJump) return;
    if (ph.kind === 'script') this.initReadings(ph, line);
  }

  private resolveNext(ph: Phase, index = this.d.phaseIndex): number {
    const n = ph.next;
    const idxOf = (id: string) => this.sc.phases.findIndex((p) => p.id === id);
    switch (n.type) {
      case 'next':
        return index + 1 < this.sc.phases.length ? index + 1 : -1;
      case 'goto':
        return idxOf(n.phase);
      case 'branch': {
        for (const b of n.branches) if (this.evalCond(b.cond, {})) return idxOf(b.phase);
        return idxOf(n.else);
      }
      case 'end':
        return -1;
    }
  }

  private advancePhase(confirmed = false) {
    const ph = this.phase();
    if (!ph) return;
    const closeRemaining = () => {
      const poll = currentPoll(this);
      if (poll && poll.state.result === undefined) this.closeVote(poll, true, true);
    };
    if (this.d.readings) for (const group of this.d.readings) this.withReading(group, closeRemaining);
    else closeRemaining();
    if (!confirmed && ph.progressFlow?.endGate) {
      const t = this.d.timer;
      if (t.running && t.endsAt) this.d.timer = { running: false, remaining: Math.max(0, t.endsAt - Date.now()), total: t.total };
      return this.openGate('end', 'all');
    }
    this.exitPhase(ph);
    const target = this.pendingJump?.phase ? this.sc.phases.findIndex((p) => p.id === this.pendingJump?.phase) : this.resolveNext(ph);
    if (target < 0) this.end();
    else this.enterPhase(target, { exited: true });
  }

  private end() {
    if (this.d.status === 'ended') return;
    this.rememberReading();
    this.d.pause = undefined;
    this.d.status = 'ended';
    if (this.sc.meta.endRevealAll) this.d.revealAll = true;
    this.d.gate = undefined;
    this.d.endedAt = Date.now();
    this.d.timer = { running: false };
    this.pendingJump = null;
    this.log('ゲーム終了');
    this.system('ゲームが終了しました。おつかれさまでした！');
    this.hooks.discord(this, { type: 'ended' });
  }

  finishGame(m: Member, id: string, result: string, score?: number) {
    const round = this.d.gameRound;
    const game = this.phase()?.game;
    if (!game || this.d.status !== 'playing' || this.d.gate || !round || round.id !== id || round.closed)
      throw new GameError('このゲームは終了しています');
    if (m.role !== 'player' || !round.players.includes(m.id) || round.finished.includes(m.id) ||
        (game.mode === 'single' && m.charId !== game.character))
      throw new GameError('このゲームの結果を送信できません');
    const rule = result === 'skip' ? undefined : game.results.find(r => r.code && r.code === result);
    if (!rule && result !== 'skip') throw new GameError('未登録の結果です');
    round.finished.push(m.id);
    round.closed = game.mode === 'shared' || round.players.every(id => round.finished.includes(id) || !this.member(id));
    if (rule && game.scoreVar && score != null && Number.isFinite(score) && Math.abs(score) <= 1e9) {
      const v = this.sc.variables.find(v => v.id===game.scoreVar && v.type==='number');
      if (v && (!v.perCharacter || m.charId)) this.setVar(v.id,score,m.charId);
    }
    this.runActions(rule?.actions ?? game.onSkip, { actorChar:m.charId, actorMember:m.id });
    this.settle();
  }

  private closeGame(reason:'timeout'|'skip') {
    const round = this.d.gameRound;
    const game = this.phase()?.game;
    if (!round || round.closed || !game) return;
    round.closed = true;
    this.runActions(reason === 'timeout' ? game.onTimeout : game.onSkip, {});
  }

  isComplete(ph: Phase): boolean {
    if (ph.kind === 'free' && this.d.gameRound) return this.d.gameRound.closed;
    switch (ph.kind) {
      case 'script':
        return this.d.readings?.every((g) => g.script.done) ?? !!this.d.script?.done;
      case 'vote': {
        const active = currentPoll(this);
        return !active || (active.state.closed && active.state.result !== undefined);
      }
      case 'charSelect': {
        if (!this.hasPlayableChars()) return true;
        const ps = this.players();
        return ps.length > 0 && ps.every((p) => p.charId);
      }
      default:
        return true;
    }
  }

  allReady() {
    const ps = this.activePlayers();
    return ps.length > 0 && ps.every((p) => p.ready);
  }

  private checkAdvance() {
    if (this.suppressAutoOnce) {
      this.suppressAutoOnce = false;
      return;
    }
    const ph = this.phase();
    if (!ph || this.d.status !== 'playing' || this.pendingJump || this.d.gate) return;
    // 配役変更は担当者に引き継ぐ。退出・観戦に変わった人の結果は待たない。
    const round = this.d.gameRound;
    if (ph.game && round && !round.closed) {
      if (ph.game.mode === 'single') {
        const player = this.memberOfChar(ph.game.character);
        round.players = player ? [player.id] : [];
      } else {
        round.players = round.players.filter(id => round.finished.includes(id) || this.member(id)?.role === 'player');
      }
      if (!round.players.length) this.closeGame('skip');
      else if (round.players.every(id => round.finished.includes(id))) round.closed = true;
      if (this.pendingJump) return;
    }
    if (ph.kind === 'vote' && this.d.mode === 'gmless') {
      // 参加条件に当てはまる人がいない質問は、未決着として次へ。
      let poll = currentPoll(this);
      while (poll && !poll.state.closed && !electorate(this, poll).length) {
        this.closeVote(poll);
        poll = currentPoll(this);
      }
    }
    if (!this.isComplete(ph)) return;
    let adv = this.effAdvance(ph);
    if (adv === 'auto' && !this.d.gameRound && !['script', 'vote', 'charSelect'].includes(ph.kind)) adv = 'ready';
    if (adv === 'auto') this.pendingJump = { next: true };
    else if (adv === 'ready' && this.allReady()) this.pendingJump = { next: true };
  }

  /** 操作の最後に必ず呼ぶ：自動進行・フェーズ移動の処理 */
  settle() {
    let guard = 0;
    this.checkAdvance();
    while (this.pendingJump && guard++ < 30) {
      const j = this.pendingJump;
      this.pendingJump = null;
      if (j.next) this.advancePhase();
      else if (j.phase) {
        const idx = this.sc.phases.findIndex((p) => p.id === j.phase);
        if (idx >= 0) this.enterPhase(idx);
        else this.end();
      }
      this.checkAdvance();
    }
    if (this.pendingJump) {
      this.pendingJump = null;
      this.log('注意：フェーズの移動が多すぎるため止めました（分岐の設定を確認してください）', { gmOnly: true });
    }
    this.changed();
  }

  // -------------------------------------------------------------------
  // 台本（読み合わせ / ADV）
  // -------------------------------------------------------------------
  private blankScript(ph: Phase, groupId?: string): ScriptState {
    return { phaseId: ph.id, groupId, ip: 0, shown: [], pageStart: 0, bg: null, sprites: [], done: false, choice: null };
  }

  private initReadings(ph: Phase, line?: number) {
    if (!ph.readingGroups?.length || !this.players().length) return this.initScript(ph, this.blankScript(ph), line);
    const groups: Reading[] = [];
    const music: Record<string, string | null> = {};
    for (const m of this.players()) {
      const match = ph.readingGroups.find((g) => m.charId && g.characters?.includes(m.charId)) ??
        ph.readingGroups.find((g) => m.location && g.locations?.includes(m.location));
      const id = match?.id ?? '';
      let g = groups.find((r) => r.id === id);
      if (!g) {
        g = { id, name: match?.name ?? '共通台本', members: [], script: this.blankScript(ph, id) };
        groups.push(g);
      }
      g.members.push(m.id);
      if (match?.bgm !== undefined) music[m.id] = match.bgm;
    }
    this.d.readings = groups;
    this.d.groupBgm = music;
    for (const group of groups) {
      this.initScript(ph, group.script, line);
      if (this.pendingJump) break;
    }
    this.d.script = null;
  }

  private rememberReading() {
    if (!this.sc.meta.endRevealAll) return;
    const history = (this.d.readingHistory ??= []);
    for (const s of this.d.readings?.map((g) => g.script) ?? [this.d.script]) {
      if (!s?.shown.length) continue;
      // 再訪した会話は最新分を記録し、無限に増やさない。
      const previous = history.findIndex((h) => h.phase === s.phaseId && h.group === s.groupId);
      if (previous >= 0) history.splice(previous, 1);
      history.push({ phase: s.phaseId, group: s.groupId, shown: [...s.shown] });
    }
  }

  /** 台本の状態だけを、その人の会話に切り替えて同期的に処理する。 */
  private withReading<T>(group: Reading | undefined, fn: () => T): T {
    const groups = this.d.readings;
    if (!groups) return fn();
    const previous = this.d.script;
    this.d.script = group?.script ?? null;
    try { return fn(); }
    finally {
      // フェーズが変わった場合は、新しい台本を維持する。
      if (this.d.readings === groups) this.d.script = previous;
    }
  }

  withReadingFor<T>(m: Member, fn: () => T) {
    const groups = this.d.readings;
    const group = m.role === 'gm'
      ? groups?.find((g) => g.id === this.d.readingFocus?.[m.id]) ?? groups?.[0]
      : groups?.find((g) => g.members.includes(m.id));
    return this.withReading(group, fn);
  }

  focusReading(m: Member, groupId: string) {
    if (!this.isGm(m) || !this.d.readings?.some((g) => g.id === groupId)) throw new GameError('その会話には切り替えられません');
    (this.d.readingFocus ??= {})[m.id] = groupId;
    this.changed();
  }

  currentReading() {
    return this.d.readings?.find((g) => g.script === this.d.script);
  }

  readingPlayers() {
    const group = this.currentReading();
    return this.activePlayers().filter((m) => !group || group.members.includes(m.id));
  }

  private readingTargets(): string[] | 'all' {
    const group = this.currentReading();
    if (!group) return 'all';
    const gms = this.d.members.filter((m) => this.isGm(m) && (this.d.readingFocus?.[m.id] ?? this.d.readings?.[0]?.id) === group.id);
    return [...group.members, ...gms.map((m) => m.id)];
  }

  private groupReader(char?: string) {
    const m = this.memberOfChar(char);
    const group = this.currentReading();
    return m && (!group || group.members.includes(m.id)) ? m : undefined;
  }

  voteKey(id: string, script = this.d.script) {
    return script?.groupId !== undefined ? JSON.stringify([id, script.phaseId, script.groupId]) : id;
  }

  private initScript(ph: Phase, s: ScriptState, startLine?: number) {
    this.d.script = s;
    const prog = this.program(ph);
    if (startLine && startLine > 1) {
      let guard = 0;
      while (s.ip < prog.ops.length && guard++ < 100000) {
        const op = prog.ops[s.ip];
        if ((isDisplayOp(op) || op.k === 'choice' || op.k === 'vote') && op.line >= startLine) break;
        this.execOp(op, s, true);
        if (this.pendingJump) return;
      }
    }
    this.stepScript();
  }

  private stepScript() {
    const s = this.d.script;
    const ph = this.phase();
    if (!s || !ph || s.done) return;
    s.cursor = randomId();
    const prog = this.program(ph);
    s.waitUntil = undefined;
    let guard = 0;
    while (s.ip < prog.ops.length) {
      if (guard++ > 20000) {
        this.log('注意：台本が無限ループしています', { gmOnly: true });
        break;
      }
      const op = prog.ops[s.ip];
      if (isDisplayOp(op)) {
        this.showLine(op, s);
        s.shown.push(s.ip);
        s.ip++;
        if (s.shown.length > 600) {
          const cut = s.shown.length - 600;
          s.shown.splice(0, cut);
          s.pageStart = Math.max(0, s.pageStart - cut);
          s.back = [];
        }
        return;
      }
      if (op.k === 'vote') {
        s.ip++;
        const ref = findVote(this.sc, op.id);
        if (!ref) continue;
        this.scriptSideEffect = true;
        s.back = [];
        s.voteId = ref.id;
        this.d.votes[this.voteKey(ref.id)] = voteState(ref.vote);
        if (this.d.mode === 'gmless') {
          const poll = currentPoll(this);
          if (poll && !electorate(this, poll).length) {
            this.closeVote(poll, false, true);
            s.voteId = undefined;
            continue;
          }
        }
        return;
      }
      if (op.k === 'choice') {
        s.choice = { ip: s.ip, votes: {} };
        return;
      }
      this.execOp(op, s, false);
      if (this.pendingJump) return;
    }
    s.done = true;
  }

  /** 1行出す時：話したキャラの立ち絵・<進行担当一時> */
  private showLine(op: DisplayOp, s: ScriptState) {
    s.ctrlLine = s.ctrlTemp;
    s.ctrlTemp = undefined;
    if (op.k === 'say' && op.char) this.speakerSprite(s, op.char, op.expr);
  }

  /** セリフを言ったキャラの立ち絵（自動で出す設定・表情） */
  private speakerSprite(s: ScriptState, charId: string, expr?: string) {
    const ch = this.appearance(charId);
    if (!ch) return;
    const exprAsset = expr ? ch.sprites?.find((x) => normalizeName(x.name) === normalizeName(expr))?.asset : undefined;
    const cur = s.sprites.find((x) => x.char === charId);
    const now = s.shown.length + 1;
    if (cur) {
      if (exprAsset) cur.asset = exprAsset;
      cur.last = now;
      return;
    }
    if (!this.sc.look.autoSprite) return;
    if (!ch.portrait && !ch.speakingImage && !ch.idleImage && !exprAsset && !ch.sprites?.length) return;
    this.addAutoSprite(s, { char: charId, asset: exprAsset, pos: 'auto', last: now });
  }

  private addAutoSprite(s: ScriptState, sp: SpriteState) {
    const max = Math.min(8, Math.max(1, Math.round(this.sc.look.maxSprites ?? 4)));
    s.sprites = s.sprites.filter((x) => x.char !== sp.char);
    const autos = () => s.sprites.filter((x) => x.pos === 'auto');
    while (autos().length >= max) {
      const oldest = autos().reduce((a, b) => ((a.last ?? 0) <= (b.last ?? 0) ? a : b));
      s.sprites = s.sprites.filter((x) => x !== oldest);
    }
    s.sprites.push(sp);
  }

  /** 次に出る行（カットインの {キャラ名} {セリフ} に使う） */
  private nextLineOp(s: ScriptState): DisplayOp | undefined {
    const ph = this.phase();
    if (!ph) return undefined;
    const ops = this.program(ph).ops;
    for (let i = s.ip; i < ops.length && i < s.ip + 50; i++) {
      const op = ops[i];
      if (isDisplayOp(op)) return op;
      if (op.k === 'choice' || op.k === 'vote' || op.k === 'jmp' || op.k === 'jmpIfNot') return undefined;
    }
    return undefined;
  }

  private execOp(op: ScriptOp, s: ScriptState, silent: boolean) {
    switch (op.k) {
      case 'say':
        if (silent && op.char) this.speakerSprite(s, op.char, op.expr);
        s.ip++;
        return;
      case 'narr':
      case 'heading':
      case 'stop':
      case 'choice':
      case 'vote':
        s.ip++;
        return;
      case 'page':
        s.pageStart = s.shown.length;
        s.ip++;
        return;
      case 'bg':
        s.bg = op.asset;
        s.ip++;
        return;
      case 'bgm':
        this.d.bgm = op.asset;
        this.d.groupBgm = undefined;
        s.ip++;
        return;
      case 'se':
        if (!silent) {
          const url = this.mediaUrl(op.asset);
          if (url) this.hooks.fx(this, this.readingTargets(), {
            kind: 'se', url, key: op.asset, wait: op.wait, voice: op.voice,
            step: Math.min(600, s.shown.length + 1), cursor: s.cursor, settings: this.audioSettings(op.asset),
          });
        }
        s.ip++;
        return;
      case 'sestop':
        if (!silent) this.hooks.fx(this, this.readingTargets(), { kind: 'sestop', key: op.asset });
        s.ip++;
        return;
      case 'show':
        if (op.pos === 'auto') {
          const cur = s.sprites.find((x) => x.char === op.char);
          if (cur) {
            if (op.asset) cur.asset = op.asset;
          } else this.addAutoSprite(s, { char: op.char, asset: op.asset, pos: 'auto', last: s.shown.length });
        } else {
          s.sprites = s.sprites.filter((x) => x.char !== op.char && x.pos !== op.pos);
          s.sprites.push({ char: op.char, asset: op.asset, pos: op.pos });
        }
        s.ip++;
        return;
      case 'hide':
        s.sprites = op.char === '*' ? [] : s.sprites.filter((x) => x.char !== op.char);
        if (op.char === '*') s.talk = undefined;
        s.ip++;
        return;
      case 'talk': {
        let t = new Set(s.talk ?? []);
        if (op.chars === '*') t = op.on ? new Set(['*']) : new Set();
        else for (const c of op.chars) op.on ? t.add(c) : t.delete(c);
        s.talk = t.size ? [...t] : undefined;
        s.ip++;
        return;
      }
      case 'img': {
        const imgs = (s.images ??= []);
        if (!imgs.some((x) => x.asset === op.asset)) imgs.push({ asset: op.asset, x: op.x, y: op.y, scale: op.scale });
        s.ip++;
        return;
      }
      case 'imgOff':
        s.images = (s.images ?? []).filter((x) => x.asset !== op.asset);
        if (!s.images.length) s.images = undefined;
        s.ip++;
        return;
      case 'full':
        s.full = op.asset ?? undefined;
        s.ip++;
        return;
      case 'still':
        s.still = op.asset ? { asset: op.asset, fade: op.fade } : undefined;
        s.ip++;
        return;
      case 'wait':
        if (!silent) s.waitUntil = Date.now() + op.seconds * 1000;
        s.ip++;
        return;
      case 'ctrl':
        if (op.temp) s.ctrlTemp = op.who;
        else s.ctrl = op.who === 'default' ? undefined : op.who;
        s.ip++;
        return;
      case 'cue': {
        s.ip++;
        if (silent) return;
        const ph = this.phase();
        const t = ph?.triggers?.find((x) => normalizeName(x.name) === normalizeName(op.name));
        // 台本の合図はフェーズに入るたびに1回だけ（読み直し・戻るでは動かない）
        if (t && !(this.d.fired ?? []).includes(t.id)) {
          this.scriptSideEffect = true;
          this.fireTrigger(t);
        }
        return;
      }
      case 'cutin': {
        s.ip++;
        if (silent) return;
        const next = this.nextLineOp(s);
        const speaker = next?.k === 'say' ? { name: this.appearance(next.char)?.name ?? next.name, text: next.text.replace(/^[「『]|[」』]$/g, '') } : undefined;
        this.showCutin(op.name, op.text, {}, 'all', speaker);
        return;
      }
      case 'act': {
        s.ip++;
        const d = op.action.do;
        if (silent && (d === 'show' || d === 'se' || d === 'discord' || d === 'goto' || d === 'next' || d === 'cutin')) return;
        if (d !== 'se' && d !== 'show' && d !== 'cutin') this.scriptSideEffect = true;
        this.runAction(op.action, {});
        return;
      }
      case 'jmpIfNot':
        s.ip = this.evalCond(op.cond, {}) ? s.ip + 1 : op.to;
        return;
      case 'jmp':
        s.ip = op.to;
        return;
      case 'reader':
        s.reader = op.who === 'default' ? undefined : op.who;
        s.ip++;
        return;
    }
  }

  currentLineOp(): ScriptOp | undefined {
    const s = this.d.script;
    const ph = this.phase();
    if (!s || !ph || !s.shown.length) return undefined;
    return this.program(ph).ops[s.shown[s.shown.length - 1]];
  }

  currentReader(): { kind: 'char' | 'narrator'; charId?: string; memberId?: string; name: string; anyone?: boolean; gm?: boolean } | undefined {
    const s = this.d.script;
    const ph = this.phase();
    if (!s || !ph || s.done || s.choice || s.voteId) return undefined;
    const op = this.currentLineOp();
    if (!op) return undefined;
    // <進行担当:…>：決めたキャラのPLが全部の行を進める（その人がいる時）
    const ctrl = s.ctrlLine ?? s.ctrl;
    const ctrlMem = ctrl ? this.groupReader(ctrl) : undefined;
    if (ctrl && ctrlMem) {
      const speaking = op.k === 'say' && op.char === ctrl;
      return { kind: speaking ? 'char' : 'narrator', charId: op.k === 'say' ? op.char : undefined, memberId: ctrlMem.id, name: op.k === 'say' ? op.name : 'ナレーション' };
    }
    const ch = op.k === 'say' ? this.character(op.char) : undefined;
    if (op.k === 'say' && op.char && ch?.playable) {
      // キャラのセリフは、そのキャラのPLが進める
      const mem = this.groupReader(op.char);
      return { kind: 'char', charId: op.char, memberId: mem?.id, name: op.name };
    }
    // 地の文・NPCのセリフは、作者が決めた人
    const base = { kind: 'narrator' as const, charId: op.k === 'say' ? op.char : undefined, name: op.k === 'say' ? op.name : 'ナレーション' };
    // NPCごとに読むPLが決まっていれば、その人（GMがいる部屋ではGM）
    if (ch && !ch.playable && ch.reader && (this.d.mode === 'gmless' || ch.gmPriority === false) && !s.reader) {
      const mem = this.groupReader(ch.reader);
      if (mem) return { ...base, memberId: mem.id };
    }
    const n = this.narratorOf(ph);
    if (n.mode === 'char') {
      const mem = this.groupReader(n.charId);
      return { ...base, memberId: mem?.id, anyone: !mem };
    }
    return n.mode === 'anyone' ? { ...base, anyone: true } : { ...base, gm: true };
  }

  canAdvanceLine(m: Member): boolean {
    if (this.d.script?.voteId) return false;
    const ph = this.phase();
    if (!ph || m.role === 'spectator') return false;
    if (m.role === 'gm') return true; // GMはいつでも進められる（GMレスに進行役はいない）
    const reader = this.currentReader();
    if (!reader) return m.role === 'player';
    if (reader.memberId) return reader.memberId === m.id;
    if (reader.kind === 'char' || reader.anyone) return m.role === 'player';
    return false;
  }

  advance(m: Member, step?: number, cursor?: string) {
    const ph = this.phase();
    if (!ph || this.d.status !== 'playing') throw new GameError('今は進められません');
    const s = this.d.script;
    // 遅れて届いたボイス終了通知で別の会話や次のフェーズを飛ばさない。
    if (cursor != null && s?.cursor !== cursor) return;
    if (step != null && (!s || s.done || step !== s.shown.length)) return;
    if (ph.kind === 'script' && s && !s.done) {
      if (s.choice) throw new GameError('選択肢を選んでください');
      if (s.voteId) throw new GameError('投票の終了を待ってください');
      if (!this.canAdvanceLine(m)) throw new GameError('今はあなたの番ではありません');
      if (s.waitUntil && Date.now() < s.waitUntil - 300 && m.role !== 'gm') throw new GameError('少し待ってから進めてください');
      const snap = { by: m.id, ip: s.ip, shownLen: s.shown.length, bgm: this.d.bgm, look: snapshotLook(s) };
      this.scriptSideEffect = false;
      this.stepScript();
      if (this.d.script === s) s.back = this.scriptSideEffect || this.pendingJump ? [] : [...(s.back ?? []), snap].slice(-10);
    } else {
      if (m.role !== 'gm') throw new GameError('次のフェーズに進められるのはGMだけです');
      this.pendingJump = { next: true };
    }
    this.settle();
  }

  /** いま「戻る」を押せるか：最後に「次へ」を押した人とGM */
  canGoBack(m: Member): boolean {
    const s = this.d.script;
    const last = s?.back?.[s.back.length - 1];
    if (!s || !last || this.d.status !== 'playing' || this.phase()?.kind !== 'script') return false;
    return m.role === 'gm' || last.by === m.id;
  }

  /** 読み合わせを1行戻す（間違えて「次へ」を押した時） */
  back(m: Member) {
    const s = this.d.script;
    if (!s || this.d.status !== 'playing' || this.phase()?.kind !== 'script') throw new GameError('今は戻れません');
    const last = s.back?.[s.back.length - 1];
    if (!last) throw new GameError('これ以上戻れません');
    if (!this.canGoBack(m)) throw new GameError('戻せるのは、最後に「次へ」を押した人だけです');
    s.back!.pop();
    s.ip = last.ip;
    s.cursor = randomId();
    s.shown = s.shown.slice(0, last.shownLen);
    // 以前の形で保存された「戻る」にも対応する
    const legacy = last as unknown as Partial<ScriptLook>;
    restoreLook(s, last.look ?? { pageStart: legacy.pageStart ?? s.pageStart, bg: legacy.bg ?? null, sprites: legacy.sprites ?? [], reader: legacy.reader });
    s.done = false;
    s.choice = null;
    s.waitUntil = undefined;
    this.d.bgm = last.bgm;
    this.settle();
  }

  choiceOp(): Extract<ScriptOp, { k: 'choice' }> | undefined {
    const s = this.d.script;
    const ph = this.phase();
    if (!s?.choice || !ph) return undefined;
    const op = this.program(ph).ops[s.choice.ip];
    return op?.k === 'choice' ? op : undefined;
  }

  canChoose(m: Member): boolean {
    const op = this.choiceOp();
    if (!op || m.role === 'spectator') return false;
    if (this.canControl(m)) return true;
    switch (op.who.mode) {
      case 'gm':
        return this.d.mode === 'gmless' && m.role === 'player';
      case 'char': {
        const mem = this.groupReader(op.who.char);
        return mem ? mem.id === m.id : m.role === 'player';
      }
      default:
        return m.role === 'player';
    }
  }

  choose(m: Member, index: number) {
    const s = this.d.script;
    const op = this.choiceOp();
    if (!s?.choice || !op) throw new GameError('今は選択肢がありません');
    if (!Number.isInteger(index) || index < 0 || index >= op.options.length) throw new GameError('その選択肢はありません');
    if (!this.canChoose(m)) throw new GameError('この選択肢を選ぶのはあなたではありません');
    if (op.who.mode === 'vote' && m.role === 'player') {
      s.choice.votes[this.voterKey(m)] = index;
      const voters = this.readingPlayers();
      if (voters.length && voters.every((p) => s.choice!.votes[this.voterKey(p)] !== undefined)) {
        const counts = op.options.map((_, i) => Object.values(s.choice!.votes).filter((v) => v === i).length);
        const max = Math.max(...counts);
        const top = counts.map((c, i) => (c === max ? i : -1)).filter((i) => i >= 0);
        const pick = top[Math.floor(Math.random() * top.length)];
        this.applyChoice(op, pick, undefined, top.length > 1 ? '（同票のためランダム）' : '');
      }
    } else {
      this.applyChoice(op, index, m);
    }
    this.settle();
  }

  private applyChoice(op: Extract<ScriptOp, { k: 'choice' }>, index: number, by?: Member, note = '') {
    const s = this.d.script!;
    const opt = op.options[index];
    s.ip = s.choice!.ip + 1;
    s.choice = null;
    s.back = [];
    const who = by ? `${this.displayName(by)}が` : 'みんなで';
    this.log(`${who}「${opt.label}」を選びました${note}`, { to: this.currentReading()?.members });
    if (!this.currentReading()) this.system(`${who}「${opt.label}」を選びました${note}`);
    this.runActions(opt.actions, { actorChar: by?.charId, actorMember: by?.id });
    if (this.pendingJump) return;
    if (opt.jump !== undefined) s.ip = opt.jump;
    this.stepScript();
  }

  // -------------------------------------------------------------------
  // キャラ選択・準備完了
  // -------------------------------------------------------------------
  canChooseCharacterNow() {
    return this.d.status === 'lobby' || (this.d.status === 'playing' && this.phase()?.kind === 'charSelect');
  }

  chooseChar(m: Member, charId: string | null) {
    if (m.role !== 'player') throw new GameError('キャラクターを選べるのはプレイヤーだけです');
    if (!this.canChooseCharacterNow()) throw new GameError('今はキャラクターを変更できません');
    if (charId) {
      const ch = this.character(charId);
      if (!ch || !ch.playable) throw new GameError('そのキャラクターは選べません');
      const taken = this.memberOfChar(charId);
      if (taken && taken.id !== m.id) throw new GameError(`${ch.name}はすでに${taken.name}さんが選んでいます`);
      m.charId = charId;
      this.log(`配役：${m.name} → ${ch.name}`);
    } else {
      m.charId = undefined;
    }
    this.hooks.discord(this, { type: 'members' });
    this.settle();
  }

  gmAssign(by: Member, memberId: string, charId: string | null) {
    if (!this.canControl(by)) throw new GameError('GMだけが操作できます');
    if (!this.isGm(by) && !this.canChooseCharacterNow()) throw new GameError('今は配役を変更できません');
    const m = this.member(memberId);
    if (!m) throw new GameError('参加者が見つかりません');
    if (charId) {
      const ch = this.character(charId);
      if (!ch || !ch.playable) throw new GameError('そのキャラクターは選べません');
      const other = this.memberOfChar(charId);
      if (other && other.id !== m.id) other.charId = undefined;
      if (m.role !== 'player') m.role = 'player';
      m.charId = charId;
      this.log(`配役：${m.name} → ${ch.name}`);
    } else m.charId = undefined;
    this.hooks.discord(this, { type: 'members' });
    this.settle();
  }

  randomAssign(by: Member) {
    if (!this.canControl(by)) throw new GameError('GMだけが操作できます');
    if (!this.isGm(by) && !this.canChooseCharacterNow()) throw new GameError('今は配役を変更できません');
    const chars = this.sc.characters.filter((c) => c.playable).map((c) => c.id);
    const ps = this.players();
    for (let i = chars.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    ps.forEach((p, i) => (p.charId = chars[i]));
    this.hooks.discord(this, { type: 'members' });
    this.settle();
  }

  setReady(m: Member, value: boolean) {
    if (m.role !== 'player') throw new GameError('準備完了はプレイヤーだけが押せます');
    if (this.d.status !== 'playing') throw new GameError('今は押せません');
    m.ready = !!value;
    this.settle();
  }

  gmRole(by: Member, memberId: string, role: Role) {
    if (!this.canControl(by)) throw new GameError('GMだけが操作できます');
    if (role === 'gm' && !this.isGm(by)) throw new GameError('GMを任命できるのはGMだけです');
    const m = this.member(memberId);
    if (!m) throw new GameError('参加者が見つかりません');
    if (m.id === by.id && role !== by.role && this.d.members.filter((x) => this.canControl(x)).length <= 1)
      throw new GameError('GMが一人もいなくなってしまいます');
    m.role = role;
    if (role !== 'player') m.charId = undefined;
    this.hooks.discord(this, { type: 'members' });
    this.settle();
  }

  kick(by: Member, memberId: string) {
    if (!this.canControl(by)) throw new GameError('GMだけが操作できます');
    const m = this.member(memberId);
    if (!m) throw new GameError('参加者が見つかりません');
    if (m.id === by.id) throw new GameError('自分は退出させられません');
    this.hooks.fx(this, [m.id], { kind: 'kicked' });
    this.d.members = this.d.members.filter((x) => x.id !== memberId);
    this.log(`${m.name} が退出しました`);
    this.hooks.discord(this, { type: 'members' });
    this.settle();
  }

  // -------------------------------------------------------------------
  // 投票
  // -------------------------------------------------------------------
  castVote(m: Member, option: string | string[], input: { id?: string; round?: number; draft?: boolean } = {}) {
    const poll = currentPoll(this);
    if (!poll || this.d.status !== 'playing') throw new GameError('今は投票できません');
    const { state, vote } = poll;
    if ((input.id && input.id !== poll.id) || (input.round != null && input.round !== (state.round ?? 0)))
      throw new GameError('別の投票に切り替わりました');
    if (state.closed || (state.deadline && state.deadline <= Date.now())) throw new GameError('投票は締め切られました');
    const key = this.voterKey(m);
    const ids = choices(option).map((id) => vote.options === 'free' ? id.trim() : id);
    const error = ballotError(this, poll, m, ids, input.draft);
    if (error) throw new GameError(error);
    if (input.draft) {
      (state.drafts ??= {})[key] = ids;
      this.changed();
      return;
    }
    if (state.drafts) delete state.drafts[key];
    state.ballots[key] = ids;
    const voters = electorate(this, poll);
    if ((vote.autoAdvance !== false || this.d.mode === 'gmless') && voters.length && voters.every((p) => Object.hasOwn(state.ballots, this.voterKey(p))))
      this.closeVote(poll);
    this.settle();
  }

  private closeVote(poll: Poll, timeout = false, force = false) {
    const { state } = poll;
    if (state.closed && (!force || state.result !== undefined)) return;
    if (timeout) commitDrafts(this, poll);
    if (state.tie) {
      state.result = state.tie[Math.floor(Math.random() * state.tie.length)];
      state.tie = undefined;
    } else {
      const next = decide(this, poll, force);
      if (next !== state) {
        this.d.votes[this.voteKey(poll.id)] = next;
        return;
      }
    }
    if (state.result !== undefined) this.finishVote(poll, force);
  }

  private finishVote(poll: Poll, force = false) {
    const { vote, state } = poll;
    applyRules(this, poll);
    const label = candidates(this, poll).find((o) => o.id === state.result)?.label ?? '決まりませんでした';
    const restricted = concealed(this, vote);
    const message = `投票結果：${label}`;
    const reading = this.currentReading();
    this.log(message, { gmOnly: restricted, to: restricted ? undefined : reading?.members });
    if (!restricted) {
      if (!reading) this.system(message);
      if (!reading && vote.options !== 'free') this.hooks.discord(this, { type: 'message', text: `🗳️ 投票結果：**${label}**` });
      if (vote.resultCutin) this.showCutin(vote.resultCutin, vote.options === 'free' ? displayAnswer(label) : label, {}, 'all');
    }
    if (force) return;
    const s = this.d.script;
    const ph = this.phase();
    const index = (this.d.voteIndex ?? 0) + 1;
    const next = ph?.kind === 'vote' && phaseVotes(this.sc, ph)[index];
    if (!vote.resultCutin && !restricted && (s?.voteId || next || ph?.advance === 'auto')) this.toast(this.readingTargets(), message);
    if (s?.voteId) {
      s.voteId = undefined;
      s.back = [];
      this.stepScript();
    } else if (next) {
      this.d.voteIndex = index;
      this.d.votes[next.id] = voteState(next.vote);
    }
  }

  gmVote(by: Member, op: 'close' | 'reopen' | 'decide', option?: string) {
    if (!this.isGm(by)) throw new GameError('GMだけが操作できます');
    const poll = currentPoll(this);
    if (!poll || this.d.status !== 'playing') throw new GameError('投票中ではありません');
    const { state, vote } = poll;
    if (op === 'close') this.closeVote(poll);
    else if (op === 'reopen') {
      undoRules(this, state);
      this.d.votes[this.voteKey(poll.id)] = voteState(vote);
      for (const p of this.players()) p.ready = false;
    } else {
      if (!option || !candidates(this, poll).some((o) => o.id === option) || (state.tie && !state.tie.includes(option)))
        throw new GameError('その候補は選べません');
      undoRules(this, state);
      state.closed = true;
      state.deadline = undefined;
      state.drafts = undefined;
      state.result = option;
      state.tie = undefined;
      this.finishVote(poll);
    }
    this.settle();
  }

  // -------------------------------------------------------------------
  // 画面のボタン
  // -------------------------------------------------------------------
  // -------------------------------------------------------------------
  // 場所（ADVの部屋の移動）
  // -------------------------------------------------------------------
  locations(): Location[] {
    return this.sc.locations ?? [];
  }

  /** このフェーズで行ける場所（条件は見ない） */
  allowedLocations(ph: Phase | undefined = this.phase()): Location[] {
    const locs = this.locations();
    const list = ph?.explore?.locations ?? [];
    return list.length ? locs.filter((l) => list.includes(l.id)) : locs;
  }

  /** その人が移動メニューから行ける場所 */
  movableLocations(m: Member): Location[] {
    const all = this.allowedLocations();
    if (m.role === 'gm') return all;
    return all.filter((l) => !l.hidden && this.permittedLocation(m, l));
  }

  private permittedLocation(m: Member, loc: Location) {
    if (m.role === 'gm') return true;
    if (loc.allowedCharacterIds?.length && (!m.charId || !loc.allowedCharacterIds.includes(m.charId))) return false;
    return this.evalCond(loc.showIf, { actorChar: m.charId, actorMember: m.id });
  }

  locationFull(m: Member, loc: Location) {
    return !!loc.capacity && m.role === 'player' && m.location !== loc.id
      && this.players().filter((p) => p.location === loc.id).length >= loc.capacity;
  }

  /** その人が今いる場所（まだ決まっていなければフェーズの最初の場所） */
  locationOf(m: Member | undefined): Location | undefined {
    const locs = this.locations();
    const cur = m?.location ? locs.find((l) => l.id === m.location) : undefined;
    if (cur) return m?.role === 'player' && cur.allowedCharacterIds?.length && !cur.allowedCharacterIds.includes(m.charId ?? '') ? undefined : cur;
    const ph = this.phase();
    if (ph?.kind !== 'explore') return undefined;
    if (m?.role === 'player') return undefined;
    return (ph.explore?.start && locs.find((l) => l.id === ph.explore!.start)) || this.allowedLocations(ph)[0];
  }

  /** その人が今見ている画面（探索フェーズなら今いる場所の画面）と、押した記録のキー */
  screenFor(v: Viewer): { key: string; screen: Screen; location?: Location } | undefined {
    const ph = this.phase();
    if (!ph) return undefined;
    if (ph.kind === 'explore') {
      const loc = this.locationOf(this.member(v.memberId));
      return loc ? { key: `loc:${loc.id}`, screen: loc.screen, location: loc } : undefined;
    }
    const { key, screen } = phaseScreen(this.sc,ph);
    return screen ? { key, screen } : undefined;
  }

  canMoveCard(m: Member, screen: Screen, el: ScreenElement) {
    if (this.d.status !== 'playing' || this.d.pause || this.d.gate || !screen.moveCards || !movableElement(el)) return false;
    if (m.role !== 'gm' && (m.role !== 'player' || !m.charId)) return false;
    if (!this.member(m.id)) return false;
    const v = this.viewerOf(m);
    return this.elementVisible(el, v) && this.elementEnabled(el, v);
  }

  cardPosition(screen: string, el: ScreenElement) {
    return this.d.cardPositions?.[JSON.stringify([screen, el.id])] ?? el;
  }

  moveCard(m: Member, screen: string, id: string, x: number, y: number) {
    const sf = this.screenFor(this.viewerOf(m));
    const el = sf?.screen.elements.find(e => e.id === id);
    if (!sf || sf.key !== screen || !el || !this.canMoveCard(m, sf.screen, el))
      throw new GameError('この要素は動かせません');
    if (![x,y].every(n => Number.isFinite(n) && n >= 0 && n <= 100)) throw new GameError('位置が不正です');
    const point = boardPoint(el, x, y, sf.screen.gridSize);
    const before = this.cardPosition(screen, el);
    if (point.x === before.x && point.y === before.y) return;
    (this.d.cardPositions ??= {})[JSON.stringify([screen, id])] = point;
    this.changed();
  }

  moveMembers(targets: Member[], locId: string) {
    const loc = this.locations().find((l) => l.id === locId);
    if (!loc) return;
    const moved: Member[] = [];
    const from = new Map<string, string | undefined>();
    for (const m of targets) {
      if (m.location === locId) continue;
      if (!this.permittedLocation(m, loc) || this.locationFull(m, loc)) {
        this.toast([m.id], 'この場所には入れません', 'error');
        continue;
      }
      from.set(m.id, m.location);
      m.location = locId;
      moved.push(m);
    }
    if (!moved.length) return;
    this.log(moved.length === 1 ? `${this.displayName(moved[0])}が「${loc.name}」へ移動しました` : `${moved.length}人が「${loc.name}」へ移動しました`);
    this.hooks.discord(this, { type: 'moved', moves: moved.map((m) => ({ memberId: m.id, location: locId, from: from.get(m.id) })) });
    if (loc.onEnter?.length) {
      for (const m of moved) {
        this.runActions(loc.onEnter, { actorChar: m.charId, actorMember: m.id });
        if (this.pendingJump) break;
      }
    }
  }

  private placeForExplore(ph: Phase) {
    const allowed = this.allowedLocations(ph);
    const start = allowed.find((l) => l.id === ph.explore?.start);
    const players = this.players();
    // 個別の初期位置を優先。全員の行き先を先に決めて、入れ替わりで一時的に満室扱いになるのを防ぐ。
    const slots = new Map<string, number>();
    const moved: { memberId: string; location: string; from?: string }[] = [];
    const assigned = players.map((m) => ({
      m, first: allowed.find((l) => m.charId && l.initialCharacterIds?.includes(m.charId)),
    })).sort((a, b) => Number(!!b.first) - Number(!!a.first));
    for (const { m, first } of assigned) {
      const preferred = start ?? allowed.find((l) => l.id === m.location);
      const dest = [first, preferred, ...allowed.filter((l) => !l.hidden)].find((l) =>
        l && this.permittedLocation(m, l) && (slots.get(l.id) ?? 0) < (l.capacity ?? Infinity));
      if (!dest) {
        m.location = undefined;
        this.toast([m.id], '入れる場所がありません。空くまでお待ちください。', 'error');
        continue;
      }
      slots.set(dest.id, (slots.get(dest.id) ?? 0) + 1);
      if (m.location === dest.id) continue;
      moved.push({ memberId: m.id, location: dest.id, from: m.location });
      m.location = dest.id;
    }
    if (moved.length) this.hooks.discord(this, { type: 'moved', moves: moved, placed: true });
    for (const mv of moved) {
      const m = this.member(mv.memberId)!;
      if (m.location !== mv.location) continue;
      this.runActions(allowed.find((l) => l.id === m.location)?.onEnter, { actorChar: m.charId, actorMember: m.id });
      if (this.pendingJump) break;
    }
  }

  /** プレイヤーが移動メニューから移動する */
  move(m: Member, locId: string) {
    const ph = this.phase();
    if (!ph || ph.kind !== 'explore' || this.d.status !== 'playing') throw new GameError('今は移動できません');
    const loc = this.movableLocations(m).find((l) => l.id === locId);
    if (!loc) throw new GameError('そこへは移動できません');
    if (this.locationFull(m, loc)) throw new GameError('今は満員です');
    this.moveMembers([m], locId);
    this.settle();
  }

  elementVisible(el: ScreenElement, v: Viewer, strict = false, screenKey?: string): boolean {
    if (el.type === 'item' && el.item && this.sc.items.find((it) => it.id === el.item)?.takeOut && this.d.items[el.item]?.acquired?.length) return false;
    if (v.role === 'gm' && !strict) return true;
    if (el.visibleTo?.length) {
      if (v.role === 'gm') {
        if (!el.visibleTo.includes('gm')) return false;
      } else if (v.role === 'spectator') {
        if (!el.visibleTo.includes('spectator')) return false;
      } else if (!v.charId || !el.visibleTo.includes(v.charId)) return false;
    }
    if (el.showIf && !this.evalCond(el.showIf, { actorChar: v.charId, actorMember: v.memberId })) return false;
    if (el.hideWhenDone) {
      const key = screenKey ?? this.screenFor(v)?.key;
      if (key && this.elementState(key, el, v).done) return false;
    }
    return true;
  }

  elementEnabled(el: ScreenElement, v: Viewer) {
    return !el.enableIf || this.evalCond(el.enableIf, { actorChar: v.charId, actorMember: v.memberId });
  }

  /** 全フェーズ共通の画面（作者が作っていなければ最初の配置） */
  hudScreen(): Screen {
    return this.sc.hud ?? defaultHud();
  }

  isClickable(el: ScreenElement) {
    if (el.type === 'item' && el.inspect && el.item) return true;
    if (el.type === 'system' || el.type === 'status') return false; // パネルはブラウザ内で開く
    return el.type === 'input' || el.type === 'button' || el.type === 'panel' || !!el.onClick?.length || !!el.gives?.length;
  }

  private lastAnswerAt = new Map<string, number>();

  /** 解答入力：正解なら「押した時の処理」、不正解なら「不正解の時の処理」 */
  answer(m: Member, elementId: string, text: string, hud = false) {
    const ph = this.phase();
    if (!ph || this.d.status !== 'playing') throw new GameError('今は解答できません');
    if (m.role === 'spectator') throw new GameError('観戦中は解答できません');
    const viewer = this.viewerOf(m);
    const sf = hud ? { key: 'hud', screen: this.hudScreen() } : this.screenFor(viewer);
    const el = sf?.screen.elements.find((e) => e.id === elementId && e.type === 'input');
    if (!sf || !el) throw new GameError('解答欄が見つかりません');
    if (!this.elementVisible(el, viewer, false, sf.key) || !this.elementEnabled(el, viewer)) throw new GameError('今は解答できません');
    if (this.elementState(sf.key, el, viewer).done) throw new GameError('もう解かれています');
    const now = Date.now();
    const last = this.lastAnswerAt.get(m.id) ?? 0;
    if (now - last < 1500) throw new GameError('少し待ってから答えてください');
    this.lastAnswerAt.set(m.id, now);
    const given = normalizeAnswer(text);
    if (!given) throw new GameError('答えを入力してください');
    const match = (a: string) => normalizeAnswer(a) === given;
    const group = el.answerGroups?.find(g => g.answers.some(match));
    const correct = !!group || (el.answers ?? []).some(match);
    const ctx: Ctx = { actorChar: m.charId, actorMember: m.id };
    const label = el.name || el.label || '謎';
    if (correct) {
      (this.d.clicks[`${sf.key}:${el.id}`] ??= []).push(m.charId ?? m.id);
      this.log(`正解：${this.displayName(m)}が「${label}」に正解しました`);
      this.toast('all', `正解！（${this.displayName(m)}）`, 'success');
      this.runActions(group?.actions ?? el.onClick ?? [], ctx);
    } else {
      this.log(`不正解：${this.displayName(m)}「${String(text).trim().slice(0, 30)}」（${label}）`);
      this.toast([m.id], 'ちがうようだ……', 'error');
      this.runActions(el.onWrong ?? [], ctx);
    }
    this.settle();
    return { correct };
  }

  ownsItem(itemId: string, charId?: string) {
    const st = this.d.items[itemId];
    return !!charId && !!st && (st.holder === charId || !!st.holders?.includes(charId));
  }

  isItemFree(itemId: string, charId?: string) {
    const st = this.d.items[itemId];
    const item = this.sc.items.find((i) => i.id === itemId);
    if (!item || !st || st.public) return false;
    if (item.takeOut || item.exclusive !== false) return !st.holder && !st.acquired?.length;
    return !this.ownsItem(itemId, charId) && !st.acquired?.includes(charId ?? '');
  }

  private deck(el: ScreenElement) {
    return el.inspect && el.type === 'item' && el.item ? [el.item] : el.gives ?? [];
  }

  elementState(key: string, el: ScreenElement, v: Viewer): { done: boolean; reason?: string; remaining?: number } {
    const clicks = this.d.clicks[`${key}:${el.id}`] ?? [];
    const who = v.charId ?? v.memberId;
    let remaining: number | undefined;
    const rules = deckRules(el);
    const deck = rules ? (this.d.decks?.[`${key}:${el.id}`] ?? []).map(c => c.id) : this.deck(el);
    if (rules || deck.length) {
      remaining = deck.filter((id) => this.isItemFree(id, v.charId)).length;
      if (remaining === 0) return { done: true, reason: 'もう何も見つからない', remaining };
    }
    if (rules?.limit && clicks.filter(c => c === who).length >= rules.limit)
      return { done: true, reason: 'この山札から引ける枚数に達しました', remaining };
    if (el.once === 'global' && clicks.length) return { done: true, reason: 'すでに調べられています', remaining };
    if (el.once === 'perChar' && clicks.includes(who)) return { done: true, reason: 'すでに調べました', remaining };
    return { done: false, remaining };
  }

  /** 画面用と実行時で同じ条件を調べる。残高・カード・使用回数は成功するまで変更しない。 */
  inspectCost(el: ScreenElement, m: Member, selected?: Item) {
    const id = !selected && this.deck(el).find((key) => this.isItemFree(key, m.charId));
    const card = selected ?? (id ? this.sc.items.find((it) => it.id === id) : undefined);
    const costs = new Map<string, number>();
    if (el.cost && el.cost.amount > 0) costs.set(el.cost.var, el.cost.amount);
    if (card?.acquireCost) {
      const { flagId, amount } = card.acquireCost;
      costs.set(flagId, (costs.get(flagId) ?? 0) + amount);
    }
    const reject = (reason: string) => ({ card, costs, reason });
    if (card) {
      if (!m.charId) return reject('キャラクターが決まっていないため調べられません');
      if (!this.evalCond(card.acquireCondition, { actorChar: m.charId, actorMember: m.id }))
        return reject(this.renderText(card.lockedMessage || '今はまだ調べられません', this.viewerOf(m)));
      if (!card.takeOut && card.revealMode === 'target' && !this.character(card.targetId)?.playable)
        return reject('見せる相手が設定されていません');
    }
    for (const [key, amount] of costs) {
      const variable = this.sc.variables.find((x) => x.id === key);
      if (!variable || variable.type !== 'number' || (card?.acquireCost?.flagId === key && !variable.perCharacter))
        return reject('調査に使う数値の設定を確認してください');
      if (variable.perCharacter && !m.charId) return reject('キャラクターが決まっていません');
      if (!(Number(this.getVar(key, m.charId)) >= amount)) return reject(`${variable.name}が足りません（必要な数は${amount}です）`);
    }
    const move = el.onClick?.find((a) => a.do === 'move' && (!a.who || a.who === 'actor'));
    if (move?.do === 'move') {
      const loc = this.locations().find((l) => l.id === move.location);
      if (!loc || !this.permittedLocation(m, loc)) return reject('そこへは移動できません');
      if (this.locationFull(m, loc)) return reject('今は満員です');
    }
    return { card, costs, reason: undefined };
  }

  click(m: Member, elementId: string, hud = false, confirmId?: string, draw?: { ticket: string; charId: string }) {
    const ph = this.phase();
    if (!ph || this.d.status !== 'playing') throw new GameError('今は操作できません');
    if (m.role === 'spectator') throw new GameError('観戦中は操作できません');
    const viewer = this.viewerOf(m);
    const sf = hud ? { key: 'hud', screen: this.hudScreen() } : this.screenFor(viewer);
    const el = sf?.screen.elements.find((e) => e.id === elementId);
    if (!sf || !el) throw new GameError('ボタンが見つかりません');
    if (el.type === 'input') throw new GameError('答えを入力してください');
    if (!this.isClickable(el)) throw new GameError('これは押せません');
    if (!this.elementVisible(el, viewer, false, sf.key)) throw new GameError('このボタンは使えません');
    if (!canDeal(this,el) && !this.elementEnabled(el, viewer)) throw new GameError('今はまだ使えません');
    const st = this.elementState(sf.key, el, viewer);
    if (st.done) throw new GameError(st.reason ?? 'もう調べられません');
    const rules = deckRules(el);
    let selected: Item | undefined;
    if (rules) {
      const receiver = draw && this.memberOfChar(draw.charId);
      const option = receiver && drawOptions(this, sf.key, el, m, receiver)?.cards.find(c => c.ticket === draw?.ticket);
      if (!receiver || !option) throw new GameError('山札か受取人が変わりました。もう一度確認してください');
      selected = option.card;
      m = receiver;
    } else if (draw) throw new GameError('この山札はありません');
    const { card, costs, reason } = this.inspectCost(el, m, selected);
    if (reason != null) throw new GameError(reason);
    if (!rules && (confirmId || card?.confirmMessage) && confirmId !== card?.id) throw new GameError('内容を確認してから調べてください');
    for (const [key, amount] of costs) this.setVar(key, Number(this.getVar(key, m.charId)) - amount, m.charId);
    (this.d.clicks[`${sf.key}:${el.id}`] ??= []).push(m.charId ?? m.id);
    const ctx: Ctx = { actorChar: m.charId, actorMember: m.id };
    if (card && m.charId) {
      this.log(`${this.displayName(m)}が「${el.label || el.name || 'カード'}」を調べました`);
      if (rules && rules.remove !== false && this.d.decks) {
        const stack = sf.key + ':' + el.id;
        this.d.decks[stack] = this.d.decks[stack].filter(c => c.id !== card.id);
      }
      this.acquireCard(card, m.charId, rules?.reveal === 'public');
    }
    this.runActions(el.onClick ?? [], ctx);
    this.settle();
  }

  private acquireCard(card: Item, finder: string, forcePublic = false) {
    const st = this.d.items[card.id];
    (st.acquired ??= []).push(finder);
    const target = !card.takeOut && card.revealMode === 'target' ? card.targetId! : finder;
    if (card.ownerMode === 'none' && !card.takeOut) {
      if (!st.shared.includes(target)) st.shared.push(target);
      st.at = Date.now();
      const mem = this.memberOfChar(target);
      if (mem && card.revealMode !== 'public') this.hooks.fx(this, [mem.id], { kind: 'item', itemId: card.id, title: '新しい情報です' });
    } else {
      this.giveItem(card.id, target, {});
    }
    if (forcePublic || (!card.takeOut && card.revealMode === 'public')) this.giveItem(card.id, 'public', {});
  }

  cardActions(itemId: string, m: Member) {
    const st = this.d.items[itemId];
    const it = this.sc.items.find((i) => i.id === itemId);
    if (!st || !it || m.role !== 'player' || this.d.status !== 'playing') return [];
    if (!st.public && (!m.charId || this.phase()?.kind === 'charSelect' || (!this.ownsItem(itemId, m.charId) && !st.shared.includes(m.charId)))) return [];
    return (it.clueActions ?? []).filter((a) => (!a.publicOnly || st.public) && this.evalCond(a.condition, { actorChar: m.charId, actorMember: m.id }));
  }

  useCard(m: Member, itemId: string, actionId: string) {
    const action = this.cardActions(itemId, m).find((a) => a.id === actionId);
    if (!action) throw new GameError('今はこの操作ができません');
    this.runActions(action.actions, { actorChar: m.charId, actorMember: m.id });
    this.settle();
  }

  // -------------------------------------------------------------------
  // 情報・アイテム
  // -------------------------------------------------------------------
  giveItem(itemId: string, to: string, ctx: Ctx) {
    const st = this.d.items[itemId];
    const it = this.sc.items.find((i) => i.id === itemId);
    if (!st || !it) return;
    if (to === 'actor' && !ctx.actorChar && ctx.actorMember) {
      this.toast([ctx.actorMember], 'キャラクターが決まっていないため受け取れません', 'error');
      return;
    }
    const target = to === 'actor' ? ctx.actorChar : to;
    if (!target || to === 'public') {
      st.public = true;
      st.at = Date.now();
      this.log(`「${it.name}」が全体に公開されました`);
      this.hooks.fx(this, 'all', { kind: 'item', itemId, title: `「${it.name}」が公開されました` });
      this.hooks.discord(this, { type: 'reveal', itemId });
      return;
    }
    if (!this.character(target)) return;
    if (it.exclusive === false && !it.takeOut) {
      st.holders = [...new Set([...(st.holders ?? (st.holder ? [st.holder] : [])), target])];
      st.holder = st.holders[0];
    } else {
      st.holder = target;
      st.shared = [];
    }
    st.at = Date.now();
    const mem = this.memberOfChar(target);
    this.log(`${this.charName(target)}に「${it.name}」が渡されました`, { to: mem ? [mem.id] : [], gmOnly: !mem });
    if (mem) this.hooks.fx(this, [mem.id], { kind: 'item', itemId, title: `「${it.name}」を入手しました` });
  }

  private ownItem(m: Member, itemId: string) {
    const st = this.d.items[itemId];
    const it = this.sc.items.find((i) => i.id === itemId);
    if (!st || !it) throw new GameError('情報・アイテムが見つかりません');
    if (m.role !== 'player' || this.d.status !== 'playing' || !this.ownsItem(itemId, m.charId)) throw new GameError('あなたが持っている物ではありません');
    return { st, it };
  }

  spotlight(m: Member, itemId: string) {
    const d = this.d;
    if (!this.sc.meta.allowSpotlight || d.status !== 'playing' || d.pause || d.gate || m.role === 'spectator' || !d.items[itemId]?.public)
      throw new GameError('このカードに注目を集めることはできません');
    const now = Date.now();
    if (d.spotlight && d.spotlight.until > now + 12000) throw new GameError('少し待ってからもう一度お試しください');
    d.spotlight = { item: itemId, by: this.displayName(m), until: now + 15000 };
    this.changed();
  }

  playerReveal(m: Member, itemId: string) {
    const { st, it } = this.ownItem(m, itemId);
    if (it.revealable === false) throw new GameError('これは公開できません');
    st.public = true;
    st.at = Date.now();
    this.log(`${this.displayName(m)}が「${it.name}」を公開しました`);
    this.hooks.fx(this, 'all', { kind: 'item', itemId, title: `${this.displayName(m)}が「${it.name}」を公開しました` });
    this.hooks.discord(this, { type: 'reveal', itemId });
    this.settle();
  }

  playerGive(m: Member, itemId: string, toChar: string) {
    const { st, it } = this.ownItem(m, itemId);
    if (it.transferable === false) throw new GameError('これは渡せません');
    const ch = this.character(toChar);
    if (!ch || !ch.playable || toChar === m.charId) throw new GameError('渡す相手が正しくありません');
    if (st.holders) {
      if (st.holders.includes(toChar)) throw new GameError('相手はすでに持っています');
      st.holders = st.holders.map((id) => id === m.charId ? toChar : id);
      st.holder = st.holders[0];
    } else {
      st.holder = toChar;
      st.shared = [];
    }
    const mem = this.memberOfChar(toChar);
    this.log(`${this.displayName(m)}が${ch.name}に情報・アイテムを1つ渡しました`);
    if (mem) this.hooks.fx(this, [mem.id], { kind: 'item', itemId, title: `${this.displayName(m)}から「${it.name}」を受け取りました` });
    this.settle();
  }

  playerShare(m: Member, itemId: string, toChars: string[]) {
    const { st, it } = this.ownItem(m, itemId);
    if (it.showable === false) throw new GameError('これはほかの人に見せられません');
    const valid = toChars.filter((c) => this.character(c)?.playable && c !== m.charId);
    if (!valid.length) throw new GameError('見せる相手を選んでください');
    st.shared = [...new Set([...st.shared, ...valid])];
    const mems = valid.map((c) => this.memberOfChar(c)?.id).filter((x): x is string => !!x);
    this.log(`${this.displayName(m)}が「${it.name}」を見せました（${valid.map((c) => this.charName(c)).join('、')}）`, {
      to: [m.id, ...mems],
    });
    if (mems.length) this.hooks.fx(this, mems, { kind: 'item', itemId, title: `${this.displayName(m)}が「${it.name}」を見せてくれました` });
    this.settle();
  }

  gmItem(by: Member, itemId: string, op: 'give' | 'take' | 'reveal' | 'hide', to?: string) {
    if (!this.isGm(by)) throw new GameError('GMだけが操作できます');
    const st = this.d.items[itemId];
    const it = this.sc.items.find((i) => i.id === itemId);
    if (!st || !it) throw new GameError('情報・アイテムが見つかりません');
    if (op === 'give') {
      if (!to) throw new GameError('渡す相手を選んでください');
      this.giveItem(itemId, to, {});
    } else if (op === 'take') {
      st.holder = null;
      st.holders = undefined;
      st.acquired = undefined;
      st.shared = [];
      st.public = false;
      this.log(`「${it.name}」を回収しました`, { gmOnly: true });
    } else if (op === 'reveal') this.giveItem(itemId, 'public', {});
    else {
      st.public = false;
      this.log(`「${it.name}」を非公開に戻しました`, { gmOnly: true });
    }
    this.settle();
  }

  // -------------------------------------------------------------------
  // 変数・条件・処理
  // -------------------------------------------------------------------
  getVar(id: string, char?: string): VarValue | undefined {
    const v = this.sc.variables.find((x) => x.id === id);
    if (!v) return undefined;
    if (v.perCharacter) return char ? (this.d.charVars[id]?.[char] ?? v.initial) : undefined;
    return this.d.vars[id] ?? v.initial;
  }

  setVar(id: string, value: VarValue, char?: string) {
    const v = this.sc.variables.find((x) => x.id === id);
    if (!v) return;
    const val = coerce(v.type, value);
    if (v.perCharacter) {
      if (!char) return;
      (this.d.charVars[id] ??= {})[char] = val;
    } else this.d.vars[id] = val;
  }

  private varTargets(id: string, spec: string | undefined, ctx: Ctx): (string | undefined)[] {
    const v = this.sc.variables.find((x) => x.id === id);
    if (!v?.perCharacter) return [undefined];
    if (spec === 'all') return this.sc.characters.filter((c) => c.playable).map((c) => c.id);
    if (!spec || spec === 'actor') return ctx.actorChar ? [ctx.actorChar] : [];
    return [spec];
  }

  gmVar(by: Member, id: string, value: VarValue, char?: string) {
    if (!this.isGm(by)) throw new GameError('GMだけが操作できます');
    for (const c of this.varTargets(id, char ?? 'all', {})) this.setVar(id, value, c);
    this.settle();
  }

  evalCond(c: Condition | null | undefined, ctx: Ctx): boolean {
    if (!c) return true;
    switch (c.op) {
      case 'var': {
        const v = this.sc.variables.find((x) => x.id === c.var);
        const char = v?.perCharacter ? (c.char && c.char !== 'actor' ? c.char : ctx.actorChar) : undefined;
        return compare(this.getVar(c.var, char), c.cmp ?? 'truthy', c.value);
      }
      case 'has': {
        const st = this.d.items[c.item];
        if (!st) return false;
        const who = c.char ?? 'any';
        if (who === 'any') return st.holder != null || st.public;
        const target = who === 'actor' ? ctx.actorChar : who;
        return this.ownsItem(c.item, target);
      }
      case 'vote':
      case 'voteCount':
      case 'voteOutcome':
      case 'ballot': {
        const ref = findVote(this.sc, c.phase);
        const state = ref && (this.d.votes[this.voteKey(ref.id)] ?? this.d.votes[ref.id]);
        if (!ref || !state?.closed || state.result === undefined) return false;
        if (c.op === 'voteOutcome') return c.decided === (state.result !== null);
        if (c.op === 'ballot') return choices(state.ballots[c.char]).includes(c.option);
        const poll = { ...ref, state };
        if (c.op === 'voteCount') return compare(tally(poll).get(c.option) ?? 0, c.cmp, c.value);
        return ranked(this, poll, c.rank ?? 1) === c.option;
      }
      case 'mode':
        return this.d.mode === c.mode;
      case 'char':
        if (ctx.viewerAll) return true;
        return !!ctx.actorChar && ctx.actorChar === c.char;
      case 'hasHo': {
        const to = this.d.hos?.[c.handout];
        if (!to) return false;
        if (to === 'all') return true;
        if (!c.char || c.char === 'any') return to.length > 0;
        const target = c.char === 'actor' ? ctx.actorChar : c.char;
        return !!target && to.includes(target);
      }
      case 'clicked': {
        const keys = Object.keys(this.d.clicks).filter((k) => k.slice(k.lastIndexOf(':') + 1) === c.element);
        const all = keys.flatMap((k) => this.d.clicks[k]);
        if (!c.char || c.char === 'any') return all.length > 0;
        const target = c.char === 'actor' ? (ctx.actorChar ?? ctx.actorMember) : c.char;
        return !!target && all.includes(target);
      }
      case 'visited':
        return this.d.visited.includes(c.phase);
      case 'at': {
        const target = !c.char || c.char === 'actor' ? (this.member(ctx.actorMember) ?? this.memberOfChar(ctx.actorChar)) : this.memberOfChar(c.char);
        return !!target && this.locationOf(target)?.id === c.location;
      }
      case 'and':
        return c.conds.every((x) => this.evalCond(x, ctx));
      case 'or':
        return c.conds.some((x) => this.evalCond(x, ctx));
      case 'not':
        // GM・観戦者には「このキャラなら」「このキャラでなければ」のどちらも見せる
        if (ctx.viewerAll && onlyCharConds(c.cond)) return true;
        return !this.evalCond(c.cond, ctx);
    }
    return false;
  }

  runActions(list: Action[] | undefined, ctx: Ctx) {
    for (const a of list ?? []) {
      this.runAction(a, ctx);
      if (this.pendingJump) break;
    }
  }

  private fxTargets(to: string | undefined, ctx: Ctx): string[] | 'all' {
    if (!to || to === 'all') return 'all';
    if (to === 'actor') return ctx.actorMember ? [ctx.actorMember] : 'all';
    const mem = this.memberOfChar(to);
    return mem ? [mem.id] : [];
  }

  runAction(a: Action, ctx: Ctx) {
    switch (a.do) {
      case 'give':
        this.giveItem(a.item, a.to, ctx);
        return;
      case 'take': {
        const st = this.d.items[a.item];
        if (st) {
          st.holder = null;
          st.holders = undefined;
          st.acquired = undefined;
          st.public = false;
          st.shared = [];
        }
        return;
      }
      case 'reveal':
        this.giveItem(a.item, 'public', ctx);
        return;
      case 'set':
        for (const c of this.varTargets(a.var, a.char, ctx)) this.setVar(a.var, a.value, c);
        return;
      case 'add':
        for (const c of this.varTargets(a.var, a.char, ctx)) this.setVar(a.var, Number(this.getVar(a.var, c) ?? 0) + Number(a.value), c);
        return;
      case 'show': {
        const targets = this.fxTargets(a.to, ctx);
        if (a.item) {
          this.hooks.fx(this, targets, { kind: 'item', itemId: a.item, title: a.title ?? '', text: a.text });
        } else {
          this.hooks.fx(this, targets, {
            kind: 'popup',
            title: a.title,
            text: a.text ? this.renderText(a.text, ctx.actorChar) : undefined,
            image: this.mediaUrl(a.image),
          });
        }
        return;
      }
      case 'goto':
        this.pendingJump = { phase: a.phase };
        return;
      case 'next':
        this.pendingJump = { next: true };
        return;
      case 'bgm':
        this.d.bgm = a.asset;
        this.d.groupBgm = undefined;
        return;
      case 'se':
        this.playSe(a.asset, this.fxTargets(a.to, ctx));
        return;
      case 'bg':
        if (this.d.script) this.d.script.bg = a.asset;
        else this.d.screenBg = a.asset;
        return;
      case 'log':
        this.log(this.renderText(a.text, ctx.actorChar));
        return;
      case 'if':
        this.runActions(this.evalCond(a.cond, ctx) ? a.then : (a.else ?? []), ctx);
        return;
      case 'timer':
        if (a.op === 'stop') {
          this.savePool(this.phase());
          this.d.timer = { running: false };
        }
        else if (a.op === 'start' && a.seconds) this.d.timer = { running: true, endsAt: Date.now() + a.seconds * 1000, total: a.seconds * 1000 };
        else if (a.op === 'add' && a.seconds) this.addTime(a.seconds);
        return;
      case 'timerPool':
        this.changePool(a);
        return;
      case 'move': {
        const who = a.who ?? 'actor';
        const targets =
          who === 'all'
            ? this.d.members
            : who === 'actor'
              ? [this.member(ctx.actorMember) ?? this.memberOfChar(ctx.actorChar)].filter((x): x is Member => !!x)
              : [this.memberOfChar(who)].filter((x): x is Member => !!x);
        this.moveMembers(targets, a.location);
        return;
      }
      case 'discord':
        if (a.voice && a.voice !== 'keep') this.hooks.discord(this, { type: 'voice', mode: a.voice });
        if (a.mute && a.mute !== 'keep') this.hooks.discord(this, { type: 'mute', on: a.mute === 'all' });
        if (a.message) {
          const text = this.renderText(a.message);
          if (!this.d.discord) this.hooks.fx(this, 'all', { kind: 'popup', title: 'お知らせ', text });
          this.hooks.discord(this, { type: 'message', text });
        }
        return;
      case 'handout':
        this.giveHandout(a.handout, a.to ?? 'owner', ctx, true);
        return;
      case 'cutin':
        this.showCutin(a.cutin, a.text, ctx, a.to ?? 'all', undefined, a.image);
        return;
      case 'random': {
        let value: VarValue;
        if (a.kind === 'lottery') {
          const items = (a.items ?? []).map((x) => x.trim()).filter(Boolean);
          if (!items.length) return;
          value = items[Math.floor(Math.random() * items.length)];
        } else value = 1 + Math.floor(Math.random() * Math.min(10000, Math.max(2, Math.round(a.sides ?? 6))));
        for (const c of this.varTargets(a.var, a.char, ctx)) this.setVar(a.var, value, c);
        const who = ctx.actorMember ? this.member(ctx.actorMember) : undefined;
        const label = a.kind === 'lottery' ? 'くじ引き' : `ダイス（1D${a.sides ?? 6}）`;
        this.log(`${who ? `${this.displayName(who)}の` : ''}${label}：${value}`);
        if (a.show !== false) this.hooks.fx(this, 'all', { kind: 'popup', title: label, text: `${who ? `${this.displayName(who)}：` : ''}**${value}**` });
        return;
      }
    }
  }

  audioSettings(ref: string) {
    const a = findAsset(this.sc.assets, ref);
    if (!a || a.kind !== 'audio') return;
    return { volume: a.volume, loop: a.loop, fadeIn: a.fadeIn, fadeOut: a.fadeOut };
  }

  playSe(assetRef: string, to: string[] | 'all') {
    const url = this.mediaUrl(assetRef);
    if (url) this.hooks.fx(this, to, { kind: 'se', url, key: assetRef, settings: this.audioSettings(assetRef) });
  }

  // -------------------------------------------------------------------
  // HO（あとから配る物）
  // -------------------------------------------------------------------
  /** to: 'owner'(持ち主。いなければ全員) | 'all' | 'actor' | キャラID */
  giveHandout(hoId: string, to: string, ctx: Ctx, notify: boolean) {
    const ho = (this.sc.handouts ?? []).find((h) => h.id === hoId);
    if (!ho) return;
    let targets: string[] | 'all';
    if (to === 'all') targets = 'all';
    else if (to === 'actor') targets = ctx.actorChar ? [ctx.actorChar] : [];
    else if (to === 'owner' || !to) targets = ho.char && this.character(ho.char) ? [ho.char] : 'all';
    else targets = this.character(to) ? [to] : [];
    if (targets !== 'all' && !targets.length) return;
    const hos = (this.d.hos ??= {});
    const cur = hos[hoId];
    hos[hoId] = targets === 'all' || cur === 'all' ? 'all' : [...new Set([...(cur ?? []), ...targets])];
    this.log(`HO「${ho.name}」を配りました（${targets === 'all' ? '全員' : targets.map((c) => this.charName(c)).join('、')}）`, { gmOnly: true });
    if (!notify || (targets !== 'all' && this.canChooseCharacterNow())) return;
    if (targets === 'all') this.hooks.fx(this, 'all', { kind: 'popup', title: `HO「${ho.name}」`, text: this.renderText(ho.text) });
    else
      for (const c of targets) {
        const mem = this.memberOfChar(c);
        if (mem) this.hooks.fx(this, [mem.id], { kind: 'popup', title: `HO「${ho.name}」`, text: this.renderText(ho.text, { charId: c, memberId: mem.id }) });
      }
  }

  /** 見ている人がそのHOを持っているか（GMは全部） */
  hoVisible(hoId: string, v: TextViewer & { gm?: boolean }): boolean {
    const to = this.d.hos?.[hoId];
    if (v.gm || this.d.revealAll) return true;
    if (!to) return false;
    if (to === 'all') return true;
    return !!v.charId && to.includes(v.charId);
  }

  // -------------------------------------------------------------------
  // カットイン
  // -------------------------------------------------------------------
  showCutin(ref: string | undefined, text: string | undefined, ctx: Ctx, to: string, speaker?: { name: string; text: string }, image?: string) {
    const tpl = ref ? (this.sc.cutins ?? []).find((t) => t.id === ref || normalizeName(t.name) === normalizeName(ref)) : undefined;
    const targets = to === 'all' ? this.readingTargets() : this.fxTargets(to, ctx);
    const event = makeCutin(tpl, { ref, text, image, speaker, phase:this.phase()?.name }, id => this.mediaUrl(id), value => this.renderText(value));
    this.hooks.fx(this, targets, event);
    if (tpl?.se) this.playSe(tpl.se, targets);
  }

  // -------------------------------------------------------------------
  // 時間・合図で動く処理
  // -------------------------------------------------------------------
  fireTrigger(t: NonNullable<Phase['triggers']>[number], byCue = false) {
    const fired = (this.d.fired ??= []);
    if (!byCue && fired.includes(t.id)) return;
    if (!fired.includes(t.id)) fired.push(t.id);
    if (!this.evalCond(t.cond, {})) return;
    this.log(`処理「${t.name}」が動きました`, { gmOnly: true });
    this.runActions(t.actions, {});
  }

  /** 時間で動く処理を確かめる（tick から呼ぶ） */
  private checkTriggers(now: number) {
    const ph = this.phase();
    if (!ph?.triggers?.length || this.d.status !== 'playing' || this.pendingJump || this.d.gate) return false;
    const fired = this.d.fired ?? [];
    let any = false;
    for (const t of ph.triggers) {
      if (t.when === 'cue' || fired.includes(t.id)) continue;
      let due = false;
      if (t.when === 'elapsed') due = !!this.d.phaseAt && now - this.d.phaseAt >= (t.seconds ?? 0) * 1000;
      else if (t.when === 'remaining') {
        const tm = this.d.timer;
        const left = tm.running && tm.endsAt ? tm.endsAt - now : tm.remaining;
        due = left != null && tm.total != null && left <= (t.seconds ?? 0) * 1000 && (tm.running || left === 0);
      }
      if (!due) continue;
      this.fireTrigger(t);
      any = true;
      if (this.pendingJump || this.phase() !== ph) break;
    }
    return any;
  }

  /** 次にサーバーが時計を見るべき時刻（タイマーの終わり・時間で動く処理） */
  nextDue(): number | null {
    if (this.d.status !== 'playing') return null;
    if (this.d.pause) return this.expiresAt() ?? null;
    if (this.d.gate) return this.d.gate.until ?? this.expiresAt() ?? null;
    const t = this.d.timer;
    let next = t.running && t.endsAt ? t.endsAt : Infinity;
    const ph = this.phase();
    const fired = this.d.fired ?? [];
    for (const tr of ph?.triggers ?? []) {
      if (tr.when === 'cue' || fired.includes(tr.id)) continue;
      if (tr.when === 'elapsed' && this.d.phaseAt) next = Math.min(next, this.d.phaseAt + (tr.seconds ?? 0) * 1000);
      if (tr.when === 'remaining' && t.running && t.endsAt) next = Math.min(next, t.endsAt - (tr.seconds ?? 0) * 1000);
    }
    for (const { script } of this.d.readings ?? []) {
      if (script.voteId) next = Math.min(next, this.d.votes[this.voteKey(script.voteId, script)]?.deadline ?? Infinity);
    }
    next = Math.min(next, this.expiresAt() ?? Infinity, currentPoll(this)?.state.deadline ?? Infinity);
    return Number.isFinite(next) ? next : null;
  }

  /** GMが合図・処理を手で動かす */
  gmFire(by: Member, triggerId: string) {
    if (!this.isGm(by)) throw new GameError('GMだけが操作できます');
    const t = this.phase()?.triggers?.find((x) => x.id === triggerId);
    if (!t) throw new GameError('その処理はこのフェーズにありません');
    this.fireTrigger(t, true);
    this.settle();
  }

  /** GMがHOを手で配る（to: 'owner' | 'all' | キャラID） */
  gmHandout(by: Member, hoId: string, to: string) {
    if (!this.isGm(by)) throw new GameError('GMだけが操作できます');
    if (!(this.sc.handouts ?? []).some((h) => h.id === hoId)) throw new GameError('そのHOはありません');
    if (this.d.status === 'lobby') throw new GameError('ゲームが始まってから配れます');
    this.giveHandout(hoId, to, {}, true);
    this.settle();
  }

  // -------------------------------------------------------------------
  // タイマー
  // -------------------------------------------------------------------
  expiresAt() {
    return !this.d.test && this.d.startedAt != null ? this.d.startedAt + 30 * 86400_000 : undefined;
  }

  /** 中断中もゲームの時刻は保存時のまま。再開時に経過時間を除外する。 */
  shiftClocks(ms: number) {
    if (this.d.enteredAt != null) this.d.enteredAt += ms;
    if (this.d.timer.endsAt != null) this.d.timer.endsAt += ms;
    if (this.d.phaseAt != null) this.d.phaseAt += ms;
    if (this.d.gate?.until != null) this.d.gate.until += ms;
    if (this.d.script?.waitUntil != null) this.d.script.waitUntil += ms;
    for (const group of this.d.readings ?? []) if (group.script.waitUntil != null && group.script !== this.d.script) group.script.waitUntil += ms;
    for (const vote of Object.values(this.d.votes)) if (vote.deadline != null) vote.deadline += ms;
  }

  pauseGame(by: Member, kind: PauseKind, resume: boolean) {
    const d = this.d;
    const p = d.pause;
    const now = Date.now();
    const allowed = this.isGm(by) || (d.mode === 'gmless' && by.role === 'player' && (kind === 'emergency' || by.host));
    if (!allowed || (kind === 'suspend' && d.test)) throw new GameError('この操作はできません');
    if (d.status !== 'playing') throw new GameError('ゲーム中だけ操作できます');
    if (now >= (this.expiresAt() ?? Infinity)) return this.tick(now);
    if (resume) {
      if (!p || p.kind !== kind) throw new GameError('停止状態が変わりました');
      this.shiftClocks(Math.max(0, now - p.at));
      d.pause = undefined;
      if (kind === 'emergency') this.hooks.discord(this, { type: 'emergency', at: p.at, restore: p.channels ?? {} });
    } else {
      if (p) throw new GameError('すでに停止中です');
      d.pause = { kind, by: this.displayName(by), at: now };
      if (kind === 'emergency') this.hooks.discord(this, { type: 'emergency', at: now });
    }
    const message = `${this.displayName(by)} が卓を${resume ? '再開' : kind === 'emergency' ? '緊急停止' : '中断'}しました`;
    this.log(message);
    this.hooks.discord(this, { type: 'message', text: message });
    this.notifyMembers();
    this.changed();
  }

  testMode(by: Member, mode: RoomMode) {
    if (!this.d.test || !this.isGm(by)) throw new GameError('テストプレイ限定の操作です');
    this.d.mode = mode;
    this.changed();
  }

  gmAudio(by: Member, op: 'bgm' | 'se', asset: string | null) {
    if (!this.isGm(by)) throw new GameError('GMだけが操作できます');
    if (asset !== null && !this.sc.assets.some((a) => a.id === asset && a.kind === 'audio')) throw new GameError('音声が見つかりません');
    if (op === 'bgm') this.runAction({ do: 'bgm', asset }, {});
    else if (asset) this.playSe(asset, 'all');
    else this.hooks.fx(this, 'all', { kind: 'sestop', key: null });
    this.changed();
  }

  pool(ph = this.phase()) {
    return ph?.timerPoolId ? this.sc.timerPools?.find((p) => p.id === ph.timerPoolId) : undefined;
  }

  private poolMs(pool: TimerPool) {
    const saved = this.d.poolRemaining?.[pool.id];
    return typeof saved === 'number' ? saved : pool.initialSeconds * 1000;
  }

  private savePool(ph: Phase | undefined) {
    const pool = this.pool(ph);
    if (!pool) return;
    const t = this.d.timer;
    const ms = t.running && t.endsAt ? t.endsAt - (this.d.pause?.at ?? Date.now()) : t.remaining;
    if (ms != null) (this.d.poolRemaining ??= {})[pool.id] = Math.max(0, ms);
  }

  private changePool(a: Extract<Action, { do: 'timerPool' }>) {
    const pool = this.sc.timerPools?.find((p) => p.id === a.pool);
    if (!pool) return;
    const active = pool === this.pool() && this.d.phaseAt != null;
    if (active) this.savePool(this.phase());
    const old = this.poolMs(pool);
    const ms = Math.min(604800000, Math.max(0, (a.op === 'set' ? 0 : old) + a.seconds * 1000));
    (this.d.poolRemaining ??= {})[pool.id] = ms;
    if (active) {
      this.d.timer = ms && (this.d.timer.running || !old)
        ? { running: true, endsAt: Date.now() + ms, total: ms }
        : { running: false, remaining: ms, total: ms };
    }
    if (old > 0 && !ms) this.expirePool(pool, active);
  }

  private expiringPools = new Set<string>();

  private expirePool(pool: TimerPool, active: boolean) {
    if (this.expiringPools.has(pool.id)) return;
    this.expiringPools.add(pool.id);
    (this.d.poolRemaining ??= {})[pool.id] = 0;
    if (pool.expirySe) this.playSe(pool.expirySe, 'all');
    this.runActions(pool.expiryEffects, {});
    this.expiringPools.delete(pool.id);
    if (active && !this.pendingJump && !this.poolMs(pool)) this.timeoutAdvance();
  }

  private timeoutAdvance() {
    const ph = this.phase();
    this.closeGame('timeout');
    if (this.pendingJump) return;
    if (!ph || (ph.progressFlow?.gmOnly && this.d.mode === 'gm')) return;
    if (this.effAdvance(ph) === 'timer' || ph.autoAdvanceOnTimeout) this.pendingJump = { next: true };
  }

  private addTime(seconds: number) {
    const t = this.d.timer;
    if (t.running && t.endsAt) t.endsAt += seconds * 1000;
    else if (t.remaining != null) t.remaining = Math.max(0, t.remaining + seconds * 1000);
    else this.d.timer = { running: false, remaining: Math.max(0, seconds * 1000), total: seconds * 1000 };
    if (t.total) t.total = Math.max(1000, t.total + seconds * 1000);
  }

  gmTimer(by: Member, op: 'start' | 'pause' | 'resume' | 'reset' | 'add', seconds?: number) {
    if (!this.canControl(by)) throw new GameError('GMだけが操作できます');
    const t = this.d.timer;
    const now = Date.now();
    switch (op) {
      case 'start': {
        const s = Math.max(1, Math.round(seconds ?? 300));
        this.d.timer = { running: true, endsAt: now + s * 1000, total: s * 1000 };
        break;
      }
      case 'pause':
        if (t.running && t.endsAt) this.d.timer = { running: false, remaining: Math.max(0, t.endsAt - now), total: t.total };
        break;
      case 'resume':
        if (!t.running && t.remaining != null && t.remaining > 0) this.d.timer = { running: true, endsAt: now + t.remaining, total: t.total };
        break;
      case 'reset': {
        const ph = this.phase();
        const s = seconds ?? this.pool(ph)?.initialSeconds ?? ph?.timer ?? 0;
        this.d.timer = s > 0 ? { running: false, remaining: s * 1000, total: s * 1000 } : { running: false };
        break;
      }
      case 'add':
        this.addTime(Math.round(seconds ?? 60));
        break;
    }
    this.changed();
  }

  tick(now: number) {
    if (this.d.status !== 'playing') return;
    if (now >= (this.expiresAt() ?? Infinity)) {
      this.log('開始から30日を過ぎたため卓を終了しました');
      this.end();
      this.changed();
      return;
    }
    if (this.d.pause) return;
    if (this.d.gate) {
      if (this.d.gate.until && now >= this.d.gate.until) {
        this.finishGate();
        this.settle();
      }
      return;
    }
    if (this.checkTriggers(now)) this.settle();
    const checkVote = () => {
      const poll = currentPoll(this);
      if (poll?.state.deadline && now >= poll.state.deadline && this.d.status === 'playing') {
        this.closeVote(poll, true);
        this.settle();
      }
    };
    const groups = this.d.readings;
    if (groups) {
      for (const g of groups) {
        if (this.d.readings !== groups || this.d.gate) break;
        this.withReading(g, checkVote);
      }
    } else checkVote();
    const t = this.d.timer;
    if (!t.running || !t.endsAt || now < t.endsAt) return;
    this.d.timer = { running: false, remaining: 0, total: t.total };
    this.log('時間になりました');
    this.system('時間になりました');
    this.toast('all', '時間になりました');
    this.hooks.discord(this, { type: 'timer' });
    const pool = this.pool();
    if (pool) this.expirePool(pool, true);
    else this.timeoutAdvance();
    this.settle();
  }

  // -------------------------------------------------------------------
  // チャット・その他
  // -------------------------------------------------------------------
  chat(m: Member, text: string, to?: string[]) {
    const body = String(text ?? '').trim().slice(0, 1000);
    if (!body) return;
    const targets = to?.filter((id) => this.member(id) && id !== m.id);
    const dice = parseDice(body);
    const msg: ChatMsg = {
      id: randomId(5),
      ts: Date.now(),
      from: m.id,
      to: targets?.length ? targets : undefined,
      text: dice ? `ダイス ${dice.expr} → [${dice.rolls.join(', ')}]${dice.mod ? (dice.mod > 0 ? ` +${dice.mod}` : ` ${dice.mod}`) : ''} = ${dice.total}` : body,
      kind: dice ? 'dice' : 'chat',
    };
    this.d.chat.push(msg);
    if (this.d.chat.length > 400) this.d.chat.splice(0, this.d.chat.length - 400);
    this.changed();
  }

  gmPopup(by: Member, to: string[] | 'all', title: string | undefined, text: string) {
    if (!this.isGm(by)) throw new GameError('GMだけが操作できます');
    this.hooks.fx(this, to, { kind: 'popup', title, text: this.renderText(text) });
  }

  gmRevealAll(by: Member, value: boolean) {
    if (!this.isGm(by) && !(by.host && this.d.status === 'ended')) throw new GameError('ゲーム終了後に操作できます');
    this.d.revealAll = !!value;
    this.log(value ? 'すべての情報を公開しました（感想戦）' : '情報の全公開をやめました');
    this.changed();
  }

  gmSettings(by: Member, s: { allowGuests?: boolean }) {
    if (!this.canControl(by)) throw new GameError('GMだけが操作できます');
    if (typeof s.allowGuests === 'boolean') this.d.allowGuests = s.allowGuests;
    this.changed();
  }

  /** 素材参照の名前解決（ID・名前どちらでも） */
  resolveAssetId(ref: string | null | undefined) {
    return findAsset(this.sc.assets, ref)?.id;
  }

  endingName(): string | undefined {
    const ph = this.sc.phases.find((p) => p.id === this.d.endingPhase);
    return ph ? ph.endingName || ph.name.replace(/^エンディング[：:]\s*/, '') : undefined;
  }

  static normalize = normalizeName;
}
