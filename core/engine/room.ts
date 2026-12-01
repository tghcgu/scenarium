// =====================================================================
// 部屋（1回のプレイ）のゲームエンジン。状態はすべてサーバーが持つ。
// =====================================================================
import type {
  Action,
  AdvanceMode,
  Condition,
  Location,
  Phase,
  Scenario,
  Screen,
  ScreenElement,
  Variable,
  VarValue,
} from '../../shared/scenario';
import { defaultHud, findAsset, findRef, normalizeAnswer, normalizeName } from '../../shared/scenario';
import type { ScriptOp, ScriptProgram } from '../../shared/script';
import { compileScript, isDisplayOp } from '../../shared/script';
import type { FxEvent, Role, RoomMode, RoomStatus } from '../../shared/protocol';

export class GameError extends Error {}

export interface Member {
  id: string;
  token: string;
  name: string;
  avatar?: string;
  discordId?: string;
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
  public: boolean;
  shared: string[];
  at?: number;
}

export interface SpriteState {
  char: string;
  asset?: string;
  pos: 'left' | 'center' | 'right';
}

export interface ScriptState {
  phaseId: string;
  ip: number;
  shown: number[];
  pageStart: number;
  bg: string | null;
  sprites: SpriteState[];
  done: boolean;
  choice: { ip: number; votes: Record<string, number> } | null;
  reader?: string; // 台本の @読み手 で決めた、地の文を進める人（'anyone' | 'gm' | 'char:ID'）
  /** 「戻る」用：「次へ」を押す前の状態（新しい物が最後）。アイテムや変数が変わる処理をまたいでは戻れない */
  back?: { by: string; ip: number; shownLen: number; pageStart: number; bg: string | null; sprites: SpriteState[]; reader?: string; bgm: string | null }[];
}

export interface VoteState {
  ballots: Record<string, string>;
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

export interface RoomData {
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
  members: Member[];
  phaseIndex: number;
  visited: string[];
  script: ScriptState | null;
  screenBg: string | null;
  vars: Record<string, VarValue>;
  charVars: Record<string, Record<string, VarValue>>;
  items: Record<string, ItemState>;
  clicks: Record<string, string[]>;
  votes: Record<string, VoteState>;
  timer: TimerState;
  bgm: string | null;
  chat: ChatMsg[];
  log: LogMsg[];
  revealAll: boolean;
  startedAt?: number;
  endedAt?: number;
  endingPhase?: string;
  discord?: DiscordLink;
  /** 届け先ごとの一時的な通知（ポップアップ・効果音など）。ブラウザは seq で新しい物だけ受け取る */
  fx?: FxRecord[];
  fxSeq?: number;
}

export interface FxRecord {
  seq: number;
  ts: number;
  to: string[] | 'all';
  fx: InternalFx;
}

export type DiscordEvent =
  | { type: 'phase'; phase: Phase }
  | { type: 'ended' }
  | { type: 'message'; text: string }
  | { type: 'voice'; mode: 'main' | 'private' }
  | { type: 'mute'; on: boolean }
  | { type: 'members' }
  | { type: 'reveal'; itemId: string }
  | { type: 'timer' }
  | { type: 'moved'; moves: { memberId: string; location: string; from?: string }[] };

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
  opts: { code: string; mode: RoomMode; test?: boolean; allowGuests?: boolean },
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
  d.votes = {};
  d.visited = [];
  d.script = null;
  d.screenBg = null;
  d.phaseIndex = -1;
  d.timer = { running: false };
  d.bgm = sc.look.titleBgm ?? null;
  d.revealAll = false;
  d.startedAt = undefined;
  d.endedAt = undefined;
  d.endingPhase = undefined;
  d.status = 'lobby';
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
  private programs = new Map<string, ScriptProgram>();
  private pendingJump: { phase?: string; next?: boolean } | null = null;
  /** 台本を進めた間に、アイテム・変数などが変わる処理があったか（あれば「戻る」はできない） */
  private scriptSideEffect = false;
  /** GMがフェーズを指定して移動した直後は、自動進行を1回止める（キャラ選択などを確認できるように） */
  private suppressAutoOnce = false;

