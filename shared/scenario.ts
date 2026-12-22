// =====================================================================
// シナリオ形式（エディターで作り、サーバーで遊ぶデータ）
// =====================================================================

export const SCENARIO_FORMAT = 'scenarium/1'; // 形式名は検査しないので、以前の 'nazotaku/1' のファイルも読み込める

export type VarValue = boolean | number | string;
export type Cmp = 'truthy' | 'falsy' | '==' | '!=' | '>' | '>=' | '<' | '<=';

/** 条件。盤面のボタンの表示条件・分岐・台本の @if などで使う */
export type Condition =
  | { op: 'var'; var: string; cmp?: Cmp; value?: VarValue; char?: string }
  | { op: 'has'; item: string; char?: string } // char: 'any'(誰か) | 'actor'(押した人・見ている人) | キャラID
  | { op: 'vote'; phase: string; option: string; rank?: number }
  | { op: 'voteCount'; phase: string; option: string; cmp: Cmp; value: number }
  | { op: 'voteOutcome'; phase: string; decided: boolean }
  | { op: 'ballot'; phase: string; char: string; option: string } // そのキャラがその選択肢に投票した
  | { op: 'clicked'; element: string; char?: string }
  | { op: 'visited'; phase: string }
  | { op: 'at'; location: string; char?: string } // その場所にいる（char: 'actor' | キャラID）
  | { op: 'mode'; mode: 'gm' | 'gmless' } // GMがいる部屋か
  | { op: 'char'; char: string } // 押した人・見ている人がそのキャラ（GMと観戦者は常に当てはまる扱い）
  | { op: 'hasHo'; handout: string; char?: string } // HOを受け取っている
  | { op: 'and'; conds: Condition[] }
  | { op: 'or'; conds: Condition[] }
  | { op: 'not'; cond: Condition };

/** 処理。ボタンを押した時・フェーズの開始/終了時・選択肢などで実行される */
export type Action =
  | { do: 'give'; item: string; to: string } // to: 'actor' | 'public' | キャラID
  | { do: 'take'; item: string }
  | { do: 'reveal'; item: string }
  | { do: 'set'; var: string; value: VarValue; char?: string }
  | { do: 'add'; var: string; value: number; char?: string } // char: 'actor' | 'all' | キャラID
  | { do: 'show'; to: string; title?: string; text?: string; image?: string; item?: string }
  | { do: 'goto'; phase: string }
  | { do: 'next' }
  | { do: 'bgm'; asset: string | null }
  | { do: 'se'; asset: string; to?: string }
  | { do: 'bg'; asset: string | null }
  | { do: 'log'; text: string }
  | { do: 'if'; cond: Condition; then: Action[]; else?: Action[] }
  | { do: 'timer'; op: 'start' | 'stop' | 'add'; seconds?: number }
  | { do: 'timerPool'; pool: string; op: 'add' | 'set'; seconds: number }
  | { do: 'move'; location: string; who?: string } // 場所へ移動（who: 'actor' | 'all' | キャラID）
  | { do: 'discord'; voice?: 'keep' | 'main' | 'private'; mute?: 'keep' | 'all' | 'none'; message?: string }
  | { do: 'handout'; handout: string; to?: string } // HOを配る（to: 'owner'(持ち主) | 'all' | 'actor' | キャラID）
  | { do: 'cutin'; cutin?: string; text?: string; image?: string; to?: string } // カットイン（型の名前か、文字だけ）
  | { do: 'random'; var: string; kind: 'dice' | 'lottery'; sides?: number; items?: string[]; char?: string; show?: boolean }; // ダイス・くじ引き

export type ActionType = Action['do'];

export interface AudioSettings {
  volume?: number; // 0〜100（端末の音量設定に掛ける）
  loop?: boolean; // 未設定ならBGMだけ繰り返す
  fadeIn?: number;
  fadeOut?: number;
}

export interface Asset extends AudioSettings {
  id: string;
  name: string;
  kind: 'image' | 'audio' | 'video' | 'pdf';
  allowSkip?: boolean;
  file: string; // シナリオフォルダからの相対パス（assets/xxx.png）
  sourceFile?: string; // 翻訳版でも元のファイル名を台本の参照に使う
}

export interface Sprite {
  name: string; // 表情名（笑顔・怒り など）
  asset: string;
}

