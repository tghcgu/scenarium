// =====================================================================
// 読み合わせ（ADV）台本の記法 → 実行用の命令列に変換する
// エディターのプレビューとサーバーの実行で同じものを使う
//
// 2つの書き方が使える（混ぜてもよい）
//   ・@コマンド（例: @背景 教室 / @BGM 放課後 / @立ち絵 成瀬 左）
//   ・<タグ>（例: <背景:教室> <BGM:放課後> <登場:成瀬> <SE:チャイム|待つ>）
// 「次へ」の区切りは、シナリオの設定で 1行ごと か 空行まで（段落ごと） を選ぶ
// =====================================================================
import type { Action, Cmp, Condition, PhaseTrigger, Scenario, VarValue } from './scenario';
import { findAsset, findCharacter, findRef, normalizeName } from './scenario';
import { findVote } from './voting';

export type SpritePos = 'left' | 'center' | 'right' | 'auto';
/** 文字の窓を出さずに止まる場面：何もない画面 / 全画面の画像 / 真ん中の大きな文字 / タイトル */
export type StopKind = 'blank' | 'full' | 'center' | 'title' | 'video';
/** ボイスの流し方：終わるまで次へ進めない（終わったら自動で次へ）／途中で次へ進める／流し続ける */
export type VoiceMode = 'block' | 'skip' | 'keep';

export interface ChoiceOption {
  label: string;
  actions: Action[];
  jump?: number; // 台本内ラベルへのジャンプ先（命令番号）
  jumpLabel?: string;
}

export type ChooserSpec = { mode: 'anyone' } | { mode: 'gm' } | { mode: 'vote' } | { mode: 'char'; char: string };

export type ScriptOp =
  | { k: 'say'; line: number; name: string; char?: string; text: string; expr?: string }
  | { k: 'narr'; line: number; text: string }
  | { k: 'heading'; line: number; text: string }
  | { k: 'stop'; line: number; mode: StopKind; text?: string; asset?: string }
  | { k: 'page'; line: number }
  | { k: 'bg'; line: number; asset: string | null }
  | { k: 'bgm'; line: number; asset: string | null }
  | { k: 'se'; line: number; asset: string; wait?: boolean; voice?: VoiceMode }
  | { k: 'sestop'; line: number; asset: string | null }
  | { k: 'show'; line: number; char: string; asset?: string; pos: SpritePos }
  | { k: 'hide'; line: number; char: string }
  | { k: 'talk'; line: number; chars: string[] | '*'; on: boolean }
  | { k: 'img'; line: number; asset: string; x?: number; y?: number; scale?: number }
  | { k: 'imgOff'; line: number; asset: string }
  | { k: 'full'; line: number; asset: string | null }
  | { k: 'still'; line: number; asset: string | null; fade?: boolean }
  | { k: 'wait'; line: number; seconds: number }
  | { k: 'ctrl'; line: number; who: string; temp?: boolean } // 'default' | キャラID
  | { k: 'cue'; line: number; name: string }
  | { k: 'cutin'; line: number; name: string; text?: string }
  | { k: 'act'; line: number; action: Action }
  | { k: 'choice'; line: number; who: ChooserSpec; prompt?: string; options: ChoiceOption[] }
  | { k: 'vote'; line: number; id: string; name: string }
  | { k: 'jmpIfNot'; line: number; cond: Condition; to: number }
  | { k: 'jmp'; line: number; to: number }
  | { k: 'reader'; line: number; who: string }; // 'anyone' | 'gm' | 'default' | 'char:<キャラID>'

export type DisplayOp = Extract<ScriptOp, { k: 'say' | 'narr' | 'heading' | 'stop' }>;

export interface ScriptError {
  line: number;
  message: string;
}

export interface ScriptProgram {
  ops: ScriptOp[];
  errors: ScriptError[];
}

export type ScriptContext = Pick<Scenario, 'characters' | 'items' | 'variables' | 'assets' | 'phases' | 'locations'> &
  Partial<Pick<Scenario, 'look' | 'handouts' | 'cutins' | 'timerPools' | 'votes'>>;

export function isDisplayOp(op: ScriptOp): op is DisplayOp {
  return op.k === 'say' || op.k === 'narr' || op.k === 'heading' || op.k === 'stop';
}

const NARRATOR_NAMES = ['ナレーション', 'ナレーター', 'na', 'n', '地の文', 'gm', 'ｇｍ'];

const CMD_ALIASES: Record<string, string> = {
  bg: 'bg', 背景: 'bg',
  bgm: 'bgm', 音楽: 'bgm',
  bgmstop: 'bgmstop', bgm停止: 'bgmstop', 音楽停止: 'bgmstop',
  se: 'se', 効果音: 'se',
  show: 'show', 立ち絵: 'show', 登場: 'show',
  hide: 'hide', 退場: 'hide', 立ち絵消去: 'hide',
  give: 'give', 配布: 'give', 渡す: 'give',
  take: 'take', 回収: 'take',
  reveal: 'reveal', 公開: 'reveal',
  set: 'set', 変数: 'set', フラグ: 'set',
  add: 'add', 加算: 'add', 増やす: 'add',
  popup: 'popup', ポップアップ: 'popup', 表示: 'popup',
  if: 'if', もし: 'if',
  elif: 'elif', elseif: 'elif', またはもし: 'elif',
  else: 'else', それ以外: 'else',
  endif: 'endif', end: 'endif', ここまで: 'endif', もし終わり: 'endif',
  page: 'page', 改ページ: 'page', clear: 'page',
  goto: 'goto', フェーズ移動: 'goto',
  next: 'next', 次のフェーズ: 'next',
  label: 'label', ラベル: 'label',
  jump: 'jump', ジャンプ: 'jump',
  choice: 'choice', 選択肢: 'choice',
  endchoice: 'endchoice', 選択肢終わり: 'endchoice',
  timer: 'timer', タイマー: 'timer',
  voice: 'voice', ボイス: 'voice',
  mute: 'mute', ミュート: 'mute',
  discord: 'discordmsg', discord通知: 'discordmsg', 通知: 'discordmsg',
  move: 'move', 移動: 'move', 場所移動: 'move',
  reader: 'reader', 読み手: 'reader', 読む人: 'reader', 進める人: 'reader',
  ho: 'ho', ho配布: 'ho',
  cutin: 'cutin', カットイン: 'cutin',
};

const POS_WORDS: Record<string, SpritePos> = {
  left: 'left', 左: 'left',
  center: 'center', 中央: 'center', 中: 'center', 真ん中: 'center',
  right: 'right', 右: 'right',
  auto: 'auto', 自動: 'auto',
};

const PUBLIC_WORDS = ['全員', '公開', 'public', 'all', 'みんな'];
const ALL_WORDS = ['全員', '全', 'all', '*', 'みんな'];
const NONE_WORDS = ['なし', 'none', '消す', 'clear', 'stop', '停止', 'off', '解除'];

