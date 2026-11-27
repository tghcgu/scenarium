// =====================================================================
// 読み合わせ（ADV）台本の記法 → 実行用の命令列に変換する
// エディターのプレビューとサーバーの実行で同じものを使う
// =====================================================================
import type { Action, Cmp, Condition, Scenario, VarValue } from './scenario';
import { findAsset, findCharacter, findRef, normalizeName } from './scenario';

export type SpritePos = 'left' | 'center' | 'right';

export interface ChoiceOption {
  label: string;
  actions: Action[];
  jump?: number; // 台本内ラベルへのジャンプ先（命令番号）
  jumpLabel?: string;
}

export type ChooserSpec = { mode: 'anyone' } | { mode: 'gm' } | { mode: 'vote' } | { mode: 'char'; char: string };

export type ScriptOp =
  | { k: 'say'; line: number; name: string; char?: string; text: string }
  | { k: 'narr'; line: number; text: string }
  | { k: 'heading'; line: number; text: string }
  | { k: 'page'; line: number }
  | { k: 'bg'; line: number; asset: string | null }
  | { k: 'bgm'; line: number; asset: string | null }
  | { k: 'se'; line: number; asset: string }
  | { k: 'show'; line: number; char: string; asset?: string; pos: SpritePos }
  | { k: 'hide'; line: number; char: string }
  | { k: 'act'; line: number; action: Action }
  | { k: 'choice'; line: number; who: ChooserSpec; prompt?: string; options: ChoiceOption[] }
  | { k: 'jmpIfNot'; line: number; cond: Condition; to: number }
  | { k: 'jmp'; line: number; to: number }
  | { k: 'reader'; line: number; who: string }; // 'anyone' | 'gm' | 'default' | 'char:<キャラID>'

export interface ScriptError {
  line: number;
  message: string;
}

export interface ScriptProgram {
  ops: ScriptOp[];
  errors: ScriptError[];
}

export type ScriptContext = Pick<Scenario, 'characters' | 'items' | 'variables' | 'assets' | 'phases' | 'locations'>;

export function isDisplayOp(op: ScriptOp): op is Extract<ScriptOp, { k: 'say' | 'narr' | 'heading' }> {
  return op.k === 'say' || op.k === 'narr' || op.k === 'heading';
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
};

const POS_WORDS: Record<string, SpritePos> = {
  left: 'left', 左: 'left',
  center: 'center', 中央: 'center', 中: 'center', 真ん中: 'center',
  right: 'right', 右: 'right',
};

const PUBLIC_WORDS = ['全員', '公開', 'public', 'all', 'みんな'];
const ALL_WORDS = ['全員', '全', 'all', '*', 'みんな'];
const NONE_WORDS = ['なし', 'none', '消す', 'clear', 'stop', '停止', 'off'];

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
}

function err(c: Compiler, message: string) {
  c.errors.push({ line: c.line, message });
}

function resolveVar(c: Compiler, ref: string): string {
  const v = findRef(c.ctx.variables, ref.trim());
  if (!v) {
    err(c, `変数「${ref.trim()}」が見つかりません（変数タブで作成してください）`);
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
    err(c, `場所「${ref.trim()}」が見つかりません（場所タブで作成してください）`);
    return ref.trim();
  }
  return l.id;
}