export interface Character {
  id: string;
  name: string;
  kana?: string;
  aliases?: string[]; // 台本で使う呼び名（「蒼司」「橘」など）
  color?: string;
  portrait?: string; // 立ち絵・アイコンの素材ID
  face?: string; // 顔の小さい画像（無ければ立ち絵）
  characterSelectImage?: string;
  speakingImage?: string;
  idleImage?: string;
  readingImage?: string;
  tokenImage?: string;
  standing?: { x: number; bottom: number; scale: number };
  variants?: { id: string; condition: Condition; name?: string; image?: string; face?: string; readingImage?: string; tokenImage?: string }[];
  missions?: { id: string; title: string; description?: string; score: number; condition: Condition }[];
  showInCast?: boolean;
  gmPriority?: boolean;
  sprites?: Sprite[];
  profile?: string; // 公開プロフィール
  handout?: string; // HO（本人だけが読める）
  goals?: string; // 目標（本人だけが読める）
  playable: boolean; // false = NPC
  /** NPCのセリフを読むPL（キャラID）。GMがいる部屋ではGM */
  reader?: string;
}

/** HO（ハンドアウト）。キャラの最初のHOとは別に、あとから配る物 */
export interface Handout {
  pdf?: string;
  background?: string;
  id: string;
  name: string;
  char?: string; // 持ち主（キャラID）。空 = 持ち主なし（配る時に相手を決める）
  text: string;
  atStart?: boolean; // ゲーム開始時に持ち主（いなければ全員）へ配る
}

/** キーの時刻はカットイン全体の％。移動量は画面の幅と高さに対する％。 */
export interface CutinKey {
  at: number;
  x?: number;
  y?: number;
  rotate?: number;
  scale?: number;
  opacity?: number;
}

export interface CutinPart {
  id: string;
  kind: 'text' | 'image' | 'shape';
  text?: string;
  image?: string;
  shape?: 'rect' | 'ellipse' | 'diamond' | 'slash';
  color?: string;
  size?: number;
  x: number; // 中心
  y: number;
  w: number;
  h: number;
  rotate?: number;
  opacity?: number;
  motion?: 'none' | 'fade' | 'slide' | 'rise' | 'pop' | 'flash' | 'custom';
  keys?: CutinKey[];
}

/** カットインの型（台本の <カットイン:型の名前> や処理から出す） */
export interface CutinTemplate {
  id: string;
  name: string;
  style: 'band' | 'slash' | 'card' | 'center' | 'layers';
  layers?: CutinPart[]; // 配列の先頭がいちばん奥
  text?: string; // {キャラ名} {セリフ} {文字} が使える
  image?: string;
  se?: string;
  color?: string; // 帯の色
  fg?: string; // 文字の色
  seconds?: number; // 表示する秒数（既定 2）
}

/** 時間で動く処理（「残り5分のお知らせ」など）。フェーズに入るたびに1回ずつ動く */
export interface PhaseTrigger {
  id: string;
  name: string; // 台本の <CUE:名前> でも動かせる
  /** いつ動くか：フェーズが始まってからの秒数 / タイマーの残り秒数 / 台本の合図だけ */
  when: 'elapsed' | 'remaining' | 'cue';
  seconds?: number;
  cond?: Condition | null;
  actions: Action[];
}

export type ItemKind = 'info' | 'item' | 'material';

export interface CardAction {
  id: string;
  label: string;
  publicOnly?: boolean;
  condition?: Condition | null;
  actions: Action[];
  hotspot?: { x: number; y: number; width: number; height: number; priority?: number; presentationMode?: 'visible' | 'invisible' | 'image'; imageId?: string };
}

export interface Item {
  id: string;
  name: string;
  kind: ItemKind;
  text?: string;
  image?: string;
  initial?: string; // '' = 誰も持っていない / 'public' = 最初から公開 / キャラID = 最初から所持
  revealable?: boolean; // 持ち主が全体公開できる（既定 true）
  transferable?: boolean; // 持ち主が他人に渡せる（既定 true）
  showable?: boolean;
  frontImage?: string;
  confirmMessage?: string;
  helpHidden?: string;
  helpRevealed?: string;
  hoverImage?: boolean;
  exclusive?: boolean; // 調査の山札は既定で先着1人
  takeOut?: boolean;
  acquireCondition?: Condition | null;
  acquireCost?: { flagId: string; amount: number };
  lockedMessage?: string;
  ownerMode?: 'finder' | 'none';
  revealMode?: 'private' | 'public' | 'target';
  targetId?: string;
  tab?: string;
  clueActions?: CardAction[];
}

export interface Variable {
  id: string;
  name: string;
  type: 'flag' | 'number' | 'text';
  initial: VarValue;
  perCharacter?: boolean; // キャラごとに別の値（調査ポイントなど）
  visible?: boolean; // プレイヤーに見せる
}

