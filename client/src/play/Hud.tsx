// 共通の画面（HUD）：作者が置いたボタン（資料・キャラ・設定・準備完了・次へ など）を、画面の中に出す
import { useEffect, useState } from 'react';
import type { ElementV, PlayView } from '../../../shared/protocol';
import { defaultHud, SYSTEM_LABEL, type SystemKind } from '../../../shared/scenario';
import { useCall } from '../lib/call';
import type { Act } from '../lib/room';
import { fmtTime } from '../lib/util';
import { confirmInspection, elementCss, ElementVisual } from './Elements';
import { Tutorial } from './TutorialPanel';
import { callLabel, pressCall, speakable } from './CallUi';
import { useDeck } from './Deck';

/** 画面の中で開く窓 */
export type PanelKind = 'docs' | 'chars' | 'settings' | 'gm';

export const PANEL_TITLE: Record<PanelKind, string> = {
  docs: '資料',
  chars: 'キャラクター',
  settings: '設定',
  gm: '進行',
};

/** 作者が置いていない時に出す、通話とマイクのボタン。ほかのボタンと重ならない所に置く */
function voiceButton(hud: ElementV[]): ElementV {
  const { id, w, h, style } = defaultHud().elements.find((el) => el.sys === 'voice')!;
  const spots = [[46.5, 2], [35, 2], [23.5, 2], [88.5, 10], [77, 10]];
  const [x, y] = spots.find(([x, y]) => hud.every((el) => el.x >= x + w || el.x + el.w <= x || el.y >= y + h || el.y + el.h <= y)) ?? spots[0];
  return { id, type: 'system', sys: 'voice', x, y, w, h, style, clickable: true, disabled: false, done: false };
}

function timerText(view: PlayView, now: () => number) {
  const t = view.timer;
  if (!t.running && !t.remaining) return null;
  const left = t.running && t.endsAt ? t.endsAt - now() : (t.remaining ?? 0);
  return `${t.running ? '' : '停止中 '}${fmtTime(left)}`;
}

/** システムボタンを今出すかどうか（押しても意味がない時は出さない） */
function sysVisible(kind: SystemKind, view: PlayView): boolean {
  const lobby = view.room.status === 'lobby';
  switch (kind) {
    case 'ready':
      return view.ready.enabled && view.me.role === 'player' && view.room.status === 'playing';
    case 'advance':
      // 台本の文章はテキスト欄のクリックで進むので、その間は出さない
      return view.canAdvance && !(view.script && !view.script.done);
    case 'voice':
      if (view.call) return true;
      return !!view.room.discord?.linked && !!view.room.discord.mainVoiceUrl && view.me.role !== 'gm';
    case 'timer':
      return !lobby && (view.timer.running || !!view.timer.remaining);
    case 'settings':
    case 'tutorial':
      return true;
    default:
      return !lobby;
  }
}