function resolveAsset(c: Compiler, ref: string, kind: 'image' | 'audio'): string {
  const a = findAsset(c.ctx.assets, ref.trim());
  if (!a) {
    err(c, `素材「${ref.trim()}」が見つかりません（素材タブでアップロードしてください）`);
    return ref.trim();
  }
  if (a.kind !== kind) err(c, `素材「${a.name}」は${kind === 'image' ? '画像' : '音声'}ではありません`);
  return a.id;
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
    const phaseId = resolvePhase(c, m[1]);
    const phase = c.ctx.phases.find((p) => p.id === phaseId);
    const optRef = m[2].trim();
    let option = optRef;
    if (phase?.vote) {
      if (phase.vote.options === 'characters') {
        const ch = findCharacter(c.ctx.characters, optRef);
        if (ch) option = ch.id;
        else err(c, `投票の選択肢「${optRef}」（キャラクター）が見つかりません`);
      } else {
        const o = findRef(phase.vote.options.map((x) => ({ id: x.id, name: x.label })), optRef);
        if (o) option = o.id;
        else err(c, `投票の選択肢「${optRef}」が見つかりません`);
      }
    } else if (phase) {
      err(c, `フェーズ「${phase.name}」は投票フェーズではありません`);
    }
    return { op: 'vote', phase: phaseId, option };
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

  m = /^(.+?)\s*(==|!=|>=|<=|=|>|<|＝|≠|≧|≦|＞|＜)\s*(.+)$/.exec(s);
  if (m) {
    const cmpMap: Record<string, Cmp> = {
      '==': '==', '=': '==', '＝': '==', '!=': '!=', '≠': '!=', '>=': '>=', '≧': '>=', '<=': '<=', '≦': '<=', '>': '>', '＞': '>', '<': '<', '＜': '<',
    };
    return { op: 'var', var: resolveVar(c, m[1]), cmp: cmpMap[m[2]] ?? '==', value: parseValue(m[3]) };
  }
  return { op: 'var', var: resolveVar(c, s), cmp: 'truthy' };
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
  }
  return null;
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
// 本体
// ---------------------------------------------------------------------
interface IfFrame {
  pendingJmpIfNot: number; // -1 = なし
  endJumps: number[];
  line: number;
  sawElse: boolean;
}