// ---------------------------------------------------------------------
// 画面（好きな位置に置けるボタン・画像・テキストなど）
// ---------------------------------------------------------------------

export type ElementType = 'button' | 'image' | 'text' | 'item' | 'panel' | 'character' | 'input' | 'system' | 'status';

export interface CharacterStatus {
  characters?: string[]; // 空なら全PC
  vertical?: boolean;
  variableIds?: string[]; // 指定したキャラごとの数値とフラグはこの欄を見る人に公開
  cards?: 'none' | 'all' | 'takeOut' | 'tab';
  tab?: string;
  meetingLocations?: string[];
}

/** システムボタン：資料やメモを開く・準備完了・次へ など。作者が好きな位置・見た目で置ける */
export type SystemKind = 'docs' | 'chars' | 'tutorial' | 'settings' | 'ready' | 'advance' | 'voice' | 'timer' | 'progress';

export const SYSTEM_LABEL: Record<SystemKind, string> = {
  docs: '資料',
  chars: 'キャラ',
  tutorial: 'チュートリアル',
  settings: '設定',
  ready: '準備完了',
  advance: '次へ',
  voice: '通話に入る',
  timer: 'タイマー',
  progress: '進み具合',
};

export const SYSTEM_HELP: Record<SystemKind, string> = {
  docs: '自分のHO・目標・手に入れた情報や資料を開く',
  chars: 'キャラクターの紹介を開く',
  tutorial: '今の画面で使える操作を図入りで案内します。ボタンの名前は変更できます。説明は自動で切り替わります。',
  settings: '音量（BGM・効果音・通話）、ノイズキャンセル、全画面表示',
  ready: '準備完了／取り消し（準備完了で進むフェーズの時だけ出ます）',
  advance: '次へ進む（その人が進められる時だけ出ます。台本の文章はテキスト欄のクリックで進みます）',
  voice: '通話に入る。入った後は、押すたびにマイクのオン・オフが切り替わります（Discordで話す部屋では、ボイスチャンネルを開きます）',
  timer: '残り時間（タイマーが動いている時だけ出ます）',
  progress: '選んだ場面を横に並べ、今の場面と通過した場面を示します。先の場面も表示するため、ネタバレのない短い名前にしてください。',
};

export interface ElementStyle {
  bg?: string;
  fg?: string;
  size?: number; // 文字サイズ（画面の高さに対する%）
  radius?: number; // 角の丸み（px相当）
  opacity?: number; // 0〜1
  border?: string;
  align?: 'left' | 'center' | 'right';
  shadow?: boolean;
}

export interface ScreenElement {
  arrangement?: { group: string; order: number }; // 編集時のカードとグループ見出しの並び
  pinned?: boolean; // 盤面を拡大しても画面に固定する
  movable?: boolean; // プレイ中の移動。情報・アイテムは既定でオン
  answerGroups?: { answers: string[]; actions: Action[] }[];
  id: string;
  type: ElementType;
  status?: CharacterStatus;
  sys?: SystemKind; // システムボタンの種類
  milestones?: { phase: string; label: string }[];
  name?: string; // エディター上の名前
  x: number; // 画面に対する%（左上基準）
  y: number;
  w: number;
  h: number;
  label?: string;
  sub?: string;
  asset?: string;
  item?: string;
  character?: string;
  asToken?: boolean;
  style?: ElementStyle;
  visibleTo?: string[]; // 空 = 全員 / 'gm' 'spectator' キャラID
  showIf?: Condition | null;
  enableIf?: Condition | null;
  once?: 'none' | 'perChar' | 'global';
  hideWhenDone?: boolean;
  cost?: { var: string; amount: number } | null;
  gives?: string[]; // 調査カードの山（上から順に、まだ誰も持っていない物を1枚渡す）
  deck?: { // 未指定なら従来の調査カード
    mode: 'order' | 'random' | 'choose';
    dealer?: boolean; // GMが受取人を選ぶ
    remove?: boolean; // 既定は全員の山から取り除く
    limit?: number; // PCごとの上限
    reveal?: 'private' | 'public'; // 未指定ならカード側の設定
  };
  inspect?: boolean; // 盤面の情報・アイテムを直接調べられる
  onClick?: Action[]; // 押した時（解答入力なら正解した時）
  answers?: string[]; // 解答入力の正解（サーバーだけが持つ）
  onWrong?: Action[]; // 解答入力で不正解の時
}

