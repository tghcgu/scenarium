// =====================================================================
// サーバー ⇔ ブラウザ の通信の型
// サーバーは「その人が見てよい情報だけ」を PlayView にして送る
// =====================================================================
import type { AdvanceMode, ElementStyle, ElementType, ItemKind, PhaseKind, VarValue, SystemKind } from './scenario';

export type Role = 'gm' | 'player' | 'spectator';
export type RoomStatus = 'lobby' | 'playing' | 'ended';
export type RoomMode = 'gm' | 'gmless';

export interface MemberV {
  id: string;
  name: string;
  avatar?: string;
  role: Role;
  charId?: string;
  online: boolean;
  ready: boolean;
  host: boolean;
  discord: boolean;
  virtual?: boolean;
}

export interface CharacterV {
  id: string;
  name: string;
  kana?: string;
  color?: string;
  portrait?: string;
  profile?: string;
  playable: boolean;
  memberId?: string;
}

export interface HandoutV {
  charId: string;
  handout?: string;
  goals?: string;
}

/** あとから配るHO（見られる物だけ） */
export interface HoV {
  id: string;
  name: string;
  text: string;
  charId?: string; // 持ち主
  given: boolean; // 配られている（GMには配る前の物も見える）
}

export interface ItemV {
  id: string;
  name: string;
  kind: ItemKind;
  text?: string;
  image?: string;
  holder: string | null; // キャラID
  public: boolean;
  mine: boolean;
  shared: string[];
  revealable: boolean;
  transferable: boolean;
  at?: number;
}

export interface ScriptLineV {
  n: number; // 表示順
  /** stop：文字の窓を出さずに止まる（mode: 何もない画面・全画面の画像・真ん中の文字・タイトル） */
  kind: 'say' | 'narr' | 'heading' | 'stop';
  mode?: 'blank' | 'full' | 'center' | 'title';
  name?: string;
  charId?: string;
  color?: string;
  text: string;
}

export interface ChoiceV {
  prompt?: string;
  options: { index: number; label: string; votes?: number }[];
  who: { mode: 'anyone' | 'gm' | 'vote' | 'char'; charId?: string; label: string };
  canChoose: boolean;
  myVote?: number;
  voted?: number;
  voterCount?: number;
}

export interface SpriteV {
  charId: string;
  image?: string;
  pos: 'left' | 'center' | 'right' | 'auto';
}

export interface ScriptV {
  lines: ScriptLineV[];
  pageStart: number;
  done: boolean;
  bg?: string;
  sprites: SpriteV[];
  /** <会話:…> 話していなくても暗くしないキャラ（'*' = 全員） */
  talk?: string[];
  /** <画像名> で置いた画像（x, y は真ん中の位置%、scale は画面の幅に対する%） */
  images?: { url: string; x: number; y: number; scale: number }[];
  /** <スチル:…> */
  still?: { url: string; fade?: boolean };
  /** <全画面:…> */
  full?: string;
  /** <ウェイト:秒> この時刻（サーバーの時計）まで「次へ」を押せない */
  waitUntil?: number;
  /** いま読む人。memberId があればその人だけが進められる。anyone なら誰でも */
  reader?: { kind: 'char' | 'narrator'; charId?: string; memberId?: string; name: string; anyone?: boolean; gm?: boolean };
  /** 何行目まで出たか（同時に「次へ」が押されても1行しか進まないように） */
  step: number;
  /** 「戻る」を押せる（最後に「次へ」を押した人とGM） */
  canBack: boolean;
  myTurn: boolean;
  canAdvance: boolean;
  choice?: ChoiceV;
}

export interface ElementV {
  id: string;
  type: ElementType;
  sys?: SystemKind;
  x: number;
  y: number;
  w: number;
  h: number;
  label?: string;
  sub?: string;
  image?: string;
  style?: ElementStyle;
  item?: { id: string; name: string; image?: string; kind: ItemKind; visible: boolean };
  charId?: string;
  clickable: boolean;
  disabled: boolean;
  done: boolean;
  cost?: { name: string; amount: number };
  hiddenFromMe?: boolean; // GMだけ：本来は見えない要素
  remaining?: number; // 調査カードの残り枚数
}

export interface ScreenV {
  bg?: string;
  elements: ElementV[];
}

export interface VoteV {
  question: string;
  options: { id: string; label: string; charId?: string }[];
  myVote?: string;
  canVote: boolean;
  voted: string[]; // memberId
  voterCount: number;
  closed: boolean;
  results?: { id: string; count: number; voters?: string[] }[];
  result?: string | null;
  needTieBreak: boolean;
}

export interface PhaseV {
  id: string;
  index: number;
  name: string;
  kind: PhaseKind;
  body?: string;
  advance: AdvanceMode;
  isEnding: boolean;
  endingName?: string;
  complete: boolean;
}

export interface TimerV {
  running: boolean;
  endsAt?: number;
  remaining?: number;
  total?: number;
}

export interface ChatV {
  id: string;
  ts: number;
  from?: string;
  to?: string[];
  text: string;
  kind: 'chat' | 'system' | 'dice';
}

export interface LogV {
  id: string;
  ts: number;
  text: string;
}

export interface VarV {
  id: string;
  name: string;
  type: 'flag' | 'number' | 'text';
  perCharacter: boolean;
  value?: VarValue;
  values?: Record<string, VarValue>;
}

export interface DiscordV {
  linked: boolean;
  guildName?: string;
  channels: boolean;
  botReady: boolean;
  mainVoiceUrl?: string; // Discordの全体ボイスチャンネルを開くリンク
  locVoice?: boolean; // 場所ごとのボイスがある
}

export interface LocationV {
  id: string;
  name: string;
  description?: string;
}