  constructor(
    public d: RoomData,
    private hooks: RoomHooks,
  ) {}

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
  charName(charId?: string | null) {
    return this.character(charId)?.name ?? '？？？';
  }
  displayName(m: Member) {
    const ch = this.character(m.charId);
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
    const ps = this.players().filter((m) => !this.online.size || !m.discordId || this.online.has(m.id));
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
  program(ph: Phase): ScriptProgram {
    let p = this.programs.get(ph.id);
    if (!p) {
      p = compileScript(ph.body ?? '', this.sc);
      this.programs.set(ph.id, p);
    }
    return p;
  }
  effAdvance(ph: Phase): AdvanceMode {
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
  /** 台本・説明文の {変数名} と ![](素材) を置き換える */
  renderText(text: string, charId?: string): string {
    let out = text.replace(/\{([^{}\n]{1,40})\}/g, (all, name: string) => {
      const v = findRef(this.sc.variables, name.trim());
      if (!v) return all;
      const val = this.getVar(v.id, charId);
      if (val === undefined) return '―';
      if (typeof val === 'boolean') return val ? 'はい' : 'いいえ';
      return String(val);
    });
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
  addMember(input: { name: string; role: Role; avatar?: string; discordId?: string; host?: boolean; virtual?: boolean; charId?: string }): Member {
    const m: Member = {
      id: randomId(5),
      token: randomToken(),
      name: cleanName(input.name),
      avatar: input.avatar,
      discordId: input.discordId,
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
    return this.players().filter((m) => m.virtual || !m.discordId || !this.online.size || this.online.has(m.id)).length;
  }

  start(by: Member, force = false) {
    if (!this.canControl(by) && !(this.d.mode === 'gmless' && by.role === 'player')) throw new GameError('ゲームを開始できるのはGMだけです');
    if (this.d.status !== 'lobby') throw new GameError('すでに始まっています');
    const n = this.presentPlayers();
    const min = this.sc.meta.playersMin;
    // GMレスはそろうまで始められない。GMありはGMが確認すれば始められる
    if (n < min && !(force && by.role === 'gm')) throw new GameError(`プレイヤーがそろっていません（いま${n}人・${min}人から遊べます）`);
    if (!this.sc.phases.length) throw new GameError('このシナリオにはフェーズがありません');
    this.d.status = 'playing';
    this.d.startedAt = Date.now();
    this.log('ゲーム開始');
    this.system('ゲームが始まりました');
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
    this.pendingJump = { next: true };
    this.settle();
  }

  private enterPhase(index: number, opts: { line?: number } = {}) {
    const prev = this.phase();
    if (prev && this.d.status === 'playing' && this.d.phaseIndex !== index) this.runActions(prev.onExit ?? [], {});
    this.pendingJump = null;
    if (index < 0 || index >= this.sc.phases.length) {
      this.end();
      return;
    }
    this.d.phaseIndex = index;
    const ph = this.sc.phases[index];
    if (!this.d.visited.includes(ph.id)) this.d.visited.push(ph.id);
    for (const m of this.d.members) m.ready = false;
    const now = Date.now();
    this.d.timer = ph.timer && ph.timer > 0 ? { running: true, endsAt: now + ph.timer * 1000, total: ph.timer * 1000 } : { running: false };
    if (ph.bgm !== undefined) this.d.bgm = ph.bgm;
    this.d.screenBg = null;
    this.d.script = null;
    if (ph.kind === 'vote') this.d.votes[ph.id] = { ballots: {}, closed: false };
    if (ph.isEnding) this.d.endingPhase = ph.id;
    this.log(`▶ ${ph.name}`);
    this.hooks.discord(this, { type: 'phase', phase: ph });
    this.runActions(ph.onEnter ?? [], {});
    if (this.pendingJump) return;
    if (ph.kind === 'explore') this.placeForExplore(ph);
    if (this.pendingJump) return;
    if (ph.kind === 'script') this.initScript(ph, opts.line);
  }

  private resolveNext(ph: Phase): number {
    const n = ph.next;
    const idxOf = (id: string) => this.sc.phases.findIndex((p) => p.id === id);
    switch (n.type) {
      case 'next':
        return this.d.phaseIndex + 1 < this.sc.phases.length ? this.d.phaseIndex + 1 : -1;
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

  private advancePhase() {
    const ph = this.phase();
    if (!ph) return;
    if (ph.kind === 'vote') this.ensureVoteResult(ph);
    const target = this.resolveNext(ph);
    if (target < 0) {
      this.runActions(ph.onExit ?? [], {});
      this.end();
    } else this.enterPhase(target);
  }

  private end() {
    if (this.d.status === 'ended') return;
    this.d.status = 'ended';
    this.d.endedAt = Date.now();
    this.d.timer = { running: false };
    this.pendingJump = null;
    this.log('ゲーム終了');
    this.system('ゲームが終了しました。おつかれさまでした！');
    this.hooks.discord(this, { type: 'ended' });
  }

  isComplete(ph: Phase): boolean {
    switch (ph.kind) {
      case 'script':
        return !!this.d.script?.done;
      case 'vote': {
        const v = this.d.votes[ph.id];
        return !!v?.closed && v.result !== undefined;
      }
      case 'charSelect': {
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
    if (!ph || this.d.status !== 'playing' || this.pendingJump) return;
    if (!this.isComplete(ph)) return;
    let adv = this.effAdvance(ph);
    if (adv === 'auto' && !['script', 'vote', 'charSelect'].includes(ph.kind)) adv = 'ready';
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
  private initScript(ph: Phase, startLine?: number) {
    const s: ScriptState = { phaseId: ph.id, ip: 0, shown: [], pageStart: 0, bg: null, sprites: [], done: false, choice: null };
    this.d.script = s;
    const prog = this.program(ph);
    if (startLine && startLine > 1) {
      let guard = 0;
      while (s.ip < prog.ops.length && guard++ < 100000) {
        const op = prog.ops[s.ip];
        if ((isDisplayOp(op) || op.k === 'choice') && op.line >= startLine) break;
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
    const prog = this.program(ph);
    let guard = 0;
    while (s.ip < prog.ops.length) {
      if (guard++ > 20000) {
        this.log('注意：台本が無限ループしています', { gmOnly: true });
        break;
      }
      const op = prog.ops[s.ip];
      if (isDisplayOp(op)) {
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
      if (op.k === 'choice') {
        s.choice = { ip: s.ip, votes: {} };
        return;
      }
      this.execOp(op, s, false);
      if (this.pendingJump) return;
    }
    s.done = true;
  }

  private execOp(op: ScriptOp, s: ScriptState, silent: boolean) {
    switch (op.k) {
      case 'say':
      case 'narr':
      case 'heading':
      case 'choice':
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
        s.ip++;
        return;
      case 'se':
        if (!silent) this.playSe(op.asset, 'all');
        s.ip++;
        return;
      case 'show':
        s.sprites = s.sprites.filter((x) => x.char !== op.char && x.pos !== op.pos);
        s.sprites.push({ char: op.char, asset: op.asset, pos: op.pos });
        s.ip++;
        return;
      case 'hide':
        s.sprites = op.char === '*' ? [] : s.sprites.filter((x) => x.char !== op.char);
        s.ip++;
        return;
      case 'act': {
        s.ip++;
        const d = op.action.do;
        if (silent && (d === 'show' || d === 'se' || d === 'discord' || d === 'goto' || d === 'next')) return;
        if (d !== 'se' && d !== 'show') this.scriptSideEffect = true;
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
    if (!s || !ph || s.done || s.choice) return undefined;
    const op = this.currentLineOp();
    if (!op) return undefined;
    if (op.k === 'say' && op.char && this.character(op.char)?.playable) {
      // キャラのセリフは、そのキャラのPLが進める
      const mem = this.memberOfChar(op.char);
      return { kind: 'char', charId: op.char, memberId: mem?.id, name: op.name };
    }
    // 地の文・NPCのセリフは、作者が決めた人
    const base = { kind: 'narrator' as const, charId: op.k === 'say' ? op.char : undefined, name: op.k === 'say' ? op.name : 'ナレーション' };
    const n = this.narratorOf(ph);
    if (n.mode === 'char') return { ...base, memberId: this.memberOfChar(n.charId)?.id };
    return n.mode === 'anyone' ? { ...base, anyone: true } : { ...base, gm: true };
  }

  canAdvanceLine(m: Member): boolean {
    const ph = this.phase();
    if (!ph || m.role === 'spectator') return false;
    if (m.role === 'gm') return true; // GMはいつでも進められる（GMレスに進行役はいない）
    const reader = this.currentReader();
    if (!reader) return m.role === 'player';
    if (reader.memberId) return reader.memberId === m.id;
    if (reader.kind === 'char' || reader.anyone) return m.role === 'player';
    return false;
  }

  advance(m: Member, step?: number) {
    const ph = this.phase();
    if (!ph || this.d.status !== 'playing') throw new GameError('今は進められません');
    const s = this.d.script;
    if (ph.kind === 'script' && s && !s.done) {
      // 同時に押された時は、先に届いた1回だけ進める
      if (step != null && step !== s.shown.length) return;
      if (s.choice) throw new GameError('選択肢を選んでください');
      if (!this.canAdvanceLine(m)) throw new GameError('今はあなたの番ではありません');
      const snap = { by: m.id, ip: s.ip, shownLen: s.shown.length, pageStart: s.pageStart, bg: s.bg, sprites: s.sprites.map((x) => ({ ...x })), reader: s.reader, bgm: this.d.bgm };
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
    s.shown = s.shown.slice(0, last.shownLen);
    s.pageStart = last.pageStart;
    s.bg = last.bg;
    s.sprites = last.sprites;
    s.reader = last.reader;
    s.done = false;
    s.choice = null;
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
        const mem = this.memberOfChar(op.who.char);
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
      const voters = this.activePlayers();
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
    this.log(`${who}「${opt.label}」を選びました${note}`);
    this.system(`${who}「${opt.label}」を選びました${note}`);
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
  voteOptions(ph: Phase): { id: string; label: string; charId?: string }[] {
    if (!ph.vote) return [];
    if (ph.vote.options === 'characters')
      return this.sc.characters.filter((c) => c.playable).map((c) => ({ id: c.id, label: c.name, charId: c.id }));
    return ph.vote.options.map((o) => ({ id: o.id, label: o.label }));
  }

  castVote(m: Member, option: string) {
    const ph = this.phase();
    if (!ph || ph.kind !== 'vote' || !ph.vote || this.d.status !== 'playing') throw new GameError('今は投票できません');
    const v = (this.d.votes[ph.id] ??= { ballots: {}, closed: false });
    if (v.closed) throw new GameError('投票は締め切られました');
    if (m.role !== 'player') throw new GameError('投票できるのはプレイヤーだけです');
    if (this.hasPlayableChars() && !m.charId) throw new GameError('キャラクターが決まっていないため投票できません');
    if (!this.voteOptions(ph).some((o) => o.id === option)) throw new GameError('その選択肢はありません');
    v.ballots[this.voterKey(m)] = option;
    const voters = this.activePlayers();
    if (voters.length && voters.every((p) => v.ballots[this.voterKey(p)])) this.closeVote(ph);
    this.settle();
  }

  private closeVote(ph: Phase) {
    const v = (this.d.votes[ph.id] ??= { ballots: {}, closed: false });
    v.closed = true;
    v.tie = undefined;
    const opts = this.voteOptions(ph);
    const counts = opts.map((o) => Object.values(v.ballots).filter((b) => b === o.id).length);
    const max = Math.max(0, ...counts);
    const top = opts.filter((_, i) => counts[i] === max && max > 0).map((o) => o.id);
    if (top.length === 1) v.result = top[0];
    else if (top.length === 0) v.result = null;
    else {
      const tie = ph.vote?.tie ?? 'gm';
      if (tie === 'random' || (tie === 'gm' && this.d.mode === 'gmless')) v.result = top[Math.floor(Math.random() * top.length)];
      else if (tie === 'none') v.result = null;
      else {
        v.result = undefined;
        v.tie = top;
      }
    }
    const label = v.result ? opts.find((o) => o.id === v.result)?.label : v.result === null ? '決まりませんでした' : '同票（GMが決めます）';
    this.log(`投票結果：${label}`);
    this.system(`投票結果：${label}`);
    this.hooks.discord(this, { type: 'message', text: `🗳️ 投票結果：**${label}**` });
  }

  private ensureVoteResult(ph: Phase) {
    const v = this.d.votes[ph.id];
    if (!v || !v.closed) this.closeVote(ph);
    const v2 = this.d.votes[ph.id];
    if (v2.result === undefined) {
      const top = v2.tie ?? [];
      v2.result = top.length ? top[Math.floor(Math.random() * top.length)] : null;
      v2.tie = undefined;
    }
  }

  gmVote(by: Member, op: 'close' | 'reopen' | 'decide', option?: string) {
    if (!this.canControl(by)) throw new GameError('GMだけが操作できます');
    const ph = this.phase();
    if (!ph || ph.kind !== 'vote') throw new GameError('投票フェーズではありません');
    const v = (this.d.votes[ph.id] ??= { ballots: {}, closed: false });
    if (op === 'close') this.closeVote(ph);
    else if (op === 'reopen') {
      v.closed = false;
      v.result = undefined;
      v.tie = undefined;
    } else {
      const o = this.voteOptions(ph).find((x) => x.id === option);
      if (!o) throw new GameError('その選択肢はありません');
      v.closed = true;
      v.result = o.id;
      v.tie = undefined;
      this.log(`投票結果（決定）：${o.label}`);
      this.system(`投票結果：${o.label}`);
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
    return all.filter((l) => !l.hidden && this.evalCond(l.showIf, { actorChar: m.charId, actorMember: m.id }));
  }

  /** その人が今いる場所（まだ決まっていなければフェーズの最初の場所） */
  locationOf(m: Member | undefined): Location | undefined {
    const locs = this.locations();
    const cur = m?.location ? locs.find((l) => l.id === m.location) : undefined;
    if (cur) return cur;
    const ph = this.phase();
    if (ph?.kind !== 'explore') return undefined;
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
    return ph.screen ? { key: ph.id, screen: ph.screen } : undefined;
  }

  moveMembers(targets: Member[], locId: string) {
    const loc = this.locations().find((l) => l.id === locId);
    if (!loc) return;
    const moved: Member[] = [];
    const from = new Map<string, string | undefined>();
    for (const m of targets) {
      if (m.location === locId) continue;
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
    const start = ph.explore?.start ? this.locations().find((l) => l.id === ph.explore!.start) : undefined;
    const first = start ?? allowed[0];
    if (!first) return;
    // 場所に入るのはプレイヤーだけ（GM・観戦者は自由に見て回る）
    const players = this.d.members.filter((m) => m.role === 'player');
    const targets = start ? players : players.filter((m) => !m.location || !allowed.some((l) => l.id === m.location));
    this.moveMembers(targets, first.id);
  }

  /** プレイヤーが移動メニューから移動する */
  move(m: Member, locId: string) {
    const ph = this.phase();
    if (!ph || ph.kind !== 'explore' || this.d.status !== 'playing') throw new GameError('今は移動できません');
    if (!this.movableLocations(m).some((l) => l.id === locId)) throw new GameError('そこへは移動できません');
    this.moveMembers([m], locId);
    this.settle();
  }

  elementVisible(el: ScreenElement, v: Viewer, strict = false): boolean {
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
      const s = this.screenFor(v);
      if (s && this.elementState(s.key, el, v).done) return false;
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
    if (el.type === 'system') return false; // システムボタンはブラウザの中で動く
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
    if (!this.elementVisible(el, viewer) || !this.elementEnabled(el, viewer)) throw new GameError('今は解答できません');
    if (this.elementState(sf.key, el, viewer).done) throw new GameError('もう解かれています');
    const now = Date.now();
    const last = this.lastAnswerAt.get(m.id) ?? 0;
    if (now - last < 1500) throw new GameError('少し待ってから答えてください');
    this.lastAnswerAt.set(m.id, now);
    const given = normalizeAnswer(text);
    if (!given) throw new GameError('答えを入力してください');
    const correct = (el.answers ?? []).some((a) => normalizeAnswer(a) === given);
    const ctx: Ctx = { actorChar: m.charId, actorMember: m.id };
    const label = el.name || el.label || '謎';
    if (correct) {
      (this.d.clicks[`${sf.key}:${el.id}`] ??= []).push(m.charId ?? m.id);
      this.log(`正解：${this.displayName(m)}が「${label}」に正解しました`);
      this.toast('all', `正解！（${this.displayName(m)}）`, 'success');
      this.runActions(el.onClick ?? [], ctx);
    } else {
      this.log(`不正解：${this.displayName(m)}「${String(text).trim().slice(0, 30)}」（${label}）`);
      this.toast([m.id], 'ちがうようだ……', 'error');
      this.runActions(el.onWrong ?? [], ctx);
    }
    this.settle();
    return { correct };
  }

  isItemFree(itemId: string) {
    const st = this.d.items[itemId];
    return !!st && st.holder == null && !st.public;
  }

  elementState(key: string, el: ScreenElement, v: Viewer): { done: boolean; reason?: string; remaining?: number } {
    const clicks = this.d.clicks[`${key}:${el.id}`] ?? [];
    const who = v.charId ?? v.memberId;
    let remaining: number | undefined;
    if (el.gives?.length) {
      remaining = el.gives.filter((id) => this.isItemFree(id)).length;
      if (remaining === 0) return { done: true, reason: 'もう何も見つからない', remaining };
    }
    if (el.once === 'global' && clicks.length) return { done: true, reason: 'すでに調べられています', remaining };
    if (el.once === 'perChar' && clicks.includes(who)) return { done: true, reason: 'すでに調べました', remaining };
    return { done: false, remaining };
  }

  click(m: Member, elementId: string, hud = false) {
    const ph = this.phase();
    if (!ph || this.d.status !== 'playing') throw new GameError('今は操作できません');
    if (m.role === 'spectator') throw new GameError('観戦中は操作できません');
    const viewer = this.viewerOf(m);
    const sf = hud ? { key: 'hud', screen: this.hudScreen() } : this.screenFor(viewer);
    const el = sf?.screen.elements.find((e) => e.id === elementId);
    if (!sf || !el) throw new GameError('ボタンが見つかりません');
    if (el.type === 'input') throw new GameError('答えを入力してください');
    if (!this.isClickable(el)) throw new GameError('これは押せません');
    if (!this.elementVisible(el, viewer)) throw new GameError('このボタンは使えません');
    if (!this.elementEnabled(el, viewer)) throw new GameError('今はまだ使えません');
    const st = this.elementState(sf.key, el, viewer);
    if (st.done) throw new GameError(st.reason ?? 'もう調べられません');
    if (el.gives?.length && !m.charId) throw new GameError('キャラクターが決まっていないため調べられません');
    if (el.cost && el.cost.amount > 0) {
      const v = this.sc.variables.find((x) => x.id === el.cost!.var);
      if (v?.perCharacter && !m.charId) throw new GameError('キャラクターが決まっていません');
      const cur = Number(this.getVar(el.cost.var, m.charId) ?? 0);
      if (!(cur >= el.cost.amount)) throw new GameError(`${v?.name ?? 'ポイント'}が足りません`);
      this.setVar(el.cost.var, cur - el.cost.amount, m.charId);
    }
    (this.d.clicks[`${sf.key}:${el.id}`] ??= []).push(m.charId ?? m.id);
    const ctx: Ctx = { actorChar: m.charId, actorMember: m.id };
    const label = el.label || el.name || 'ボタン';
    if (el.gives?.length) {
      const itemId = el.gives.find((id) => this.isItemFree(id));
      if (itemId) {
        this.log(`${this.displayName(m)}が「${label}」を調べました`);
        this.giveItem(itemId, 'actor', ctx);
      }
    }
    this.runActions(el.onClick ?? [], ctx);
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
    st.holder = target;
    st.shared = [];
    st.at = Date.now();
    const mem = this.memberOfChar(target);
    this.log(`${this.charName(target)}に「${it.name}」が渡されました`, { to: mem ? [mem.id] : [], gmOnly: !mem });
    if (mem) this.hooks.fx(this, [mem.id], { kind: 'item', itemId, title: `「${it.name}」を入手しました` });
  }

  private ownItem(m: Member, itemId: string) {
    const st = this.d.items[itemId];
    const it = this.sc.items.find((i) => i.id === itemId);
    if (!st || !it) throw new GameError('情報・アイテムが見つかりません');
    if (!m.charId || st.holder !== m.charId) throw new GameError('あなたが持っている物ではありません');
    return { st, it };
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
    st.holder = toChar;
    st.shared = [];
    const mem = this.memberOfChar(toChar);
    this.log(`${this.displayName(m)}が${ch.name}に情報・アイテムを1つ渡しました`);
    if (mem) this.hooks.fx(this, [mem.id], { kind: 'item', itemId, title: `${this.displayName(m)}から「${it.name}」を受け取りました` });
    this.settle();
  }

  playerShare(m: Member, itemId: string, toChars: string[]) {
    const { st, it } = this.ownItem(m, itemId);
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
        return !!target && st.holder === target;
      }
      case 'vote':
        return this.d.votes[c.phase]?.result === c.option;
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
        if (a.op === 'stop') this.d.timer = { running: false };
        else if (a.op === 'start' && a.seconds) this.d.timer = { running: true, endsAt: Date.now() + a.seconds * 1000, total: a.seconds * 1000 };
        else if (a.op === 'add' && a.seconds) this.addTime(a.seconds);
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
        if (a.message) this.hooks.discord(this, { type: 'message', text: this.renderText(a.message) });
        return;
    }
  }

  playSe(assetRef: string, to: string[] | 'all') {
    const url = this.mediaUrl(assetRef);
    if (url) this.hooks.fx(this, to, { kind: 'se', url });
  }

  // -------------------------------------------------------------------
  // タイマー
  // -------------------------------------------------------------------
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
        const s = seconds ?? ph?.timer ?? 0;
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
    const t = this.d.timer;
    if (!t.running || !t.endsAt || now < t.endsAt) return;
    this.d.timer = { running: false, remaining: 0, total: t.total };
    this.log('時間になりました');
    this.system('時間になりました');
    this.toast('all', '時間になりました');
    this.hooks.discord(this, { type: 'timer' });
    const ph = this.phase();
    if (ph && this.d.status === 'playing' && this.effAdvance(ph) === 'timer') this.pendingJump = { next: true };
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