export interface Screen {
  zoomable?: boolean;
  moveCards?: boolean;
  gridSize?: number; // 盤面の幅・高さに対する%。未指定は吸着しない
  background?: string;
  elements: ScreenElement[];
}

// ---------------------------------------------------------------------
// フェーズ
// ---------------------------------------------------------------------

export type PhaseKind = 'script' | 'charSelect' | 'handout' | 'board' | 'explore' | 'vote' | 'free';

/** 場所（ADVの部屋）。探索フェーズで自由に行き来でき、通話も同じ場所の人どうしに切り替わる */
export interface Location {
  id: string;
  name: string;
  description?: string; // 入った時に表示する説明
  screen: Screen; // 背景とボタンなど
  voice?: boolean; // この場所にいる人だけで話す（既定 true。false なら全体の通話のまま）
  voiceGroup?: string; // 通話をまとめる名前。同じ名前の場所の人どうしは話せる（Discordでは1つのボイスチャンネル「📍 名前」を使い、その中の移動では入退室の音が鳴らない）
  hidden?: boolean; // 移動メニューに出さない（ボタンの「場所へ移動」でだけ行ける）
  capacity?: number;
  allowedCharacterIds?: string[];
  initialCharacterIds?: string[];
  showIf?: Condition | null; // 移動できる条件
  onEnter?: Action[]; // 入った時の処理
}

export interface ExploreConfig {
  locations: string[]; // 行ける場所（空 = すべて）
  start?: string; // このフェーズが始まった時に全員がいる場所（空 = そのまま）
  menu: boolean; // 移動メニューを出す
  showOthers: boolean; // 誰がどこにいるかを見せる
}
export type AdvanceMode = 'gm' | 'ready' | 'timer' | 'auto';

export interface Branch {
  cond: Condition;
  phase: string;
}

export type Next =
  | { type: 'next' }
  | { type: 'goto'; phase: string }
  | { type: 'branch'; branches: Branch[]; else: string }
  | { type: 'end' };

export interface VoteOption {
  id: string;
  label: string;
  sourceLabel?: string; // 翻訳後も原文の台本から参照できるよう、部屋の作成時だけ保持
  condition?: Condition | null;
}

export type TieRule =
  | { type: 'runoff'; maxRounds: number }
  | { type: 'characterBallot'; characterId: string }
  | { type: 'candidateGroup' | 'candidatePriority'; candidateIds: string[]; label?: string }
  | { type: 'allow' };

export interface VoteRule {
  id: string;
  mode: 'winner' | 'ballot';
  voterId?: string;
  choiceId: string;
  flagId: string;
  operation: 'set' | 'add' | 'subtract';
  value: number;
}

export interface VoteConfig {
  title?: string;
  question: string;
  sourceQuestion?: string;
  subtitle?: string;
  layout?: 'horizontal' | 'vertical';
  options: 'characters' | 'free' | VoteOption[];
  tie: 'gm' | 'random' | 'none';
  showVoters: boolean;
  tieRules?: TieRule[];
  allowSelf?: boolean;
  allowAbstain?: boolean;
  minSelections?: number;
  multiple?: number;
  eligibleCharacterIds?: string[];
  ineligibleVisibility?: 'view' | 'hidden';
  voteWeights?: Record<string, number>;
  resultVisibility?: 'counts' | 'winner' | 'hidden';
  deadlineSeconds?: number;
  timeoutOption?: string;
  autoAdvance?: boolean;
  resultFlagId?: string;
  storeRank?: number;
  resultRules?: VoteRule[];
  resultCutin?: string;
}

export interface PhaseDiscord {
  voice: 'keep' | 'main' | 'private';
  mute: 'keep' | 'all' | 'none';
  message?: string;
}

export interface TimerPool {
  id: string;
  name: string;
  initialSeconds: number;
  expiryEffects?: Action[];
  expirySe?: string;
  display?: 'always' | 'present' | 'hidden';
}

export const SCENE_MARKS = { search: '調査', debate: '議論', vote: '投票', reading: '読み合わせ', present: '推理発表', rest: '休憩' };
export type ConfirmBy = 'gm' | 'all' | 'auto';

export interface ReadingGroup {
  id: string;
  name: string;
  body: string;
  characters?: string[];
  locations?: string[];
  bgm?: string | null;
}

export interface PhaseGame {
  source: 'url' | 'html';
  content: string;
  mode: 'each' | 'single' | 'shared';
  character?: string;
  scoreVar?: string;
  results: { code: string; actions: Action[] }[];
  onTimeout?: Action[];
  onSkip?: Action[];
}