function parseValue(raw: string): VarValue {
  const s = raw.trim().replace(/^["'「](.*)["'」]$/, '$1');
  const n = normalizeName(s);
  if (['true', 'はい', 'オン', 'on', 'yes', '真'].includes(n)) return true;
  if (['false', 'いいえ', 'オフ', 'off', 'no', '偽'].includes(n)) return false;
  const num = Number(s.normalize('NFKC'));
  if (s !== '' && Number.isFinite(num)) return num;
  return s;
}

interface Compiler {
  ctx: ScriptContext;
  ops: ScriptOp[];
  errors: ScriptError[];
  line: number;
  triggers: PhaseTrigger[];
}

function err(c: Compiler, message: string) {
  c.errors.push({ line: c.line, message });
}

function resolveVar(c: Compiler, ref: string): string {
  const v = findRef(c.ctx.variables, ref.trim());
  if (!v) {
    err(c, `変数「${ref.trim()}」が見つかりません（変数・フラグで作成してください）`);
    return ref.trim();
  }
  return v.id;
}

function resolveItem(c: Compiler, ref: string): string {
  const it = findRef(c.ctx.items, ref.trim());
  if (!it) {
    err(c, `情報・アイテム「${ref.trim()}」が見つかりません`);
    return ref.trim();
  }
  return it.id;
}

function resolveHandout(c: Compiler, ref: string): string {
  const ho = findRef(c.ctx.handouts ?? [], ref.trim());
  if (!ho) {
    err(c, `HO「${ref.trim()}」が見つかりません（HOで作成してください）`);
    return ref.trim();
  }
  return ho.id;
}

function resolvePhase(c: Compiler, ref: string): string {
  const ph = findRef(c.ctx.phases, ref.trim());
  if (!ph) {
    err(c, `フェーズ「${ref.trim()}」が見つかりません`);
    return ref.trim();
  }
  return ph.id;
}

function resolveLocation(c: Compiler, ref: string): string {
  const l = findRef(c.ctx.locations ?? [], ref.trim());
  if (!l) {
    err(c, `場所「${ref.trim()}」が見つかりません（場所で作成してください）`);
    return ref.trim();
  }
  return l.id;
}

function resolveAsset(c: Compiler, ref: string, kind: 'image' | 'audio' | 'video'): string {
  const a = findAsset(c.ctx.assets, ref.trim());
  if (!a) {
    err(c, `素材「${ref.trim()}」が見つかりません（素材でアップロードしてください）`);
    return ref.trim();
  }
  if (a.kind !== kind) err(c, `素材「${a.name}」は${kind === 'image' ? '画像' : kind === 'video' ? '動画' : '音声'}ではありません`);
  return a.id;
}

function resolveCharId(c: Compiler, ref: string): string | undefined {
  const ch = findCharacter(c.ctx.characters, ref.trim());
  if (!ch) err(c, `キャラクター「${ref.trim()}」が見つかりません`);
  return ch?.id;
}

function resolveTarget(c: Compiler, ref: string | undefined): string {
  if (!ref || !ref.trim()) return 'public';
  const r = ref.trim();
  if (PUBLIC_WORDS.includes(normalizeName(r))) return 'public';
  const ch = findCharacter(c.ctx.characters, r);
  if (!ch) {
    err(c, `キャラクター「${r}」が見つかりません`);
    return 'public';
  }
  return ch.id;
}

// ---------------------------------------------------------------------
// 条件式  例) 鍵を見た / 調査ポイント >= 2 / 所持:鍵 / 投票:投票=蒼司 / !フラグ && 所持:鍵
// ---------------------------------------------------------------------
export function parseCondition(c: Compiler, expr: string): Condition {
  const ors = expr.split(/\s*(?:\|\||または)\s*/).filter((s) => s.trim());
  if (ors.length > 1) return { op: 'or', conds: ors.map((s) => parseAnd(c, s)) };
  return parseAnd(c, expr);
}

function parseAnd(c: Compiler, expr: string): Condition {
  const ands = expr.split(/\s*(?:&&|かつ)\s*/).filter((s) => s.trim());
  if (ands.length > 1) return { op: 'and', conds: ands.map((s) => parseAtom(c, s)) };
  return parseAtom(c, expr);
}

function resolveVote(c: Compiler, ref: string) {
  const found = findVote(c.ctx, ref.trim());
  if (!found) err(c, `投票「${ref.trim()}」が見つかりません`);
  return found?.id ?? ref.trim();
}

function voteOptionId(c: Compiler, phaseId: string, optRef: string): string {
  const phase = findVote(c.ctx, phaseId);
  if (phase?.vote) {
    if (phase.vote.options === 'free') return optRef;
    if (phase.vote.options === 'characters') {
      const ch = findCharacter(c.ctx.characters, optRef);
      if (ch) return ch.id;
      err(c, `投票の選択肢「${optRef}」（キャラクター）が見つかりません`);
    } else {
      const o = findRef(phase.vote.options.map((x) => ({ id: x.id, name: x.label })), optRef)
        ?? phase.vote.options.find((x) => x.sourceLabel && normalizeName(x.sourceLabel) === normalizeName(optRef));
      if (o) return o.id;
      err(c, `投票の選択肢「${optRef}」が見つかりません`);
    }
  }
  return optRef;
}

function parseAtom(c: Compiler, raw: string): Condition {
  const s = raw.trim();
  if (!s) {
    err(c, '条件が空です');
    return { op: 'var', var: '', cmp: 'truthy' };
  }
  if (s.startsWith('!') || s.startsWith('！')) return { op: 'not', cond: parseAtom(c, s.slice(1)) };
  let m = /^not\s+(.+)$/i.exec(s);
  if (m) return { op: 'not', cond: parseAtom(c, m[1]) };

  m = /^(?:has|所持|持っている)\s*[:：]\s*(.+)$/i.exec(s);
  if (m) {
    const [itemRef, charRef] = m[1].split(/\s*[@＠]\s*/);
    const cond: Condition = { op: 'has', item: resolveItem(c, itemRef), char: 'any' };
    if (charRef) {
      const ch = findCharacter(c.ctx.characters, charRef);
      if (ch) cond.char = ch.id;
      else err(c, `キャラクター「${charRef}」が見つかりません`);
    }
    return cond;
  }

  m = /^(?:vote|投票)\s*[:：]\s*(.+?)\s*(?:==|=|＝)\s*(.+)$/i.exec(s);
  if (m) {
    const phaseId = resolveVote(c, m[1]);
    return { op: 'vote', phase: phaseId, option: voteOptionId(c, phaseId, m[2].trim()) };
  }

  m = /^(?:at|場所|居場所)\s*[:：]\s*(.+)$/i.exec(s);
  if (m) {
    const [locRef, charRef] = m[1].split(/\s*[@＠]\s*/);
    const cond: Condition = { op: 'at', location: resolveLocation(c, locRef), char: 'actor' };
    if (charRef) {
      const ch = findCharacter(c.ctx.characters, charRef);
      if (ch) cond.char = ch.id;
      else err(c, `キャラクター「${charRef}」が見つかりません`);
    }
    return cond;
  }

  m = /^(?:visited|通過|訪問済み)\s*[:：]\s*(.+)$/i.exec(s);
  if (m) return { op: 'visited', phase: resolvePhase(c, m[1]) };

  m = /^(?:clicked|押した|クリック済み)\s*[:：]\s*(.+)$/i.exec(s);
  if (m) return { op: 'clicked', element: m[1].trim(), char: 'any' };

  const n = normalizeName(s);
  if (n === 'gm' || n === 'gmあり') return { op: 'mode', mode: 'gm' };
  if (n === 'no-gm' || n === 'gmなし' || n === 'gmレス') return { op: 'mode', mode: 'gmless' };

  m = /^(.+?)\s*(==|!=|>=|<=|=|>|<|＝|≠|≧|≦|＞|＜)\s*(.+)$/.exec(s);
  if (m) {
    const cmpMap: Record<string, Cmp> = {
      '==': '==', '=': '==', '＝': '==', '!=': '!=', '≠': '!=', '>=': '>=', '≧': '>=', '<=': '<=', '≦': '<=', '>': '>', '＞': '>', '<': '<', '＜': '<',
    };
    return { op: 'var', var: resolveVar(c, m[1]), cmp: cmpMap[m[2]] ?? '==', value: parseValue(m[3]) };
  }
  return { op: 'var', var: resolveVar(c, s), cmp: 'truthy' };
}

/** ; や | で区切る（かっこの中は区切らない） */
function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(' || ch === '（') depth++;
    else if (ch === ')' || ch === '）') depth--;
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

/**
 * 本文の [[if:条件]] の条件。次の形が使える
 *   gm / no-gm / flag:名前>=1 / vote:投票フェーズ:1=選択肢 / ballot:投票フェーズ:キャラ=選択肢
 *   clue:情報@キャラ（@me = 見ている人、=0 で持っていない）/ ho:HO名@キャラ / pc:キャラ / not-pc:キャラ
 *   all;条件;条件 / any;条件;条件 / all(条件|条件) / any(条件|条件)
 *   それ以外は @もし と同じ書き方（調査ポイント >= 2 / 所持:鍵 など）
 */
export function parseTextCondition(c: Compiler, raw: string): Condition {
  const s = raw.trim().normalize('NFKC');
  let m = /^(all|any)\s*;(.*)$/i.exec(s);
  if (m) {
    const conds = splitTop(m[2], ';').map((x) => parseTextCondition(c, x));
    return { op: m[1].toLowerCase() === 'all' ? 'and' : 'or', conds };
  }
  m = /^(all|any)\s*\((.*)\)$/i.exec(s);
  if (m) {
    const conds = splitTop(m[2], '|').map((x) => parseTextCondition(c, x));
    return { op: m[1].toLowerCase() === 'all' ? 'and' : 'or', conds };
  }
  const low = s.toLowerCase();
  if (low === 'gm') return { op: 'mode', mode: 'gm' };
  if (low === 'no-gm' || low === 'nogm') return { op: 'mode', mode: 'gmless' };
  m = /^flag\s*:\s*(.+?)\s*(>=|<=|!=|==|=|>|<)\s*(.+)$/i.exec(s);
  if (m) {
    const cmp = ({ '>=': '>=', '<=': '<=', '!=': '!=', '==': '==', '=': '==', '>': '>', '<': '<' } as Record<string, Cmp>)[m[2]];
    return { op: 'var', var: resolveVar(c, m[1]), cmp, value: parseValue(m[3]) };
  }
  m = /^(?:flag|変数)\s*:\s*(.+)$/i.exec(s);
  if (m) return { op: 'var', var: resolveVar(c, m[1]), cmp: 'truthy' };
  m = /^vote\s*:\s*(.+?)\s*:\s*(\d+)\s*=\s*(.+)$/i.exec(s);
  if (m) {
    if (!Number(m[2])) err(c, '投票の順位は1以上で指定してください');
    const phaseId = resolveVote(c, m[1]);
    return { op: 'vote', phase: phaseId, option: voteOptionId(c, phaseId, m[3].trim()), rank: Number(m[2]) };
  }
  m = /^ballot\s*:\s*(.+?)\s*:\s*(.+?)\s*=\s*(.+)$/i.exec(s);
  if (m) {
    const phaseId = resolveVote(c, m[1]);
    return { op: 'ballot', phase: phaseId, char: resolveCharId(c, m[2]) ?? m[2], option: voteOptionId(c, phaseId, m[3].trim()) };
  }
  m = /^(clue|ho)\s*:\s*(.+?)(?:\s*@\s*(.+?))?(?:\s*=\s*([01]))?$/i.exec(s);
  if (m) {
    const who = m[3]?.trim();
    let char: string | undefined;
    if (!who) char = m[1].toLowerCase() === 'clue' ? 'any' : undefined;
    else if (who.toLowerCase() === 'me') char = 'actor';
    else char = resolveCharId(c, who) ?? who;
    const cond: Condition =
      m[1].toLowerCase() === 'clue' ? { op: 'has', item: resolveItem(c, m[2]), char } : { op: 'hasHo', handout: resolveHandout(c, m[2]), char };
    return m[4] === '0' ? { op: 'not', cond } : cond;
  }
  m = /^(not-pc|pc)\s*:\s*(.+)$/i.exec(s);
  if (m) {
    const chars = m[2].split(/[,、]/).map((x) => x.trim()).filter(Boolean);
    const conds: Condition[] = chars.map((x) => ({ op: 'char', char: resolveCharId(c, x) ?? x }));
    const any: Condition = conds.length === 1 ? conds[0] : { op: 'or', conds };
    return m[1].toLowerCase() === 'not-pc' ? { op: 'not', cond: any } : any;
  }
  return parseCondition(c, raw);
}

/** 条件の文字列を、エラーと一緒に変換する（本文の [[if:…]] をサーバーで判定する時に使う） */
export function compileCondition(expr: string, ctx: ScriptContext): { cond: Condition; errors: string[] } {
  const c: Compiler = { ctx, ops: [], errors: [], line: 0, triggers: [] };
  const cond = parseTextCondition(c, expr);
  return { cond, errors: c.errors.map((e) => e.message) };
}

/** 見ている人によって結果が変わる条件か（変わらない物は台本の分岐にできる） */
export function conditionUsesViewer(cond: Condition, ctx: Pick<Scenario, 'variables'>): boolean {
  switch (cond.op) {
    case 'char':
      return true;
    case 'has':
    case 'hasHo':
    case 'at':
      return cond.char === 'actor' || (cond.op === 'at' && !cond.char);
    case 'var': {
      const v = ctx.variables.find((x) => x.id === cond.var);
      return !!v?.perCharacter && (!cond.char || cond.char === 'actor');
    }
    case 'and':
    case 'or':
      return cond.conds.some((x) => conditionUsesViewer(x, ctx));
    case 'not':
      return conditionUsesViewer(cond.cond, ctx);
    default:
      return false;
  }
}

// ---------------------------------------------------------------------
// @コマンド → Action（選択肢の「->」の後ろでも使う）
// ---------------------------------------------------------------------
function parseActionCommand(c: Compiler, cmd: string, rest: string): Action | null {
  switch (cmd) {
    case 'give': {
      const parts = rest.split(/\s*(?:→|->|=>)\s*/);
      let itemRef: string;
      let targetRef: string | undefined;
      if (parts.length >= 2) [itemRef, targetRef] = parts;
      else {
        const toks = rest.trim().split(/\s+/);
        itemRef = toks[0] ?? '';
        targetRef = toks.slice(1).join(' ').replace(/^(?:に|to)\s*/i, '') || undefined;
      }
      if (!itemRef) {
        err(c, '@配布 には情報・アイテム名が必要です');
        return null;
      }
      return { do: 'give', item: resolveItem(c, itemRef), to: resolveTarget(c, targetRef) };
    }
    case 'ho': {
      const [hoRef, targetRef] = rest.split(/\s*(?:→|->|=>|[|｜])\s*/);
      if (!hoRef?.trim()) {
        err(c, '@HO配布 にはHOの名前が必要です');
        return null;
      }
      const a: Action = { do: 'handout', handout: resolveHandout(c, hoRef) };
      if (targetRef?.trim()) a.to = ALL_WORDS.includes(normalizeName(targetRef)) ? 'all' : (resolveCharId(c, targetRef) ?? 'owner');
      return a;
    }
    case 'take':
      return { do: 'take', item: resolveItem(c, rest) };
    case 'reveal':
      return { do: 'reveal', item: resolveItem(c, rest) };
    case 'set': {
      const m = /^(.+?)\s*(?:=|＝|\s)\s*(.+)$/.exec(rest.trim());
      if (m) return { do: 'set', var: resolveVar(c, m[1]), value: parseValue(m[2]) };
      if (!rest.trim()) {
        err(c, '@変数 には変数名が必要です');
        return null;
      }
      return { do: 'set', var: resolveVar(c, rest), value: true };
    }
    case 'add': {
      const toks = rest.trim().split(/\s+/);
      if (toks.length < 2) {
        err(c, '@加算 は「@加算 変数名 数」の形で書きます');
        return null;
      }
      const value = Number(toks[1].normalize('NFKC').replace(/^\+/, ''));
      if (!Number.isFinite(value)) err(c, `「${toks[1]}」は数ではありません`);
      const a: Action = { do: 'add', var: resolveVar(c, toks[0]), value: Number.isFinite(value) ? value : 0 };
      if (toks[2]) {
        if (ALL_WORDS.includes(normalizeName(toks[2]))) a.char = 'all';
        else {
          const ch = findCharacter(c.ctx.characters, toks[2]);
          if (ch) a.char = ch.id;
          else err(c, `キャラクター「${toks[2]}」が見つかりません`);
        }
      }
      return a;
    }
    case 'popup':
      return { do: 'show', to: 'all', text: rest.trim() };
    case 'goto':
      return { do: 'goto', phase: resolvePhase(c, rest) };
    case 'next':
      return { do: 'next' };
    case 'se':
      return { do: 'se', asset: resolveAsset(c, rest, 'audio') };
    case 'bgm':
      if (NONE_WORDS.includes(normalizeName(rest))) return { do: 'bgm', asset: null };
      return { do: 'bgm', asset: resolveAsset(c, rest, 'audio') };
    case 'bgmstop':
      return { do: 'bgm', asset: null };
    case 'bg':
      if (NONE_WORDS.includes(normalizeName(rest))) return { do: 'bg', asset: null };
      return { do: 'bg', asset: resolveAsset(c, rest, 'image') };
    case 'timer': {
      const r = rest.trim().normalize('NFKC');
      if (NONE_WORDS.includes(r.toLowerCase())) return { do: 'timer', op: 'stop' };
      const sec = parseDuration(r.replace(/^\+/, ''));
      if (sec == null) {
        err(c, `@タイマー の時間「${rest}」が読めません（例: 300 / 5分 / +60）`);
        return null;
      }
      return { do: 'timer', op: r.startsWith('+') ? 'add' : 'start', seconds: sec };
    }
    case 'voice': {
      const n = normalizeName(rest);
      if (['main', '全体', 'みんな', '集合'].includes(n)) return { do: 'discord', voice: 'main' };
      if (['private', '個室', '個別', 'キャラ別'].includes(n)) return { do: 'discord', voice: 'private' };
      err(c, '@ボイス は「全体」か「個室」を指定してください');
      return null;
    }
    case 'mute': {
      const n = normalizeName(rest);
      if (['off', '解除', 'なし', 'none'].includes(n)) return { do: 'discord', mute: 'none' };
      return { do: 'discord', mute: 'all' };
    }
    case 'discordmsg':
      return { do: 'discord', message: rest.trim() };
    case 'move': {
      const [locRef, whoRef] = rest.split(/\s*(?:→|->|=>)\s*/);
      if (!locRef?.trim()) {
        err(c, '@移動 には場所の名前が必要です');
        return null;
      }
      const a: Action = { do: 'move', location: resolveLocation(c, locRef), who: 'all' };
      if (whoRef?.trim() && !ALL_WORDS.includes(normalizeName(whoRef))) {
        const ch = findCharacter(c.ctx.characters, whoRef.trim());
        if (ch) a.who = ch.id;
        else err(c, `キャラクター「${whoRef.trim()}」が見つかりません`);
      }
      return a;
    }
    case 'cutin': {
      const [name, text] = rest.split(/\s*[|｜]\s*/);
      return cutinAction(c, name ?? '', text);
    }
  }
  return null;
}

function cutinAction(c: Compiler, name: string, text?: string): Action {
  const tpl = findRef(c.ctx.cutins ?? [], name.trim());
  if (tpl) return { do: 'cutin', cutin: tpl.id, text: text?.trim() || undefined };
  // 型が無い時は、書いた文字をそのまま帯で出す
  return { do: 'cutin', text: (text ?? name).trim() };
}

export function parseDuration(s: string): number | null {
  const t = s.trim().normalize('NFKC');
  let m = /^(\d+(?:\.\d+)?)$/.exec(t);
  if (m) return Math.round(Number(m[1]));
  m = /^(?:(\d+)\s*(?:分|m|min))?\s*(?:(\d+)\s*(?:秒|s|sec))?$/i.exec(t);
  if (m && (m[1] || m[2])) return Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0);
  m = /^(\d+):(\d{1,2})$/.exec(t);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  return null;
}

// ---------------------------------------------------------------------
// <タグ>
// ---------------------------------------------------------------------
const TAG_RE = /[<＜]([^<>＜＞\n]{1,300})[>＞]/g;

interface TagResult {
  ops: ScriptOp[];
  /** 文字の窓を出さずに止まる（1行に単独で書く物） */
  stop?: boolean;
  /** <空行>：同じ「次へ」の中の空行 */
  blankLine?: boolean;
  /** <全画面:…> は単独なら止まる */
  fullOnly?: boolean;
}

function tagTarget(c: Compiler, ref: string | undefined): { all?: boolean; char?: string } {
  const r = ref?.trim();
  if (!r) return {};
  if (ALL_WORDS.includes(normalizeName(r))) return { all: true };
  const id = resolveCharId(c, r);
  return id ? { char: id } : {};
}

function stripSuffix(s: string, suffixes: string[]): string | null {
  for (const suf of suffixes) if (s.endsWith(suf)) return s.slice(0, -suf.length).trim();
  return null;
}

/** <…> の中身を命令にする。知らない物は null（画像の名前でもない） */
function parseTag(c: Compiler, rawInner: string): TagResult | null {
  const inner = rawInner.trim().replace(/：/g, ':').replace(/｜/g, '|');
  const L = c.line;
  const colon = inner.indexOf(':');
  const headRaw = colon >= 0 ? inner.slice(0, colon) : inner.split('|')[0];
  const head = headRaw.trim().normalize('NFKC').toLowerCase();
  const argStr = colon >= 0 ? inner.slice(colon + 1) : '';
  const args = argStr.split('|').map((x) => x.trim());
  const a0 = args[0] ?? '';

  switch (head) {
    case 'bgm':
      if (!a0 || NONE_WORDS.includes(normalizeName(a0))) return { ops: [{ k: 'bgm', line: L, asset: null }] };
      return { ops: [{ k: 'bgm', line: L, asset: resolveAsset(c, a0, 'audio') }] };
    case 'bgm停止':
      return { ops: [{ k: 'bgm', line: L, asset: null }] };
    case 'se': {
      const legacyStop = stripSuffix(a0, ['停止']);
      if (legacyStop !== null && !findAsset(c.ctx.assets, a0)) return { ops: [{ k: 'sestop', line: L, asset: legacyStop ? resolveAsset(c, legacyStop, 'audio') : null }] };
      if (!a0) {
        err(c, '<SE:…> には音の名前が必要です');
        return { ops: [] };
      }
      return { ops: [{ k: 'se', line: L, asset: resolveAsset(c, a0, 'audio'), wait: args.slice(1).some((x) => normalizeName(x) === '待つ') || undefined }] };
    }
    case 'se停止':
      return { ops: [{ k: 'sestop', line: L, asset: a0 ? resolveAsset(c, a0, 'audio') : null }] };
    case 'ボイス':
    case 'voice': {
      if (!a0) {
        err(c, '<ボイス:…> には音の名前が必要です');
        return { ops: [] };
      }
      const opt = normalizeName(args[1] ?? '');
      const voice: VoiceMode = opt === '途中で次へ' ? 'skip' : opt === '流し続ける' ? 'keep' : 'block';
      return { ops: [{ k: 'se', line: L, asset: resolveAsset(c, a0, 'audio'), voice }] };
    }
    case 'ナレーション':
      if (!a0) break;
      return { ops: [{ k: 'se', line: L, asset: resolveAsset(c, a0, 'audio'), voice: 'keep' }] };
    case '登場': {
      if (!a0) {
        err(c, '<登場:…> にはキャラクター名が必要です');
        return { ops: [] };
      }
      const ops: ScriptOp[] = [];
      for (const name of args) {
        const id = resolveCharId(c, name);
        if (id) ops.push({ k: 'show', line: L, char: id, pos: 'auto' });
      }
      return { ops };
    }
    case '立ち絵': {
      if (normalizeName(a0) === '全消去' || normalizeName(a0) === '全員削除') return { ops: [{ k: 'hide', line: L, char: '*' }] };
      const name = stripSuffix(a0, ['削除', '非表示', '消去']);
      if (name === null) {
        err(c, '<立ち絵:キャラ名削除> か <立ち絵:全消去> の形で書きます（出す時は <登場:キャラ名>）');
        return { ops: [] };
      }
      const id = resolveCharId(c, name);
      return { ops: id ? [{ k: 'hide', line: L, char: id }] : [] };
    }
    case '会話':
    case '会話終わり': {
      const on = head === '会話';
      if (!a0 || normalizeName(a0) === '全員') return { ops: [{ k: 'talk', line: L, chars: '*', on }] };
      const chars = args.map((x) => resolveCharId(c, x)).filter((x): x is string => !!x);
      return { ops: [{ k: 'talk', line: L, chars, on }] };
    }
    case '全画面': {
      const name = a0 === '解除' ? '' : stripSuffix(a0, ['削除', '解除', '非表示']);
      if (name !== null) return { ops: [{ k: 'full', line: L, asset: null }] };
      if (!a0) {
        err(c, '<全画面:…> には画像の名前が必要です');
        return { ops: [] };
      }
      return { ops: [{ k: 'full', line: L, asset: resolveAsset(c, a0, 'image') }], fullOnly: true };
    }
    case 'タイトル演出':
      return { ops: [{ k: 'stop', line: L, mode: 'title' }], stop: true };
    case 'スチル': {
      const fade = args.slice(1).some((x) => normalizeName(x) === 'ふわっ');
      const name = a0 === '解除' ? '' : stripSuffix(a0, ['削除', '解除', '非表示']);
      if (name !== null) return { ops: [{ k: 'still', line: L, asset: null, fade: fade || undefined }] };
      if (!a0) {
        err(c, '<スチル:…> には画像の名前が必要です');
        return { ops: [] };
      }
      return { ops: [{ k: 'still', line: L, asset: resolveAsset(c, a0, 'image'), fade: fade || undefined }] };
    }
    case '背景':
      if (!a0 || NONE_WORDS.includes(normalizeName(a0))) return { ops: [{ k: 'bg', line: L, asset: null }] };
      return { ops: [{ k: 'bg', line: L, asset: resolveAsset(c, a0, 'image') }] };
    case 'カットイン': {
      if (!a0) {
        err(c, '<カットイン:型の名前> の形で書きます');
        return { ops: [] };
      }
      return { ops: [{ k: 'cutin', line: L, name: a0, text: args[1] || undefined }] };
    }
    case '空白':
    case '待機':
      return { ops: [{ k: 'stop', line: L, mode: 'blank' }], stop: true };
    case 'ウェイト':
    case 'wait': {
      const sec = Number(a0.normalize('NFKC').replace(/秒$/, ''));
      if (!Number.isFinite(sec) || sec < 0) {
        err(c, `<ウェイト:秒> の秒数「${a0}」が読めません`);
        return { ops: [] };
      }
      return { ops: [{ k: 'wait', line: L, seconds: Math.min(sec, 600) }] };
    }
    case '進行担当':
    case '進行担当一時': {
      const temp = head === '進行担当一時';
      const n = normalizeName(a0);
      if (!temp && (['戻す', 'もどす', 'default', 'なし', '解除'].includes(n) || !a0)) return { ops: [{ k: 'ctrl', line: L, who: 'default' }] };
      const id = resolveCharId(c, a0);
      return { ops: id ? [{ k: 'ctrl', line: L, who: id, temp: temp || undefined }] : [] };
    }
    case 'ho配布': {
      if (!a0) {
        err(c, '<HO配布:HO名> の形で書きます');
        return { ops: [] };
      }
      const t = tagTarget(c, args[1]);
      const action: Action = { do: 'handout', handout: resolveHandout(c, a0) };
      if (t.all) action.to = 'all';
      else if (t.char) action.to = t.char;
      return { ops: [{ k: 'act', line: L, action }] };
    }
    case '情報・アイテム配布':
    case '情報配布':
    case 'アイテム配布':
    case '手がかり配布': {
      if (!a0) {
        err(c, '<情報・アイテム配布:名前> の形で書きます');
        return { ops: [] };
      }
      const t = tagTarget(c, args[1]);
      return { ops: [{ k: 'act', line: L, action: { do: 'give', item: resolveItem(c, a0), to: t.char ?? 'public' } }] };
    }
    case 'トークン':
    case 'フラグ': {
      const m = /^(.+?)\s*([+\-=＋－＝])\s*(-?\d+(?:\.\d+)?)$/.exec(a0.normalize('NFKC'));
      if (!m) {
        err(c, `<トークン:名前+1> の形で書きます（「${a0}」）`);
        return { ops: [] };
      }
      const varId = resolveVar(c, m[1]);
      const v = c.ctx.variables.find((x) => x.id === varId);
      const t = tagTarget(c, args[1]);
      const num = Number(m[3]);
      let char: string | undefined;
      if (v?.perCharacter) {
        if (t.all) char = 'all';
        else if (t.char) char = t.char;
        else err(c, `「${v.name}」はキャラごとの値です。<トークン:${m[1]}${m[2]}${m[3]}|キャラ名> のように相手を書いてください`);
      }
      const action: Action =
        m[2] === '=' ? { do: 'set', var: varId, value: num, char } : { do: 'add', var: varId, value: m[2] === '-' ? -num : num, char };
      if (!char) delete (action as { char?: string }).char;
      return { ops: [{ k: 'act', line: L, action }] };
    }
    case '時間プール':
    case 'タイマー': {
      const m = /^(?:(.*?)\s*)?([+\-=])\s*(\d+)$/.exec(a0.normalize('NFKC').replace(/秒$/, ''));
      if (!m) {
        err(c, `<時間プール:名前+30> の形で書きます（「${a0}」）`);
        return { ops: [] };
      }
      const sec = Number(m[3]);
      const pools = c.ctx.timerPools ?? [];
      if (pools.length && m[1]) {
        const p = findRef(pools, m[1]);
        if (!p || sec > 604800) {
          err(c, !p ? `時間プール「${m[1]}」が見つかりません` : '時間プールは604800秒までです');
          return { ops: [] };
        }
        return { ops: [{ k: 'act', line: L, action: { do: 'timerPool', pool: p.id, op: m[2] === '=' ? 'set' : 'add', seconds: m[2] === '-' ? -sec : sec } }] };
      }
      // 時間プールのない旧作は、これまで通りその場のタイマーを変える
      const action: Action = m[2] === '=' ? { do: 'timer', op: 'start', seconds: sec } : { do: 'timer', op: 'add', seconds: m[2] === '-' ? -sec : sec };
      return { ops: [{ k: 'act', line: L, action }] };
    }
    case 'フェーズ移動':
      if (!a0) break;
      return { ops: [{ k: 'act', line: L, action: { do: 'goto', phase: resolvePhase(c, a0) } }] };
    case 'cue':
    case 'キュー':
      if (!a0) break;
      if (!c.triggers.some((t) => normalizeName(t.name) === normalizeName(a0))) err(c, `合図「${a0}」で動く処理がありません（フェーズの「時間・合図で動く処理」で作れます）`);
      return { ops: [{ k: 'cue', line: L, name: a0 }] };
    case '中央':
      return { ops: [{ k: 'stop', line: L, mode: 'center', text: argStr.trim() }], stop: true };
    case '空行':
      return { ops: [], blankLine: true };
    case 'メモ':
      return { ops: [] };
    case '投票': {
      const id = resolveVote(c, a0);
      return { ops: [{ k: 'vote', line: L, id, name: a0 }], stop: true };
    }
    case '動画':
      return { ops: [{ k: 'stop', line: L, mode: 'video', asset: resolveAsset(c, a0, 'video') }], stop: true };
  }

  // <画像名> <画像名|x=50|y=25|scale=45> <画像名削除>
  const parts = inner.split('|').map((x) => x.trim());
  const name = parts[0];
  const img = findAsset(c.ctx.assets, name);
  if (img && img.kind === 'image') {
    const op: Extract<ScriptOp, { k: 'img' }> = { k: 'img', line: L, asset: img.id };
    for (const p of parts.slice(1)) {
      const m = /^(x|y|scale)\s*=\s*(-?\d+(?:\.\d+)?)$/i.exec(p.normalize('NFKC'));
      if (!m) {
        err(c, `<${name}|…> の「${p}」が読めません（x=50 / y=25 / scale=45 の形）`);
        continue;
      }
      const key = m[1].toLowerCase() as 'x' | 'y' | 'scale';
      op[key] = Number(m[2]);
    }
    return { ops: [op] };
  }
  const offName = stripSuffix(name, ['削除', '非表示']);
  if (offName !== null) {
    const a = findAsset(c.ctx.assets, offName);
    if (a && a.kind === 'image') return { ops: [{ k: 'imgOff', line: L, asset: a.id }] };
  }
  // <名前> だけ：合図（CUE）の省略形
  if (c.triggers.some((t) => normalizeName(t.name) === normalizeName(name))) return { ops: [{ k: 'cue', line: L, name }] };
  return null;
}

/** 行の中の <タグ> を取り出す。残った文字と、命令を返す */
function extractTags(c: Compiler, text: string): { text: string; ops: ScriptOp[]; stop: boolean; fullOnly: boolean; blankLine: boolean } {
  const ops: ScriptOp[] = [];
  let stop = false;
  let fullOnly = false;
  let blankLine = false;
  const out = text.replace(TAG_RE, (all, inner: string) => {
    const r = parseTag(c, inner);
    if (!r) {
      err(c, `「${all}」：画像「${inner.split(/[|｜]/)[0].trim()}」が未登録か、使えない記法です`);
      return '';
    }
    ops.push(...r.ops);
    if (r.stop) stop = true;
    if (r.fullOnly) fullOnly = true;
    if (r.blankLine) blankLine = true;
    return r.blankLine ? '\n' : '';
  });
  return { text: out, ops, stop, fullOnly, blankLine };
}

// ---------------------------------------------------------------------
// 本体
// ---------------------------------------------------------------------
interface IfFrame {
  kind: 'jump';
  pendingJmpIfNot: number; // -1 = なし
  endJumps: number[];
  line: number;
  sawElse: boolean;
  pf?: boolean; // [[if:…]] で始めた物
}
interface TextFrame {
  kind: 'text';
  open: string;
  close: string;
  line: number;
  tag: 'if' | 'for';
}

/** 段落の1行。open/close は [[if]]（人による物）・[[for]] の印 */
interface SegLine {
  raw: string;
  open: string;
  close: string;
}
interface Seg {
  kind: 'say' | 'narr';
  line: number;
  name?: string;
  char?: string;
  expr?: string;
  bracket?: string; // セリフの閉じかっこ
  lines: SegLine[];
  pre: ScriptOp[];
}

/** 段落の行をつなげる（閉じかっこが無いセリフには付ける） */
function joinSeg(lines: SegLine[], bracket?: string): string {
  const raws = lines.map((l) => l.raw);
  const needClose = !!bracket && !raws.join('\n').includes(bracket);
  return lines
    .map((l, i) => l.open + l.raw + (needClose && i === lines.length - 1 ? bracket : '') + l.close)
    .join('\n')
    .replace(/^\n+|\n+$/g, '');
}

// 名前「セリフ」・名前（表情）「セリフ」
const SAY_RE = /^([^\s「」『』：:。、！？!?（）()<>＜＞]{1,16})(?:[（(]([^（）()「」『』\n]{1,16})[）)])?\s*([「『])([\s\S]*)$/;
// 名前：セリフ（キャラ名・ナレーションの時だけ）
const COLON_RE = /^([^\s「」『』：:。、！？!?<>＜＞]{1,16})\s*[：:]\s*([\s\S]+)$/;

export function compileScript(src: string, ctx: ScriptContext, phase?: { triggers?: PhaseTrigger[] }): ScriptProgram {
  const c: Compiler = { ctx, ops: [], errors: [], line: 0, triggers: phase?.triggers ?? [] };
  const paragraph = ctx.look?.textUnit === 'paragraph';
  const labels = new Map<string, number>();
  const jumpFixups: { op: number; label: string; line: number; option?: number }[] = [];
  const blocks: (IfFrame | TextFrame)[] = [];
  let choice: Extract<ScriptOp, { k: 'choice' }> | null = null;
  let choiceIndex = -1;
  let viewpoint: { line: number; lines: string[] } | null = null;

  // 段落（空行まで）をためておく
  let segs: Seg[] = [];
  let pending: ScriptOp[] = [];

  const flush = () => {
    if (!segs.length) {
      // 文の無い段落の命令は、そのまま次の「次へ」の前に動く
      c.ops.push(...pending);
      pending = [];
      return;
    }
    segs[segs.length - 1].pre.push(...pending);
    pending = [];
    for (const s of segs) {
      c.ops.push(...s.pre);
      const text = joinSeg(s.lines, s.kind === 'say' ? s.bracket : undefined);
      if (s.kind === 'say') c.ops.push({ k: 'say', line: s.line, name: s.name ?? '', char: s.char, text, expr: s.expr });
      else if (text.trim()) c.ops.push({ k: 'narr', line: s.line, text });
    }
    segs = [];
  };

  /** [[if]]（人による物）・[[for]] の印 */
  const segLine = (raw: string): SegLine => {
    const frames = blocks.filter((b): b is TextFrame => b.kind === 'text');
    return { raw, open: frames.map((f) => f.open).join(''), close: frames.map((f) => f.close).reverse().join('') };
  };

  /** 文を1つ足す（1行モードならすぐに命令にする） */
  const addText = (info: { kind: 'say' | 'narr'; name?: string; char?: string; expr?: string; bracket?: string; text: string; cont?: boolean }, pre: ScriptOp[]) => {
    const sl = segLine(info.text);
    if (!paragraph) {
      c.ops.push(...pre);
      const text = joinSeg([sl], info.kind === 'say' ? info.bracket : undefined);
      if (info.kind === 'say') c.ops.push({ k: 'say', line: c.line, name: info.name ?? '', char: info.char, text, expr: info.expr });
      else c.ops.push({ k: 'narr', line: c.line, text });
      return;
    }
    const cur = segs[segs.length - 1];
    // 同じ人が続けて話す時は、1回の「次へ」にまとめる（表情が変わる時は分ける）
    const sameSpeaker = !!cur && cur.kind === 'say' && cur.name === info.name && cur.char === info.char && (!info.expr || info.expr === cur.expr);
    const newSeg = !cur || (info.kind === 'say' && !info.cont && !sameSpeaker) || (cur.kind === 'narr' && info.kind === 'say');
    if (newSeg) {
      segs.push({ kind: info.kind, line: c.line, name: info.name, char: info.char, expr: info.expr, bracket: info.bracket, lines: [sl], pre: [...pending, ...pre] });
    } else {
      cur.lines.push(sl);
      cur.pre.push(...pending, ...pre);
    }
    pending = [];
  };

  /** 命令を足す（段落モードでは、その段落の文と一緒に動く） */
  const addCmd = (ops: ScriptOp[]) => {
    if (paragraph) pending.push(...ops);
    else c.ops.push(...ops);
  };

  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    c.line = i + 1;
    const line = lines[i].trim();

    // [[viewpoint]] … [[/viewpoint]]：人ごとに違う文（まとめて1回の「次へ」）
    if (viewpoint) {
      if (/^\[\[\/viewpoint\]\]$/i.test(line)) {
        const body = ['[[viewpoint]]', ...viewpoint.lines, '[[/viewpoint]]'].join('\n');
        const save = c.line;
        c.line = viewpoint.line;
        if (paragraph) flush();
        addText({ kind: 'narr', text: body }, []);
        if (paragraph) flush();
        c.line = save;
        viewpoint = null;
      } else viewpoint.lines.push(lines[i]);
      continue;
    }

    if (!line) {
      if (paragraph && !choice) flush();
      continue;
    }
    if (line.startsWith('//')) continue;

    // 選択肢ブロックの中
    if (choice) {
      const cmdMatch = /^[@＠](\S+)\s*(.*)$/.exec(line);
      if (cmdMatch && CMD_ALIASES[cmdMatch[1].normalize('NFKC').toLowerCase()] === 'endchoice') {
        if (choice.options.length === 0) err(c, '選択肢が1つもありません');
        choice = null;
        continue;
      }
      const om = /^[*＊・\-－]\s*(.+)$/.exec(line);
      if (!om) {
        err(c, '選択肢は「* 選択肢の文 -> 処理」の形で書き、最後に @選択肢終わり を書きます');
        continue;
      }
      const [labelPart, actionPart] = om[1].split(/\s*(?:->|→|=>)\s*/, 2);
      const opt: ChoiceOption = { label: labelPart.trim(), actions: [] };
      if (actionPart) {
        for (const piece of actionPart.split(/\s*[;；]\s*/)) {
          const p = piece.trim();
          if (!p) continue;
          if (p.startsWith('#') || p.startsWith('＃')) {
            opt.jumpLabel = p.slice(1).trim();
            jumpFixups.push({ op: choiceIndex, label: opt.jumpLabel, line: c.line, option: choice.options.length });
            continue;
          }
          const tm = /^[<＜](.+)[>＞]$/.exec(p);
          if (tm) {
            const r = parseTag(c, tm[1]);
            for (const op of r?.ops ?? []) if (op.k === 'act') opt.actions.push(op.action);
            continue;
          }
          const am = /^[@＠]?(\S+)\s*(.*)$/.exec(p);
          if (!am) continue;
          const cmd = CMD_ALIASES[am[1].normalize('NFKC').toLowerCase()];
          const action = cmd ? parseActionCommand(c, cmd, am[2]) : null;
          if (action) opt.actions.push(action);
          else if (!cmd) err(c, `選択肢の処理「${p}」が分かりません`);
        }
      }
      choice.options.push(opt);
      continue;
    }

    // [[if:条件]] / [[/if]] / [[for:キャラ]] / [[/for]] / [[viewpoint]]（1行に単独で書いた時）
    let bm = /^\[\[\s*if\s*:(.+)\]\]$/i.exec(line);
    if (bm && !bm[1].includes('[[')) {
      const cond = parseTextCondition(c, bm[1]);
      if (conditionUsesViewer(cond, ctx)) {
        blocks.push({ kind: 'text', open: `[[if:${bm[1].trim()}]]`, close: '[[/if]]', line: c.line, tag: 'if' });
      } else {
        if (paragraph) flush();
        blocks.push({ kind: 'jump', pendingJmpIfNot: c.ops.length, endJumps: [], line: c.line, sawElse: false, pf: true });
        c.ops.push({ k: 'jmpIfNot', line: c.line, cond, to: -1 });
      }
      continue;
    }
    if (/^\[\[\s*\/if\s*\]\]$/i.test(line)) {
      const top = blocks[blocks.length - 1];
      if (!top || (top.kind === 'jump' && !top.pf) || (top.kind === 'text' && top.tag !== 'if')) {
        err(c, '[[/if]] に対応する [[if:…]] がありません');
        continue;
      }
      blocks.pop();
      if (top.kind === 'jump') {
        if (paragraph) flush();
        if (top.pendingJmpIfNot >= 0) (c.ops[top.pendingJmpIfNot] as { to: number }).to = c.ops.length;
        for (const j of top.endJumps) (c.ops[j] as { to: number }).to = c.ops.length;
      }
      continue;
    }
    bm = /^\[\[\s*for\s*:(.+)\]\]$/i.exec(line);
    if (bm) {
      for (const x of bm[1].split(/[,、]/)) if (x.trim()) resolveCharId(c, x);
      blocks.push({ kind: 'text', open: `[[for:${bm[1].trim()}]]`, close: '[[/for]]', line: c.line, tag: 'for' });
      continue;
    }
    if (/^\[\[\s*\/for\s*\]\]$/i.test(line)) {
      const top = blocks[blocks.length - 1];
      if (!top || top.kind !== 'text' || top.tag !== 'for') {
        err(c, '[[/for]] に対応する [[for:…]] がありません');
        continue;
      }
      blocks.pop();
      continue;
    }
    if (/^\[\[viewpoint\]\]$/i.test(line)) {
      viewpoint = { line: c.line, lines: [] };
      continue;
    }

    // 見出し
    if (/^[#＃]\s/.test(line)) {
      if (paragraph) flush();
      c.ops.push({ k: 'heading', line: c.line, text: line.replace(/^[#＃]\s*/, '') });
      continue;
    }

    // @コマンド
    const cm = /^[@＠](\S+)\s*(.*)$/.exec(line);
    if (cm) {
      const rawCmd = cm[1].normalize('NFKC').toLowerCase();
      const cmd = CMD_ALIASES[rawCmd];
      const rest = cm[2] ?? '';
      if (!cmd) {
        err(c, `「@${cm[1]}」というコマンドはありません`);
        continue;
      }
      // 流れが変わる物は、その前の段落を先に出す
      if (paragraph && ['if', 'elif', 'else', 'endif', 'label', 'jump', 'choice'].includes(cmd)) flush();
      switch (cmd) {
        case 'bg': {
          const a = parseActionCommand(c, 'bg', rest);
          if (a && a.do === 'bg') addCmd([{ k: 'bg', line: c.line, asset: a.asset }]);
          break;
        }
        case 'bgm':
        case 'bgmstop': {
          const a = parseActionCommand(c, cmd, rest);
          if (a && a.do === 'bgm') addCmd([{ k: 'bgm', line: c.line, asset: a.asset }]);
          break;
        }
        case 'se': {
          if (!rest.trim()) {
            err(c, '@効果音 には素材名が必要です');
            break;
          }
          addCmd([{ k: 'se', line: c.line, asset: resolveAsset(c, rest, 'audio') }]);
          break;
        }
        case 'show': {
          const toks = rest.trim().split(/\s+/).filter(Boolean);
          if (!toks.length) {
            err(c, '@立ち絵 にはキャラクター名が必要です');
            break;
          }
          const ch = findCharacter(ctx.characters, toks[0]);
          if (!ch) {
            err(c, `キャラクター「${toks[0]}」が見つかりません`);
            break;
          }
          let pos: SpritePos = 'center';
          let asset: string | undefined;
          for (const t of toks.slice(1)) {
            const p = POS_WORDS[normalizeName(t)];
            if (p) pos = p;
            else {
              const sp = ch.sprites?.find((s) => normalizeName(s.name) === normalizeName(t));
              if (sp) asset = sp.asset;
              else {
                const a = findAsset(ctx.assets, t);
                if (a) asset = a.id;
                else err(c, `「${ch.name}」の表情「${t}」が見つかりません（キャラクター設定の表情差分に追加できます）`);
              }
            }
          }
          addCmd([{ k: 'show', line: c.line, char: ch.id, asset, pos }]);
          break;
        }
        case 'hide': {
          const r = rest.trim();
          if (!r || ALL_WORDS.includes(normalizeName(r))) {
            addCmd([{ k: 'hide', line: c.line, char: '*' }]);
            break;
          }
          const ch = findCharacter(ctx.characters, r);
          if (!ch) err(c, `キャラクター「${r}」が見つかりません`);
          else addCmd([{ k: 'hide', line: c.line, char: ch.id }]);
          break;
        }
        case 'page':
          addCmd([{ k: 'page', line: c.line }]);
          break;
        case 'reader': {
          const r = normalizeName(rest);
          if (!r) {
            err(c, '@読み手 には「キャラ名」「誰でも」「GM」「戻す」のどれかを書きます');
            break;
          }
          if (['誰でも', 'だれでも', 'anyone', ...ALL_WORDS.map(normalizeName)].includes(r)) addCmd([{ k: 'reader', line: c.line, who: 'anyone' }]);
          else if (['gm', 'ｇｍ'].includes(r)) addCmd([{ k: 'reader', line: c.line, who: 'gm' }]);
          else if (['戻す', 'もどす', 'default', 'なし', '元に戻す'].includes(r)) addCmd([{ k: 'reader', line: c.line, who: 'default' }]);
          else {
            const ch = findCharacter(ctx.characters, rest.trim());
            if (!ch) err(c, `キャラクター「${rest.trim()}」が見つかりません`);
            else addCmd([{ k: 'reader', line: c.line, who: `char:${ch.id}` }]);
          }
          break;
        }
        case 'label': {
          const name = rest.trim();
          if (!name) err(c, '@ラベル には名前が必要です');
          else if (labels.has(name)) err(c, `ラベル「${name}」が重複しています`);
          else labels.set(name, c.ops.length);
          break;
        }
        case 'jump': {
          const name = rest.trim().replace(/^[#＃]/, '');
          jumpFixups.push({ op: c.ops.length, label: name, line: c.line });
          c.ops.push({ k: 'jmp', line: c.line, to: -1 });
          break;
        }
        case 'if': {
          const cond = parseCondition(c, rest);
          blocks.push({ kind: 'jump', pendingJmpIfNot: c.ops.length, endJumps: [], line: c.line, sawElse: false });
          c.ops.push({ k: 'jmpIfNot', line: c.line, cond, to: -1 });
          break;
        }
        case 'elif': {
          const top = blocks[blocks.length - 1];
          if (!top || top.kind !== 'jump' || top.sawElse) {
            err(c, '@またはもし の前に @もし がありません');
            break;
          }
          top.endJumps.push(c.ops.length);
          c.ops.push({ k: 'jmp', line: c.line, to: -1 });
          if (top.pendingJmpIfNot >= 0) (c.ops[top.pendingJmpIfNot] as { to: number }).to = c.ops.length;
          const cond = parseCondition(c, rest);
          top.pendingJmpIfNot = c.ops.length;
          c.ops.push({ k: 'jmpIfNot', line: c.line, cond, to: -1 });
          break;
        }
        case 'else': {
          const top = blocks[blocks.length - 1];
          if (!top || top.kind !== 'jump' || top.sawElse) {
            err(c, '@それ以外 の前に @もし がありません');
            break;
          }
          top.sawElse = true;
          top.endJumps.push(c.ops.length);
          c.ops.push({ k: 'jmp', line: c.line, to: -1 });
          if (top.pendingJmpIfNot >= 0) (c.ops[top.pendingJmpIfNot] as { to: number }).to = c.ops.length;
          top.pendingJmpIfNot = -1;
          break;
        }
        case 'endif': {
          const top = blocks[blocks.length - 1];
          if (!top || top.kind !== 'jump' || top.pf) {
            err(c, '@ここまで に対応する @もし がありません');
            break;
          }
          blocks.pop();
          if (top.pendingJmpIfNot >= 0) (c.ops[top.pendingJmpIfNot] as { to: number }).to = c.ops.length;
          for (const j of top.endJumps) (c.ops[j] as { to: number }).to = c.ops.length;
          break;
        }
        case 'choice': {
          const toks = rest.trim().split(/\s+/).filter(Boolean);
          let who: ChooserSpec = { mode: 'anyone' };
          let promptStart = 0;
          if (toks[0]) {
            const n = normalizeName(toks[0]);
            if (['全員', '誰でも', 'anyone', 'みんな'].includes(n)) promptStart = 1;
            else if (['gm', '進行役'].includes(n)) {
              who = { mode: 'gm' };
              promptStart = 1;
            } else if (['投票', '多数決', 'vote'].includes(n)) {
              who = { mode: 'vote' };
              promptStart = 1;
            } else {
              const ch = findCharacter(ctx.characters, toks[0]);
              if (ch) {
                who = { mode: 'char', char: ch.id };
                promptStart = 1;
              }
            }
          }
          const prompt = toks.slice(promptStart).join(' ') || undefined;
          choice = { k: 'choice', line: c.line, who, prompt, options: [] };
          choiceIndex = c.ops.length;
          c.ops.push(choice);
          break;
        }
        case 'endchoice':
          err(c, '@選択肢終わり の前に @選択肢 がありません');
          break;
        case 'cutin': {
          const [name, text] = rest.split(/\s*[|｜]\s*/);
          if (!name?.trim()) err(c, '@カットイン には型の名前か文字が必要です');
          else addCmd([{ k: 'cutin', line: c.line, name: name.trim(), text: text?.trim() || undefined }]);
          break;
        }
        default: {
          const action = parseActionCommand(c, cmd, rest);
          if (action) addCmd([{ k: 'act', line: c.line, action }]);
        }
      }
      continue;
    }

    // <タグ> を取り出す
    const ex = extractTags(c, lines[i]);
    let body = ex.text.replace(/^\s+|\s+$/g, '');
    if (!body.trim()) {
      // タグだけの行
      if (ex.stop || ex.fullOnly) {
        if (paragraph) flush();
        const fullOps = ex.ops;
        // <全画面:…> を単独で書いた時は、そこで止まる
        if (ex.fullOnly && !ex.stop) fullOps.push({ k: 'stop', line: c.line, mode: 'full' });
        c.ops.push(...fullOps);
      } else {
        // <空行>：同じ「次へ」の中に空行を入れる
        if (ex.blankLine && paragraph && segs.length) segs[segs.length - 1].lines.push(segLine(''));
        addCmd(ex.ops);
      }
      continue;
    }
    if (ex.stop) err(c, 'この記法（<空白> <中央:…> <タイトル演出>）は1行に単独で書いてください');
    body = body.replace(/\n[ \t]+|[ \t]+\n/g, '\n');
    // 本文の [[if:…]] の条件も確かめる
    for (const m of body.matchAll(/\[\[\s*if\s*:([^\]]+)\]\]/gi)) parseTextCondition(c, m[1]);

    // セリフ： 名前「……」・名前（表情）「……」
    const sm = SAY_RE.exec(body);
    if (sm) {
      const bracket = sm[3] === '「' ? '」' : '』';
      const rest = sm[4];
      const isWholeQuote = rest.endsWith(bracket) || !rest.includes(bracket) || paragraph;
      if (isWholeQuote) {
        const name = sm[1];
        if (NARRATOR_NAMES.includes(normalizeName(name))) {
          const inner = rest.endsWith(bracket) ? rest.slice(0, -1) : rest;
          addText({ kind: 'narr', text: inner }, ex.ops);
          continue;
        }
        const ch = findCharacter(ctx.characters, name);
        let expr: string | undefined;
        if (sm[2]) {
          expr = sm[2].trim();
          if (ch && !ch.sprites?.some((s) => normalizeName(s.name) === normalizeName(expr!)))
            err(c, `「${ch.name}」の表情「${expr}」が見つかりません（キャラクターの表情差分に追加できます）`);
        }
        addText({ kind: 'say', name: ch ? ch.name : name, char: ch?.id, expr, bracket, text: sm[3] + rest }, ex.ops);
        continue;
      }
    }
    const cmn = COLON_RE.exec(body);
    if (cmn) {
      const name = cmn[1];
      if (NARRATOR_NAMES.includes(normalizeName(name))) {
        addText({ kind: 'narr', text: cmn[2] }, ex.ops);
        continue;
      }
      const ch = findCharacter(ctx.characters, name);
      if (ch) {
        addText({ kind: 'say', name: ch.name, char: ch.id, text: cmn[2] }, ex.ops);
        continue;
      }
    }
    // 地の文（段落の中なら、前のセリフの続き）
    const cur = segs[segs.length - 1];
    addText({ kind: cur?.kind === 'say' ? 'say' : 'narr', text: body, cont: true }, ex.ops);
  }

  if (viewpoint) {
    c.line = viewpoint.line;
    err(c, '[[viewpoint]] が [[/viewpoint]] で閉じられていません');
  }
  if (paragraph) flush();
  else c.ops.push(...pending);

  if (choice) {
    c.line = choice.line;
    err(c, '@選択肢 が @選択肢終わり で閉じられていません');
  }
  while (blocks.length) {
    const top = blocks.pop()!;
    c.line = top.line;
    if (top.kind === 'text') {
      err(c, top.tag === 'if' ? '[[if:…]] が [[/if]] で閉じられていません' : '[[for:…]] が [[/for]] で閉じられていません');
      continue;
    }
    err(c, top.pf ? '[[if:…]] が [[/if]] で閉じられていません' : '@もし が @ここまで で閉じられていません');
    if (top.pendingJmpIfNot >= 0) (c.ops[top.pendingJmpIfNot] as { to: number }).to = c.ops.length;
    for (const j of top.endJumps) (c.ops[j] as { to: number }).to = c.ops.length;
  }
  for (const f of jumpFixups) {
    const target = labels.get(f.label);
    if (target === undefined) {
      c.errors.push({ line: f.line, message: `ラベル「${f.label}」が見つかりません` });
      continue;
    }
    const op = c.ops[f.op];
    if (op.k === 'jmp') op.to = target;
    else if (op.k === 'choice' && f.option !== undefined) op.options[f.option].jump = target;
  }
  // 解決できなかったジャンプは末尾へ
  for (const op of c.ops) if ((op.k === 'jmp' || op.k === 'jmpIfNot') && op.to < 0) op.to = c.ops.length;
  return { ops: c.ops, errors: c.errors };
}

/** 記法の一覧（エディターのパレット用） */
export interface NotationEntry {
  group: string;
  label: string;
  snippet: string;
  help: string;
}

export const NOTATION: NotationEntry[] = [
  { group: 'セリフ', label: 'キャラのセリフ', snippet: '名前「セリフ」', help: 'キャラ名（または呼び名）に続けて「」で囲むと、そのキャラ担当の人の番になります' },
  { group: 'セリフ', label: '表情を付けたセリフ', snippet: '名前（笑顔）「セリフ」', help: 'キャラクターの表情差分の名前を（）に書くと、その立ち絵になります' },
  { group: 'セリフ', label: 'ナレーション', snippet: 'ナレーション「地の文」', help: '普通の文もナレーションになります。誰が「次へ」を押すかは @読み手 で決められます' },
  { group: 'セリフ', label: '地の文を読む人', snippet: '@読み手 キャラ名', help: 'ここから先の地の文・NPCのセリフは、そのキャラのPLが「次へ」を押します。「@読み手 誰でも」「@読み手 GM」「@読み手 戻す」（フェーズの設定に戻す）も使えます' },
  { group: 'セリフ', label: '全部の行を進める人', snippet: '<進行担当:キャラ名>', help: 'ここから先は、セリフも地の文も、そのキャラのPLが「次へ」を押します。<進行担当:戻す> で元に戻ります。<進行担当一時:キャラ名> はその1回だけ' },
  { group: 'セリフ', label: '見出し', snippet: '# 見出し', help: '場面の区切りを表示します' },
  { group: 'セリフ', label: '改ページ', snippet: '@改ページ', help: 'これまでのセリフを画面から消します（履歴には残ります）' },
  { group: 'セリフ', label: '同じ「次へ」の中の空行', snippet: '<空行>', help: '段落ごとに進める時、同じまとまりの中に空行を入れます' },
  { group: '書式', label: '太字', snippet: '**太字**', help: '[[太]]太字[[/太]] でも書けます' },
  { group: '書式', label: '赤字', snippet: '[赤]赤い文字[/赤]', help: '色は 赤・青・緑・黄・灰・紫 が使えます。[[赤]]…[[/赤]] でも書けます' },
  { group: '書式', label: '大きい文字', snippet: '[大]大きい文字[/大]', help: '[小]…[/小] で小さい文字' },
  { group: '書式', label: 'ルビ', snippet: '｜漢字《かんじ》', help: '漢字の直後なら《》だけでもOK' },
  { group: '書式', label: '変数の値を表示', snippet: '{変数名}', help: '変数の現在の値に置き換わります。{{flag:名前}} {{変数:名前}} でも書けます' },
  { group: '書式', label: '自分の名前', snippet: '{自分の名前}', help: '見ている人のプレイヤー名。{プレイヤー名:キャラ名} はそのキャラのPLの名前' },
  { group: '書式', label: '条件で出し分け（文の中）', snippet: '[[if:gm]]GMがいる時の文[[/if]]', help: 'gm / no-gm / flag:名前>=1 / clue:情報名@me / pc:キャラ名 / not-pc:キャラ名 / all;条件;条件 / any;条件;条件。1行に [[if:…]] だけを書くと、[[/if]] までをまとめて出し分けます' },
  { group: '書式', label: 'その人だけに見せる文', snippet: '[[for:キャラ名]]\nそのキャラのPLだけに見える文\n[[/for]]', help: 'ほかの人には見えません（読み合わせは全員一緒に進みます）' },
  { group: '書式', label: '人ごとに違う文', snippet: '[[viewpoint]]\n[[target:キャラ名]]\nそのキャラに見せる文\n[[fallback]]\nほかの人に見せる文\n[[/viewpoint]]', help: '[[target:キャラA,キャラB]] で複数指定できます' },
  { group: '画像・立ち絵', label: '背景を変える', snippet: '<背景:画像名>', help: '@背景 画像名 でも書けます。<背景:解除> で消します' },
  { group: '画像・立ち絵', label: '立ち絵を出す', snippet: '<登場:キャラ名>', help: '自動で並びます。位置を決める時は @立ち絵 キャラ名 表情 左（左・中央・右）' },
  { group: '画像・立ち絵', label: '立ち絵を消す', snippet: '<立ち絵:キャラ名削除>', help: '<立ち絵:全消去> で全部消します。@退場 キャラ名 でも書けます' },
  { group: '画像・立ち絵', label: '話している2人を明るく', snippet: '<会話:キャラA|キャラB>', help: '話していない時も暗くしません。<会話:全員> / <会話終わり> で戻します' },
  { group: '画像・立ち絵', label: '画像を置く', snippet: '<画像名|x=50|y=40|scale=40>', help: '真ん中の位置（%）と幅（画面の%）。<画像名削除> で消します' },
  { group: '画像・立ち絵', label: 'スチル（一枚絵）', snippet: '<スチル:画像名|ふわっ>', help: '立ち絵の上、文字の窓の下に全面で出します。<スチル:画像名削除> で消します' },
  { group: '画像・立ち絵', label: '全画面の画像', snippet: '<全画面:画像名>', help: '1行に単独で書くと、文字の窓を隠して止まります。<全画面:画像名削除> で消します' },
  { group: '画像・立ち絵', label: '真ん中に大きな文字', snippet: '<中央:文字>', help: '背景の上に大きく出して止まります（1行に単独で）' },
  { group: '画像・立ち絵', label: '何もない画面で止まる', snippet: '<空白>', help: '「次へ」を押すまで止まります' },
  { group: '画像・立ち絵', label: 'タイトルを出す', snippet: '<タイトル演出>', help: 'タイトル画面の画像とシナリオ名を全面に出して止まります' },
  { group: '画像・立ち絵', label: 'カットイン', snippet: '<カットイン:型の名前|文字>', help: 'カットインの型（シナリオの設定）を使います。型が無ければ文字を帯で出します' },
  { group: '音', label: 'BGMを流す', snippet: '<BGM:音の名前>', help: '@BGM 音の名前 でも書けます。前のBGMは止まります' },
  { group: '音', label: 'BGMを止める', snippet: '<BGM停止>', help: '' },
  { group: '音', label: '効果音', snippet: '<SE:音の名前>', help: '<SE:音の名前|待つ> は鳴り終わるまで「次へ」を押せません。<SE停止:音の名前> で止めます' },
  { group: '音', label: 'ボイス', snippet: '<ボイス:音の名前>', help: 'セリフの行に書きます。鳴り終わるまで次へ進めず、終わると自動で進みます。|途中で次へ / |流し続ける も使えます' },
  { group: '音', label: '少し待つ', snippet: '<ウェイト:1.5>', help: 'その秒数だけ「次へ」を押せなくします' },
  { group: '配る・進める', label: 'HOを配る', snippet: '<HO配布:HO名>', help: '持ち主に配ります。<HO配布:HO名|キャラ名> <HO配布:HO名|全員> も使えます' },
  { group: '配る・進める', label: '情報・アイテムを配る', snippet: '<情報・アイテム配布:名前|キャラ名>', help: '相手を書かないと全体に公開。@配布 名前 → キャラ名 でも書けます' },
  { group: '配る・進める', label: '公開する', snippet: '@公開 アイテム名', help: '持ち主に関係なく全員が見られるようにします' },
  { group: '配る・進める', label: 'ポップアップ', snippet: '@ポップアップ 表示する文', help: '全員の画面に表示します' },
  { group: '配る・進める', label: '別のフェーズへ', snippet: '<フェーズ移動:フェーズ名>', help: '@フェーズ移動 フェーズ名 でも書けます' },
  { group: '配る・進める', label: 'タイマー', snippet: '@タイマー 5分', help: '「@タイマー +60」で延長、「@タイマー 停止」。<時間プール:名前+30> でも延長できます' },
  { group: '配る・進める', label: '時間プール', snippet: '<時間プール:名前+30>', help: '名前を指定して、+30 で延長、-30 で短縮、=60 で残りを60秒にします' },
  { group: '演出', label: '動画', snippet: '<動画:素材名>', help: '1行だけで書きます。動画が終わると、次の段落へ進みます' },
  { group: '配る・進める', label: '場所へ移動', snippet: '@移動 場所名', help: '全員をその場所へ（通話も切り替わります）。「→ キャラ名」でその人だけ' },
  { group: '配る・進める', label: '合図で処理を動かす', snippet: '<CUE:合図の名前>', help: 'フェーズの「時間・合図で動く処理」で、同じ名前の合図を作っておきます' },
  { group: '変数・分岐', label: '変数を変える', snippet: '@変数 変数名 = 1', help: '名前だけ書くとオン（true）' },
  { group: '変数・分岐', label: '数を足す', snippet: '<トークン:変数名+1>', help: 'キャラごとの変数は <トークン:調査ポイント+1|キャラ名>（|全員 で全員）。@加算 変数名 1 でも書けます' },
  { group: '変数・分岐', label: '条件で出し分け', snippet: '@もし 変数名 >= 1\n条件に合う時の文\n@それ以外\n合わない時の文\n@ここまで', help: '条件: 変数名 / !変数名 / 所持:アイテム名 / 投票:フェーズ名=選択肢 / A && B / A || B' },
  { group: '変数・分岐', label: '選択肢', snippet: '@選択肢 全員 どうする？\n* 調べる -> #調べる\n* やめておく -> @変数 慎重 = true\n@選択肢終わり', help: '選ぶ人: 全員（早い者勝ち）/ 投票（多数決）/ GM / キャラ名' },
  { group: '変数・分岐', label: 'ラベル', snippet: '@ラベル 調べる', help: '選択肢の「-> #ラベル名」や @ジャンプ の飛び先' },
  { group: '変数・分岐', label: 'ジャンプ', snippet: '@ジャンプ ラベル名', help: '' },
  { group: '通話・Discord', label: '全員を全体の通話へ', snippet: '@ボイス 全体', help: '全員で話せるようにします' },
  { group: '通話・Discord', label: 'キャラ別の個室へ', snippet: '@ボイス 個室', help: '1人ずつに分けて、ほかの人の声が聞こえないようにします' },
  { group: '通話・Discord', label: '全員ミュート', snippet: '@ミュート 全員', help: '「@ミュート 解除」で戻します' },
  { group: '通話・Discord', label: 'Discordに通知', snippet: '@通知 メッセージ', help: 'Discordの進行チャンネルに投稿します' },
  { group: 'メモ', label: '作者だけのメモ', snippet: '// メモ', help: '行の先頭に // を書くと、プレイには出ません。<メモ:…> は行の途中に書けます' },
];