export interface LocationEntryV {
  id: string;
  name: string;
  here: boolean;
  voice: boolean;
  occupants?: { memberId: string; name: string; charId?: string; avatar?: string }[];
}

export interface PlayView {
  serverTime: number;
  room: {
    id: string;
    code: string;
    status: RoomStatus;
    mode: RoomMode;
    test: boolean;
    title: string;
    shortTitle?: string;
    hashtag?: string;
    description?: string;
    cover?: string;
    titleBg?: string;
    accent?: string;
    font?: 'gothic' | 'mincho';
    textWindow?: 'dark' | 'light' | 'glass';
    /** 文字送りの速さ（1文字のミリ秒。0 = 一度に全部） */
    textSpeed?: number;
    playersMin: number;
    playersMax: number;
    revealAll: boolean;
    allowGuests: boolean;
    endingName?: string;
    startedAt?: number;
    endedAt?: number;
    discord?: DiscordV;
  };
  me: {
    memberId: string;
    name: string;
    role: Role;
    charId?: string;
    host: boolean;
    gm: boolean;
    control: boolean;
    notes: string;
    vars: { name: string; value: VarValue }[];
  };
  test?: { viewAs: string; options: { memberId: string; label: string }[] };
  members: MemberV[];
  characters: CharacterV[];
  handouts: HandoutV[];
  hos: HoV[];
  items: ItemV[];
  phase?: PhaseV;
  phases?: { id: string; name: string; kind: PhaseKind; index: number }[];
  script?: ScriptV;
  screen?: ScreenV;
  /** 全フェーズ共通の画面（資料・設定・準備完了などのボタン） */
  hud: ElementV[];
  location?: LocationV;
  locations?: LocationEntryV[];
  moveMenu?: boolean;
  vote?: VoteV;
  timer: TimerV;
  ready: { enabled: boolean; mine: boolean; count: number; total: number };
  canAdvance: boolean;
  advanceLabel?: string;
  bgm: { id: string; url: string } | null;
  chat: ChatV[];
  log: LogV[];
  gm?: {
    guide?: string;
    vars: VarV[];
    items: ItemV[];
    /** このフェーズの「時間・合図で動く処理」（GMが手で動かせる） */
    triggers: { id: string; name: string; when: 'elapsed' | 'remaining' | 'cue'; seconds?: number; fired: boolean }[];
    /** HO（配った相手） */
    hos: { id: string; name: string; to: string[] | 'all' | null }[];
  };
}

// ---------------------------------------------------------------------
// ブラウザ → サーバー の操作
// ---------------------------------------------------------------------
export type ClientAction =
  | { t: 'ready'; value: boolean }
  | { t: 'advance'; step?: number }
  | { t: 'back' }
  | { t: 'choose'; index: number }
  | { t: 'chooseChar'; charId: string | null }
  | { t: 'vote'; option: string }
  | { t: 'click'; element: string; hud?: boolean }
  | { t: 'answer'; element: string; text: string; hud?: boolean }
  | { t: 'item.reveal'; item: string }
  | { t: 'item.give'; item: string; to: string }
  | { t: 'item.share'; item: string; to: string[] }
  | { t: 'chat'; text: string; to?: string[] }
  | { t: 'notes'; text: string }
  | { t: 'rename'; name: string }
  | { t: 'voice'; target: 'main' | 'private' }
  | { t: 'move'; location: string }
  | { t: 'test.viewAs'; memberId: string }
  // GM・進行役
  | { t: 'gm.start'; force?: boolean }
  | { t: 'gm.next' }
  | { t: 'gm.goto'; phase: string; line?: number }
  | { t: 'gm.timer'; op: 'start' | 'pause' | 'resume' | 'reset' | 'add'; seconds?: number }
  | { t: 'gm.assign'; member: string; charId: string | null }
  | { t: 'gm.randomAssign' }
  | { t: 'gm.role'; member: string; role: Role }
  | { t: 'gm.kick'; member: string }
  | { t: 'gm.item'; item: string; op: 'give' | 'take' | 'reveal' | 'hide'; to?: string }
  | { t: 'gm.var'; var: string; value: VarValue; char?: string }
  | { t: 'gm.vote'; op: 'close' | 'reopen' | 'decide'; option?: string }
  | { t: 'gm.popup'; to: string[] | 'all'; title?: string; text: string }
  | { t: 'gm.revealAll'; value: boolean }
  | { t: 'gm.end' }
  | { t: 'gm.restart' }
  | { t: 'gm.discord'; op: 'voice-main' | 'voice-private' | 'mute' | 'unmute' | 'setup' | 'cleanup' }
  | { t: 'gm.settings'; allowGuests?: boolean }
  | { t: 'gm.discordLink'; guildId: string; channelId?: string; channels?: boolean }
  | { t: 'gm.fire'; trigger: string }
  | { t: 'gm.handout'; handout: string; to: string };

export type Ack<T = unknown> = { ok: true; data?: T } | { ok: false; error: string };

export type FxEvent =
  | { kind: 'popup'; title?: string; text?: string; image?: string; item?: ItemV }
  | { kind: 'toast'; text: string; level?: 'info' | 'error' | 'success' }
  /** 効果音・ボイス。wait = 鳴り終わるまで「次へ」を押せない / voice = ボイスの流し方 / step = 鳴らした行 */
  | { kind: 'se'; url: string; key?: string; wait?: boolean; voice?: 'block' | 'skip' | 'keep'; step?: number }
  | { kind: 'sestop'; key: string | null }
  | { kind: 'cutin'; style: 'band' | 'slash' | 'card' | 'center'; text: string; image?: string; color?: string; fg?: string; seconds?: number }
  | { kind: 'kicked' };