/** この場面だけで読む資料。common は全員向けの資料、ほかは指定PC向け。 */
export interface DocumentPage {
  kind: 'common' | 'material' | 'handout';
  ref: string;
  character?: string;
}

export interface PhaseDocuments {
  pages: DocumentPage[];
  showOwn?: boolean; // キャラクターの最初のHOも表示する（既定 true）
  showReady?: boolean;
  showFaces?: boolean;
  paper?: string;
  inset?: number;
}

export interface Phase {
  documents?: PhaseDocuments;
  game?: PhaseGame;
  boardSetId?: string; // 自由盤面のみ。背景は各フェーズの画面のものを使う
  id: string;
  name: string;
  kind: PhaseKind;
  body?: string; // 読み合わせ（ADV）なら台本、それ以外は説明文
  guide?: string; // 進行ガイド（GMだけに見える）
  gmlessGuide?: string; // GMレスのとき全員に見せる手引き
  readingGroups?: ReadingGroup[];
  timer?: number; // 秒
  timerPoolId?: string; // 設定時は通常のタイマーの代わりに共有する
  timerStartsAfterReady?: boolean;
  timerStartBy?: ConfirmBy;
  autoAdvanceOnTimeout?: boolean;
  startInstruction?: string;
  progressLabel?: string;
  skipIfUnassigned?: string; // 指定したPCが未配役なら、入場前に次の場面へ
  sceneMark?: keyof typeof SCENE_MARKS;
  chapterTitle?: { label?: string; title?: string; imageRef?: string; seconds?: number; voiceRef?: string; holdForGm?: boolean };
  progressFlow?: { startGate?: boolean; startText?: string; startLabel?: string; endGate?: boolean; endText?: string; endLabel?: string; fade?: boolean; gmOnly?: boolean };
  introCloseBy?: ConfirmBy;
  gmNextLabel?: string;
  startCutin?: string;
  seId?: string;
  endSeId?: string;
  stopBgmOnExit?: boolean;
  inheritPreviousBackground?: boolean;
  backgroundFit?: 'contain' | 'cover';
  backgroundScale?: number;
  backgroundX?: number;
  backgroundY?: number;
  advance: AdvanceMode;
  /** 地の文・NPCのセリフを「次へ」で進める人（台本の @読み手 で場面ごとに変えられる）。'host' は以前の設定（今は「誰でも」と同じ） */
  narrator?: 'gm' | 'anyone' | 'char' | 'host';
  narratorChar?: string; // narrator が 'char' の時のキャラ
  bgm?: string | null; // undefined = そのまま / null = 止める
  isEnding?: boolean;
  endingName?: string;
  screen?: Screen;
  explore?: ExploreConfig;
  vote?: VoteConfig;
  /** 各フェーズ固有の投票の後に、共通の投票を順に開く */
  voteIds?: string[];
  next: Next;
  onEnter?: Action[];
  onExit?: Action[];
  discord?: PhaseDiscord;
  /** 時間で動く処理・台本の合図（<CUE:名前>）で動く処理 */
  triggers?: PhaseTrigger[];
}

export interface ScenarioMeta {
  title: string;
  shortTitle?: string;
  hashtag?: string;
  description?: string;
  author?: string;
  playersMin: number;
  playersMax: number;
  durationMin?: number;
  gmMode: 'gm' | 'gmless' | 'both';
  endRevealAll?: boolean;
  allowSpotlight?: boolean;
  cover?: string;
}

/** 任意で開くHTML。結果を進行に反映する場合は自由フェーズのgameを使う。 */
export interface ScenarioProgram {
  id: string;
  label: string;
  place: 'title' | 'docs' | 'overlay';
  phase?: string;
  content: string;
}

export interface ScenarioLook {
  programs?: ScenarioProgram[];
  titleLogo?: string;
  logoMotion?: 'none' | 'fade' | 'slide' | 'zoom' | 'shine' | 'reveal';
  lobbyPosition?: 'top' | 'center' | 'bottom';
  theme?: 'ink' | 'paper' | 'ocean' | 'rose' | 'forest' | 'mono';
  nextImage?: string;
  endCard?: { shape: 'wide' | 'portrait' | 'square' | 'photo'; background?: string; showCast?: boolean; showEnding?: boolean; showDate?: boolean };
  titleBg?: string;
  titleBgm?: string;
  accent?: string;
  font?: 'gothic' | 'mincho';
  textWindow?: 'dark' | 'light' | 'glass';
  /** 読み合わせの「次へ」の区切り：1行ごと（以前の書き方）／空行まで（段落ごと）。未設定は1行ごと */
  textUnit?: 'line' | 'paragraph';
  /** セリフを言ったキャラの立ち絵を自動で出す */
  autoSprite?: boolean;
  /** 同時に出す立ち絵の数（自動で出す時。1〜8） */
  maxSprites?: number;
  /** 文字送りの速さ（1文字のミリ秒。0 = 一度に全部） */
  textSpeed?: number;
}

