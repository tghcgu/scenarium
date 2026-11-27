// 共通の画面（HUD）：作者が置いたボタン（資料・メモ・設定・準備完了・次へ など）を、画面の中に出す
import { useEffect, useState } from 'react';
import type { ElementV, PlayView } from '../../../shared/protocol';
import { SYSTEM_LABEL, type SystemKind } from '../../../shared/scenario';
import type { Act } from '../lib/room';
import { fmtTime } from '../lib/util';
import { ElementVisual } from './Elements';

/** 画面の中で開く窓 */
export type PanelKind = 'docs' | 'chars' | 'notes' | 'log' | 'chat' | 'settings' | 'gm';

export const PANEL_TITLE: Record<PanelKind, string> = {
  docs: '資料',
  chars: 'キャラクター',
  notes: 'メモ',
  log: 'ログ',
  chat: 'チャット',
  settings: '設定',
  gm: '進行',
};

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
      return !!view.room.discord?.linked && !!view.room.discord.mainVoiceUrl && view.me.role !== 'gm';
    case 'timer':
      return !lobby && (view.timer.running || !!view.timer.remaining);
    case 'settings':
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
  host,
  onPanel,
  onOpenItem,
}: {
  view: PlayView;
  act: Act;
  now: () => number;
  badges: Partial<Record<SystemKind, boolean>>;
  host: boolean;
  onPanel: (p: PanelKind) => void;
  onOpenItem: (itemId: string) => void;
}) {
  const [, tick] = useState(0);
  const ticking = view.timer.running && view.hud.some((e) => e.sys === 'timer');
  useEffect(() => {
    if (!ticking) return;
    const i = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(i);
  }, [ticking]);

  const r = view.ready;
  const run = (el: ElementV) => {
    switch (el.sys) {
      case 'ready':
        return void act({ t: 'ready', value: !r.mine });
      case 'advance':
        return void act({ t: 'advance' });
      case 'voice':
        if (view.room.discord?.mainVoiceUrl) window.open(view.room.discord.mainVoiceUrl, '_blank', 'noreferrer');
        return;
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
    if (k === 'ready' && r.mine) return custom ? `${custom}（取り消す）` : '準備完了を取り消す';
    if (k === 'advance') return custom ?? view.advanceLabel ?? SYSTEM_LABEL.advance;
    return el.label || SYSTEM_LABEL[k];
  };

  const els = view.hud.filter((el) => el.type !== 'system' || (el.sys && sysVisible(el.sys, view)));
  const box = (el: { x: number; y: number; w: number; h: number }) => ({ position: 'absolute' as const, left: `${el.x}%`, top: `${el.y}%`, width: `${el.w}%`, height: `${el.h}%` });
  return (
    <div className="layer hud-layer">
      {els.map((el) => (
        <div key={el.id} style={box(el)}>
          {el.type === 'system' ? (
            <ElementVisual
              type="system"
              label={label(el)}
              image={el.image}
              style={el.style}
              hiddenFromMe={el.hiddenFromMe}
              badge={!!el.sys && !!badges[el.sys]}
              on={el.sys === 'ready' && r.mine}
              onClick={() => run(el)}
            />
          ) : (
            <ElementVisual
              type={el.type}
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
                if (el.clickable && !el.disabled) void act({ t: 'click', element: el.id, hud: true });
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
      {host && (
        <div style={box({ x: 1.5, y: 89, w: 10, h: 8 })}>
          <ElementVisual type="system" label="進行" style={{ bg: '#2a2418', fg: '#dcb85c', size: 2.8, radius: 2, border: '0.25cqh solid #c8a03c' }} onClick={() => onPanel('gm')} />
        </div>
      )}
    </div>
  );
}