export function HudLayer({
  view,
  act,
  now,
  badges,
  onPanel,
  onOpenItem,
}: {
  view: PlayView;
  act: Act;
  now: () => number;
  badges: Partial<Record<SystemKind, boolean>>;
  onPanel: (p: PanelKind) => void;
  onOpenItem: (itemId: string) => void;
}) {
  useCall();
  const [, tick] = useState(0);
  const [tutorial, setTutorial] = useState<string | null>(null);
  const ticking = view.timer.running && view.hud.some((e) => e.sys === 'timer');
  useEffect(() => {
    if (!ticking) return;
    const i = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(i);
  }, [ticking]);

  const r = view.ready;
  const run = (el: ElementV) => {
    switch (el.sys) {
      case 'tutorial':
        return setTutorial(el.id);
      case 'ready':
        return void act({ t: 'ready', value: !r.mine });
      case 'advance':
        return void act({ t: 'advance' });
      case 'voice':
        if (view.call) return pressCall(view);
        if (view.room.discord?.mainVoiceUrl) window.open(view.room.discord.mainVoiceUrl, '_blank', 'noreferrer');
        return;
      case 'progress':
      case 'timer':
      case undefined:
        return;
      default:
        onPanel(el.sys);
    }
  };
  const label = (el: ElementV) => {
    const k = el.sys!;
    const custom = el.label && el.label !== SYSTEM_LABEL[k] ? el.label : undefined;
    if (k === 'timer') return timerText(view, now) ?? '';
    if (k === 'voice' && view.call) return callLabel(view, custom);
    if (k === 'ready' && r.mine) return custom ? `${custom}（取り消す）` : '準備完了を取り消す';
    if (k === 'advance') return custom ?? view.advanceLabel ?? SYSTEM_LABEL.advance;
    return el.label || SYSTEM_LABEL[k];
  };

  const els = view.hud.filter((el) => el.type !== 'system' || (el.sys && el.sys in SYSTEM_LABEL && sysVisible(el.sys, view)));
  if (view.call && !view.hud.some((el) => el.sys === 'voice')) els.push(voiceButton(view.hud));
  const help = els.find(el => el.sys === 'tutorial' && el.id === tutorial);
  const deck = useDeck(els,act,true);
  const box = (el: ElementV) => {
    const size = { position: 'absolute' as const, top: `${el.y}%`, width: `${el.w}%`, height: `${el.h}%` };
    // 通話の表示が切れる小画面では、ほかのボタンがない範囲で左側に広げる。
    if (view.call && el.sys === 'voice' && !el.image) {
      const right = el.x + el.w;
      const left = Math.max(0, ...els.filter(b => b !== el && b.x < el.x && b.y < el.y + el.h && b.y + b.h > el.y).map(b => b.x + b.w));
      return { ...size, right: `${100 - right}%`, minWidth: `min(92px, ${Math.max(0, right - left - 1)}%)` };
    }
    return { ...size, left: `${el.x}%` };
  };
  return (
    <div className="layer hud-layer">
      {els.map((el) => (
        <div key={el.id} title={el.help} style={box(el)}>
          {el.type === 'system' && el.sys === 'progress' ? (
            el.milestones?.length ? <ol aria-label="進み具合" className="hud-progress" style={elementCss('system',el.style)}>
              {el.milestones.map((m,i) => <li key={i} className="ellipsis" aria-current={m.state==='current' ? 'step' : undefined}>
                {m.state==='done' && '✓ '}{m.label}
              </li>)}
            </ol> : null
          ) : el.type === 'system' ? (
            <ElementVisual
              type="system"
              label={label(el)}
              opensDialog={el.sys === 'tutorial'}
              image={el.image}
              style={el.style}
              hiddenFromMe={el.hiddenFromMe}
              badge={!!el.sys && !!badges[el.sys]}
              on={(el.sys === 'ready' && r.mine) || (el.sys === 'voice' && speakable(view))}
              onClick={() => run(el)}
            />
          ) : (
            <ElementVisual
              type={el.type}
              status={el.status}
              onOpenItem={onOpenItem}
              label={el.label}
              sub={el.sub}
              image={el.image}
              style={el.style}
              item={el.item}
              disabled={el.disabled}
              done={el.done}
              clickable={el.clickable}
              hiddenFromMe={el.hiddenFromMe}
              costText={el.cost ? `${el.cost.amount}pt` : undefined}
              remaining={el.remaining}
              onClick={() => {
                if (el.clickable && !el.disabled) {
                  if (el.deck) deck.open(el);
                  else if (confirmInspection(el)) void act({ t: 'click', element: el.id, hud: true, confirmId: el.confirmId });
                }
                else if (el.type === 'item' && el.item?.visible) onOpenItem(el.item.id);
              }}
              onAnswer={async (text) => {
                const res = await act({ t: 'answer', element: el.id, text, hud: true });
                return res.ok && (res.data as { correct?: boolean })?.correct === true;
              }}
            />
          )}
        </div>
      ))}
      {deck.modal}
      {help && <Tutorial key={view.me.memberId} title={label(help)} view={view} hud={els} onClose={() => setTutorial(null)} />}
    </div>
  );
}