export interface Scenario {
  boardSets?: { id: string; name: string; screen: Screen }[];
  translations?: Partial<Record<'en' | 'ko' | 'zh-TW', Record<string, string>>>;
  format: string;
  id: string;
  updatedAt?: number;
  meta: ScenarioMeta;
  look: ScenarioLook;
  assets: Asset[];
  characters: Character[];
  items: Item[];
  variables: Variable[];
  phases: Phase[];
  timerPools?: TimerPool[];
  votes?: (VoteConfig & { id: string })[];
  locations?: Location[];
  /** 全フェーズ共通の画面（資料・設定などのボタン）。無ければ defaultHud() */
  hud?: Screen;
  /** あとから配るHO（キャラの最初のHOとは別） */
  handouts?: Handout[];
  /** カットインの型 */
  cutins?: CutinTemplate[];
}

// =====================================================================
// 表示名
// =====================================================================

export const PHASE_KIND_LABEL: Record<PhaseKind, string> = {
  script: '読み合わせ（ADV）',
  charSelect: 'キャラ選択',
  handout: 'HO読み込み',
  board: '自由盤面（調査）',
  explore: '探索（場所を移動）',
  vote: '投票',
  free: '自由（議論・待機）',
};

/** 一覧で種類を見分けるための短い文字タグ */
export const PHASE_KIND_TAG: Record<PhaseKind, string> = {
  script: '台本',
  charSelect: '配役',
  handout: 'HO',
  board: '調査',
  explore: '探索',
  vote: '投票',
  free: '自由',
};

export const ADVANCE_LABEL: Record<AdvanceMode, string> = {
  gm: 'GMが進める',
  ready: '全員が「準備完了」で進む',
  timer: 'タイマー終了で進む',
  auto: '終わったら自動で進む',
};

export const ELEMENT_LABEL: Record<ElementType, string> = {
  button: 'ボタン',
  image: '画像',
  text: 'テキスト',
  item: '情報・アイテム',
  panel: '透明パネル',
  character: 'キャラクター',
  status: 'キャラの状態',
  input: '解答入力',
  system: 'システムボタン',
};

export const ITEM_KIND_LABEL: Record<ItemKind, string> = {
  info: '情報',
  item: 'アイテム',
  material: '資料',
};

// =====================================================================
// ユーティリティ
// =====================================================================

export function newId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const time = Date.now().toString(36).slice(-3);
  return `${prefix}_${time}${rand}`;
}

export function normalizeName(s: string): string {
  return s.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}