export function compileScript(src: string, ctx: ScriptContext): ScriptProgram {
  const c: Compiler = { ctx, ops: [], errors: [], line: 0 };
  const labels = new Map<string, number>();
  const jumpFixups: { op: number; label: string; line: number; option?: number }[] = [];
  const ifStack: IfFrame[] = [];
  let choice: Extract<ScriptOp, { k: 'choice' }> | null = null;
  let choiceIndex = -1;

  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    c.line = i + 1;
    const line = lines[i].trim();
    if (!line) continue;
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

    // 見出し
    if (/^[#＃]\s/.test(line)) {
      c.ops.push({ k: 'heading', line: c.line, text: line.replace(/^[#＃]\s*/, '') });
      continue;
    }

    // コマンド
    const cm = /^[@＠](\S+)\s*(.*)$/.exec(line);
    if (cm) {
      const rawCmd = cm[1].normalize('NFKC').toLowerCase();
      const cmd = CMD_ALIASES[rawCmd];
      const rest = cm[2] ?? '';
      if (!cmd) {
        err(c, `「@${cm[1]}」というコマンドはありません`);
        continue;
      }
      switch (cmd) {
        case 'bg': {
          const a = parseActionCommand(c, 'bg', rest);
          if (a && a.do === 'bg') c.ops.push({ k: 'bg', line: c.line, asset: a.asset });
          break;
        }
        case 'bgm':
        case 'bgmstop': {
          const a = parseActionCommand(c, cmd, rest);
          if (a && a.do === 'bgm') c.ops.push({ k: 'bgm', line: c.line, asset: a.asset });
          break;
        }
        case 'se': {
          if (!rest.trim()) {
            err(c, '@効果音 には素材名が必要です');
            break;
          }
          c.ops.push({ k: 'se', line: c.line, asset: resolveAsset(c, rest, 'audio') });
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
          c.ops.push({ k: 'show', line: c.line, char: ch.id, asset, pos });
          break;
        }
        case 'hide': {
          const r = rest.trim();
          if (!r || ALL_WORDS.includes(normalizeName(r))) {
            c.ops.push({ k: 'hide', line: c.line, char: '*' });
            break;
          }
          const ch = findCharacter(ctx.characters, r);
          if (!ch) err(c, `キャラクター「${r}」が見つかりません`);
          else c.ops.push({ k: 'hide', line: c.line, char: ch.id });
          break;
        }
        case 'page':
          c.ops.push({ k: 'page', line: c.line });
          break;
        case 'reader': {
          const r = normalizeName(rest);
          if (!r) {
            err(c, '@読み手 には「キャラ名」「誰でも」「GM」「戻す」のどれかを書きます');
            break;
          }
          if (['誰でも', 'だれでも', 'anyone', ...ALL_WORDS.map(normalizeName)].includes(r)) c.ops.push({ k: 'reader', line: c.line, who: 'anyone' });
          else if (['gm', 'ｇｍ'].includes(r)) c.ops.push({ k: 'reader', line: c.line, who: 'gm' });
          else if (['戻す', 'もどす', 'default', 'なし', '元に戻す'].includes(r)) c.ops.push({ k: 'reader', line: c.line, who: 'default' });
          else {
            const ch = findCharacter(ctx.characters, rest.trim());
            if (!ch) err(c, `キャラクター「${rest.trim()}」が見つかりません`);
            else c.ops.push({ k: 'reader', line: c.line, who: `char:${ch.id}` });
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
          ifStack.push({ pendingJmpIfNot: c.ops.length, endJumps: [], line: c.line, sawElse: false });
          c.ops.push({ k: 'jmpIfNot', line: c.line, cond, to: -1 });
          break;
        }
        case 'elif': {
          const top = ifStack[ifStack.length - 1];
          if (!top || top.sawElse) {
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
          const top = ifStack[ifStack.length - 1];
          if (!top || top.sawElse) {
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
          const top = ifStack.pop();
          if (!top) {
            err(c, '@ここまで に対応する @もし がありません');
            break;
          }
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
        default: {
          const action = parseActionCommand(c, cmd, rest);
          if (action) c.ops.push({ k: 'act', line: c.line, action });
        }
      }
      continue;
    }

    // セリフ： 名前「……」
    const sm = /^([^\s「」『』：:。、！？!?（）()]{1,16})([「『])(.*)$/.exec(line);
    if (sm) {
      const close = sm[2] === '「' ? '」' : '』';
      const rest = sm[3];
      const isWholeQuote = rest.endsWith(close) || !rest.includes(close);
      if (isWholeQuote) {
        const name = sm[1];
        if (NARRATOR_NAMES.includes(normalizeName(name))) {
          const inner = rest.endsWith(close) ? rest.slice(0, -1) : rest;
          c.ops.push({ k: 'narr', line: c.line, text: inner });
          continue;
        }
        const ch = findCharacter(ctx.characters, name);
        const text = sm[2] + (rest.endsWith(close) ? rest : rest + close);
        c.ops.push({ k: 'say', line: c.line, name: ch ? ch.name : name, char: ch?.id, text });
        continue;
      }
    }
    // セリフ： 名前：……（キャラ名・ナレーションの時だけ）
    const cmn = /^([^\s「」『』：:。、！？!?]{1,16})\s*[：:]\s*(.+)$/.exec(line);
    if (cmn) {
      const name = cmn[1];
      if (NARRATOR_NAMES.includes(normalizeName(name))) {
        c.ops.push({ k: 'narr', line: c.line, text: cmn[2] });
        continue;
      }
      const ch = findCharacter(ctx.characters, name);
      if (ch) {
        c.ops.push({ k: 'say', line: c.line, name: ch.name, char: ch.id, text: cmn[2] });
        continue;
      }
    }
    // 地の文
    c.ops.push({ k: 'narr', line: c.line, text: line });
  }

  if (choice) {
    c.line = choice.line;
    err(c, '@選択肢 が @選択肢終わり で閉じられていません');
  }
  while (ifStack.length) {
    const top = ifStack.pop()!;
    c.line = top.line;
    err(c, '@もし が @ここまで で閉じられていません');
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
  { group: 'セリフ', label: 'ナレーション', snippet: 'ナレーション「地の文」', help: '普通の文もナレーションになります。誰が「次へ」を押すかは @読み手 で決められます' },
  { group: 'セリフ', label: '地の文を読む人', snippet: '@読み手 キャラ名', help: 'ここから先の地の文・NPCのセリフは、そのキャラのPLが「次へ」を押します。「@読み手 誰でも」「@読み手 GM」「@読み手 戻す」（フェーズの設定に戻す）も使えます' },
  { group: 'セリフ', label: '見出し', snippet: '# 見出し', help: '場面の区切りを表示します' },
  { group: 'セリフ', label: '改ページ', snippet: '@改ページ', help: 'これまでのセリフを画面から消します（履歴には残ります）' },
  { group: '書式', label: '太字', snippet: '**太字**', help: '' },
  { group: '書式', label: '赤字', snippet: '[赤]赤い文字[/赤]', help: '色は 赤・青・緑・黄・灰・紫 が使えます' },
  { group: '書式', label: '大きい文字', snippet: '[大]大きい文字[/大]', help: '[小]…[/小] で小さい文字' },
  { group: '書式', label: 'ルビ', snippet: '｜漢字《かんじ》', help: '漢字の直後なら《》だけでもOK' },
  { group: '書式', label: '変数の値を表示', snippet: '{変数名}', help: '変数の現在の値に置き換わります' },
  { group: '画像・立ち絵', label: '背景を変える', snippet: '@背景 素材名', help: '「@背景 なし」で消します' },
  { group: '画像・立ち絵', label: '立ち絵を出す', snippet: '@立ち絵 キャラ名 表情 左', help: '位置は 左・中央・右。表情はキャラ設定の表情差分の名前' },
  { group: '画像・立ち絵', label: '立ち絵を消す', snippet: '@退場 キャラ名', help: '「@退場 全員」で全部消します' },
  { group: '音', label: 'BGMを流す', snippet: '@BGM 素材名', help: '前のBGMは止まります' },
  { group: '音', label: 'BGMを止める', snippet: '@BGM停止', help: '' },
  { group: '音', label: '効果音', snippet: '@効果音 素材名', help: '' },
  { group: '配る・進める', label: '情報・アイテムを配る', snippet: '@配布 アイテム名 → キャラ名', help: '「→ 全員」で全体に公開。省略しても全体公開' },
  { group: '配る・進める', label: '公開する', snippet: '@公開 アイテム名', help: '持ち主に関係なく全員が見られるようにします' },
  { group: '配る・進める', label: 'ポップアップ', snippet: '@ポップアップ 表示する文', help: '全員の画面に表示します' },
  { group: '配る・進める', label: '別のフェーズへ', snippet: '@フェーズ移動 フェーズ名', help: '' },
  { group: '配る・進める', label: 'タイマー開始', snippet: '@タイマー 5分', help: '「@タイマー +60」で延長、「@タイマー 停止」' },
  { group: '配る・進める', label: '場所へ移動', snippet: '@移動 場所名', help: '全員をその場所へ（Discordのボイスも自動で移動）。「→ キャラ名」でその人だけ' },
  { group: '変数・分岐', label: '変数を変える', snippet: '@変数 変数名 = 1', help: '名前だけ書くとオン（true）' },
  { group: '変数・分岐', label: '数を足す', snippet: '@加算 変数名 1', help: 'キャラごとの変数は「@加算 調査ポイント 1 全員」' },
  { group: '変数・分岐', label: '条件で出し分け', snippet: '@もし 変数名 >= 1\n条件に合う時の文\n@それ以外\n合わない時の文\n@ここまで', help: '条件: 変数名 / !変数名 / 所持:アイテム名 / 投票:フェーズ名=選択肢 / A && B / A || B' },
  { group: '変数・分岐', label: '選択肢', snippet: '@選択肢 全員 どうする？\n* 調べる -> #調べる\n* やめておく -> @変数 慎重 = true\n@選択肢終わり', help: '選ぶ人: 全員（早い者勝ち）/ 投票（多数決）/ GM / キャラ名' },
  { group: '変数・分岐', label: 'ラベル', snippet: '@ラベル 調べる', help: '選択肢の「-> #ラベル名」や @ジャンプ の飛び先' },
  { group: '変数・分岐', label: 'ジャンプ', snippet: '@ジャンプ ラベル名', help: '' },
  { group: 'Discord', label: '全員を全体ボイスへ', snippet: '@ボイス 全体', help: 'Discord連携時、全員を全体ボイスチャンネルに移動' },
  { group: 'Discord', label: 'キャラ別の個室へ', snippet: '@ボイス 個室', help: '各プレイヤーを自分のキャラの個室ボイスへ移動' },
  { group: 'Discord', label: '全員ミュート', snippet: '@ミュート 全員', help: '「@ミュート 解除」で戻します' },
  { group: 'Discord', label: 'Discordに通知', snippet: '@通知 メッセージ', help: '進行チャンネルに投稿します' },
];
