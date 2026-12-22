import type { ElementV, PlayView } from '../../../shared/protocol';
import { SYSTEM_LABEL, type SystemKind } from '../../../shared/scenario';
import { webGameUrl } from '../../../shared/game';

export type TutorialIcon = 'read' | 'tap' | 'drag' | 'zoom' | 'type' | 'select' | 'route' | 'book' | 'clock' | 'sound';
export interface TutorialStep { icon: TutorialIcon; title: string; body: string }

// この人が今受け取っている画面だけを使う。非表示の要素や先のフェーズは調べない。
export function tutorialSteps(view: PlayView, hud: ElementV[]): TutorialStep[] {
  const { room, phase, me, script, vote } = view;
  const steps: TutorialStep[] = [];
  const add = (icon: TutorialIcon, title: string, body: string) => steps.push({ icon, title, body });
  const playing = room.status === 'playing';
  const participant = !room.watching && me.role !== 'spectator';
  const screen = playing && !vote ? view.screen : undefined;
  const elements = [...(screen?.elements ?? []), ...hud].filter(el => !el.hiddenFromMe);
  const active = elements.filter(el => el.type !== 'system' && el.clickable && !el.disabled);
  const tips = (kind: SystemKind, icon: TutorialIcon, body: string) => {
    const el = hud.find(e => e.type === 'system' && e.sys === kind && !e.hiddenFromMe);
    if (!el) return;
    const custom = el.label && el.label !== SYSTEM_LABEL[kind] ? el.label : undefined;
    const title = kind === 'advance' ? custom ?? view.advanceLabel : custom;
    add(icon, title || SYSTEM_LABEL[kind], body);
  };

  // 開いている間も進行は続く。確認画面の下にある盤面の操作は案内しない。
  if (playing && phase?.gate) {
    const { gate, chapterTitle } = phase;
    const confirm = gate.canConfirm && (!chapterTitle || chapterTitle.hold);
    add(confirm ? 'tap' : 'read', '場面の案内', confirm
      ? '案内を読み終えたら「' + gate.label + '」を押します。'
      : '案内を読みながら場面が切り替わるまで待ちます。');
    return steps;
  }
  if (room.status === 'lobby') {
    const canStart = participant && (me.control || (room.mode === 'gmless' && me.role === 'player'));
    add('select', '参加者を確認する', canStart
      ? '参加者がそろったら「ゲームを始める」を押します。'
      : '自分の名前が表示されたら、ゲームが始まるまでこの画面で待ちます。');
  }
  if (playing && phase?.kind === 'charSelect' && me.role === 'player') {
    add('select', '担当を選ぶ', '紹介を読んで、空いている役の「このキャラにする」を押します。');
  }
  if (playing && phase?.kind === 'handout' && view.handouts.some(h => h.charId === me.charId)) {
    add('book', 'ハンドアウトを読む', '自分の役の事情や目標を確認します。どこまで話してよいかは、本文の指示に従ってください。');
  }
  if (playing && script && !vote) {
    const line = script.lines.at(-1);
    if (participant && script.choice?.canChoose) add('select', '選択肢を選ぶ', '答えを一つ押すと、その場で選択が送られます。');
    else if (!script.choice && !script.done && line) {
      if (line.mode === 'video') add('tap', '映像を見る', '自動で始まらないときは「動画を再生」を押します。');
      else if (line.kind !== 'stop') add('read', '読み合わせ', participant && script.canAdvance
        ? '読み終えたら文章の枠を押して進みます。文字が出ている途中に押すと全文が表示されます。'
        : '今は読む人の操作を待ちます。「履歴」で前の文章を読み返せます。');
      else if (participant && script.canAdvance) add('tap', '続きを見る', '画面を押すと先へ進みます。音声や演出が終わるまで待つ場面もあります。');
    }
  }
  if (playing && vote?.canVote && participant) {
    if (vote.free) add('type', '自由回答', '回答を入力し、「回答を確定」を押して送ります。');
    else if (vote.max > 1) add('select', '複数の候補に投票する', '指定の数だけ候補を選び、「回答を確定」を押します。選んだ候補をもう一度押すと外せます。');
    else add('select', '投票する', '候補を一つ押すと、その場で投票できます。');
  }
  if (playing && participant) {
    const game = phase?.game;
    if (game?.content && (game.source === 'html' || (game.source === 'url' && webGameUrl(game.content)))) {
      add('tap', 'ゲームを開く', '案内を確認してから「ゲームを開く」を押します。個人情報やパスワードは入力しないでください。');
    }
    if (active.some(el => el.type !== 'input')) add('tap', '気になるところを調べる', 'ボタンや絵を一度押します。ポイントが表示されていたら、使う数を確認してから押してください。');
    if (active.some(el => el.type === 'input')) add('type', '答えを入力する', '解答欄に答えを書き、「決定」を押します。');
    if (screen && elements.some(el => el.movable)) add('drag', 'カードを動かす',
      '札を押したまま動かし、置きたい場所で離します。新しい位置はほかの人にも伝わります。');
    if (!vote && phase?.kind === 'explore' && view.moveMenu && view.locations?.some(loc => !loc.here && !loc.full)) {
      add('route', '別の場所に行く', '画面右の一覧で、移動したい場所の名前を押します。');
    }
  }
  if (screen?.zoomable) add('zoom', '盤面を拡大する', '左下の「＋」「−」で倍率を変えます。空いた場所をドラッグして見渡し、倍率の数字を押すと元に戻ります。');
  if (playing && participant) {
    tips('ready', 'select', '準備ができたら押します。場面が変わる前なら、もう一度押して取り消せます。');
    tips('advance', 'tap', '今の場面を終えて先に進みます。みんなの準備を確かめてから押してください。');
  }
  tips('docs', 'book', '受け取った資料を確認します。カードを押すと詳しい内容を読めます。');
  tips('chars', 'select', '登場人物の紹介を読み返せます。');
  tips('timer', 'clock', '残り時間が表示されます。遊び方を読んでいる間も時間は進みます。');
  tips('voice', 'sound', view.call ? '押すと通話に入ります。入った後は、押すたびに自分のマイクのオン・オフが切り替わります。' : 'Discordのボイスチャンネルを開きます。');
  tips('settings', 'sound', view.call ? '音楽・効果音・通話の音量と、自分の声のノイズキャンセルを変えられます。' : '音楽や効果音の音量を調整できます。');
  if (!steps.length) add('read', '画面を確認する', '今は案内できる操作がありません。場面が変わったら、もう一度ここを開いてください。');
  return steps;
}