/** 謎の答え合わせ用：全角半角・ひらがなカタカナ・大文字小文字・空白や記号の違いを無視 */
export function normalizeAnswer(s: string): string {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
    .replace(/[\s、。・,.!?！？「」『』（）()[\]【】"'`~〜ー\-]/g, '');
}

/** IDまたは名前で探す */
export function findRef<T extends { id: string; name: string }>(list: T[], ref: string | undefined | null): T | undefined {
  if (!ref) return undefined;
  const byId = list.find((x) => x.id === ref);
  if (byId) return byId;
  const n = normalizeName(ref);
  return list.find((x) => normalizeName(x.name) === n);
}

/** 素材をID・名前・ファイル名で探す */
export function findAsset(assets: Asset[], ref: string | undefined | null): Asset | undefined {
  if (!ref) return undefined;
  const hit = findRef(assets, ref);
  if (hit) return hit;
  const n = normalizeName(ref);
  return assets.find((a) => {
    const source = a.sourceFile ?? a.file;
    const base = source.split('/').pop() ?? source;
    return normalizeName(base) === n || normalizeName(base.replace(/\.[^.]+$/, '')) === n;
  });
}

/** 台本でキャラを指す名前の候補（フルネーム・読み・呼び名・姓・名） */
export function characterNames(c: Character): string[] {
  const names = new Set<string>();
  names.add(c.name);
  if (c.kana) names.add(c.kana);
  for (const a of c.aliases ?? []) if (a.trim()) names.add(a.trim());
  const parts = c.name.split(/[\s　・]+/).filter(Boolean);
  if (parts.length > 1) for (const p of parts) names.add(p);
  return [...names];
}

export function findCharacter(chars: Character[], ref: string | undefined | null): Character | undefined {
  if (!ref) return undefined;
  const direct = findRef(chars, ref);
  if (direct) return direct;
  const n = normalizeName(ref);
  return chars.find((c) => characterNames(c).some((x) => normalizeName(x) === n));
}

export function formatSeconds(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

// =====================================================================
// 新規作成用のひな形
// =====================================================================

export function createPhase(kind: PhaseKind, name?: string): Phase {
  const base: Phase = {
    id: newId('ph'),
    name: name ?? PHASE_KIND_LABEL[kind],
    kind,
    advance: 'gm',
    next: { type: 'next' },
  };
  switch (kind) {
    case 'script':
      return { ...base, advance: 'gm', body: 'ここに台本を書きます。地の文はそのまま書きます。\n\nナレーション「セリフは キャラ名「……」 の形で書きます」\n\n空行で区切ったまとまりが、1回の「次へ」です。' };
    case 'charSelect':
      return { ...base, advance: 'auto', body: '演じるキャラクターを選んでください。' };
    case 'handout':
      return { ...base, advance: 'ready', timer: 300, body: '自分のHO（ハンドアウト）を読み込んでください。読み終わったら「準備完了」を押します。' };
    case 'board':
      return { ...base, advance: 'ready', timer: 600, body: '気になる場所を調べましょう。', screen: { elements: [] } };
    case 'vote':
      return {
        ...base,
        advance: 'auto',
        vote: { question: '犯人は誰？', options: 'characters', tie: 'gm', showVoters: true },
      };
    case 'free':
      return { ...base, advance: 'ready', timer: 600, body: '自由に話し合ってください。' };
    case 'explore':
      return { ...base, advance: 'ready', timer: 900, body: '行きたい場所を選んで移動しましょう。同じ場所にいる人とだけ話せます。', explore: { locations: [], menu: false, showOthers: true } };
  }
}

export function createElement(type: ElementType, x = 40, y = 40): ScreenElement {
  const el: ScreenElement = { id: newId('el'), type, x, y, w: 20, h: 12 };
  switch (type) {
    case 'button':
      return { ...el, label: 'ボタン', sub: '', style: { bg: '#2f2f33', fg: '#ffffff', size: 3.6, radius: 2, shadow: true }, once: 'none', onClick: [] };
    case 'image':
      return { ...el, w: 24, h: 24 };
    case 'text':
      return { ...el, w: 30, h: 10, label: 'テキスト', style: { fg: '#ffffff', size: 3.2, align: 'left' } };
    case 'item':
      return { ...el, w: 14, h: 22 };
    case 'panel':
      return { ...el, w: 16, h: 16, onClick: [] };
    case 'character':
      return { ...el, w: 18, h: 48 };
    case 'status':
      return { ...el, x:Math.min(x, 24), w:72, h:27, status:{}, style:{bg:'#1c1c1e', fg:'#f8f5ee',size:2.6,radius:2} };
    case 'input':
      return { ...el, w: 30, h: 10, label: '答えを入力', answers: [], once: 'global', onClick: [], onWrong: [], style: { bg: '#222224', fg: '#ffffff', size: 3.2, radius: 2 } };
    case 'system':
      return { ...el, w: 9, h: 6.5, sys: 'docs', label: SYSTEM_LABEL.docs, style: { bg: '#1c1c1e', fg: '#ffffff', size: 2.6, radius: 2 } };
  }
}

/** 共通の画面（全フェーズの上に出るボタン）の最初の配置。作者が動かしたり、消したり、見た目を変えたりできる */
export function defaultHud(): Screen {
  const st: ElementStyle = { bg: '#1c1c1e', fg: '#ffffff', size: 2.6, radius: 2 };
  const b = (id: string, sys: SystemKind, x: number, y: number, w: number, h: number, style: ElementStyle = st): ScreenElement => ({ id, type: 'system', sys, label: SYSTEM_LABEL[sys], x, y, w, h, style });
  return {
    elements: [
      b('hud_voice', 'voice', 46.5, 2, 10.5, 6.5),
      b('hud_timer', 'timer', 58, 2, 11, 6.5, { ...st, size: 3.4 }),
      b('hud_docs', 'docs', 70.5, 2, 8.5, 6.5),
      b('hud_chars', 'chars', 80, 2, 8.5, 6.5),
      b('hud_settings', 'settings', 89.5, 2, 8.5, 6.5),
      b('hud_ready', 'ready', 61, 89, 18, 8, { ...st, size: 3, bg: '#2f2f33' }),
      b('hud_advance', 'advance', 80, 89, 18, 8, { bg: '#c8a03c', fg: '#17140c', size: 3, radius: 2 }),
    ],
  };
}

export function createLocation(name = '新しい場所'): Location {
  return { id: newId('loc'), name, screen: { elements: [] }, voice: true };
}

/** 場所ごとの通話の分け方。「通話をまとめる」が同じ場所は1つになる */
export function locationVoiceGroups(locations: Location[]): { name: string; locationIds: string[] }[] {
  const groups = new Map<string, { name: string; locationIds: string[] }>();
  for (const loc of locations) {
    if (loc.voice === false) continue;
    const name = loc.voiceGroup?.trim();
    const key = name ? 'group:' + name : 'location:' + loc.id;
    const group = groups.get(key);
    if (group) group.locationIds.push(loc.id);
    else groups.set(key, { name: name || loc.name, locationIds: [loc.id] });
  }
  return [...groups.values()];
}

export type ScenarioTemplate = 'murder' | 'adv' | 'blank';

export function createScenario(id: string, title: string, template: ScenarioTemplate = 'murder'): Scenario {
  const sc: Scenario = {
    format: SCENARIO_FORMAT,
    id,
    updatedAt: Date.now(),
    meta: { title, playersMin: 3, playersMax: 4, durationMin: 90, gmMode: 'both', description: '' },
    look: { accent: '#c8a03c', font: 'gothic', textWindow: 'dark', textUnit: 'paragraph', autoSprite: true, maxSprites: 4 },
    assets: [],
    characters: [],
    items: [],
    variables: [],
    phases: [],
    locations: [],
  };
  if (template === 'blank') {
    sc.phases = [createPhase('script', 'はじまり')];
    return sc;
  }
  const point: Variable = { id: newId('v'), name: '調査ポイント', type: 'number', initial: 2, perCharacter: true, visible: true };
  if (template === 'adv') {
    sc.meta.playersMin = 1;
    sc.meta.playersMax = 4;
    sc.meta.gmMode = 'gmless';
    sc.phases = [createPhase('charSelect', 'キャラ選択'), createPhase('script', '第1章'), createPhase('script', 'エンディング')];
    sc.phases[2].isEnding = true;
    return sc;
  }
  sc.variables = [point];
  const vote = createPhase('vote', '投票');
  const endA = createPhase('script', 'エンディング：真相');
  endA.isEnding = true;
  endA.body = 'ナレーション「真相にたどり着いた……」';
  const endB = createPhase('script', 'エンディング：迷宮入り');
  endB.isEnding = true;
  endB.body = 'ナレーション「真相は闇の中……」';
  const fin = createPhase('free', '終わり');
  fin.body = 'お疲れさまでした！感想戦をどうぞ。';
  fin.advance = 'gm';
  fin.timer = undefined;
  fin.next = { type: 'end' };
  endA.next = { type: 'goto', phase: fin.id };
  endB.next = { type: 'goto', phase: fin.id };
  vote.next = { type: 'branch', branches: [], else: endB.id };
  const board = createPhase('board', '調査');
  board.onEnter = [{ do: 'set', var: point.id, value: 2, char: 'all' } as Action];
  sc.phases = [
    createPhase('charSelect', 'キャラ選択'),
    { ...createPhase('script', 'オープニング'), body: 'ナレーション「物語が始まる……」' },
    createPhase('handout', 'HO読み込み'),
    board,
    createPhase('free', '議論'),
    vote,
    endA,
    endB,
    fin,
  ];
  return sc;
}

/** シナリオ一覧用の概要（ネタバレを含まない） */
export interface ScenarioSummary {
  id: string;
  title: string;
  shortTitle?: string;
  description?: string;
  author?: string;
  playersMin: number;
  playersMax: number;
  durationMin?: number;
  gmMode: 'gm' | 'gmless' | 'both';
  cover?: string; // 署名付きURL
  updatedAt?: number;
  phaseCount: number;
}

/** シナリオ一覧の1件（ログインしている人から見た情報） */
export interface ScenarioListItem extends ScenarioSummary {
  keyRequired?: boolean;
  languages?: string[];
  shared?: boolean;
  visibility: 'private' | 'public';
  mine: boolean;
  canEdit: boolean;
  ownerName?: string;
}
