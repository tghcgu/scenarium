// 画面の要素（ボタン・画像・テキストなど）。プレイ画面とエディターで共通の見た目。
import { type CSSProperties, useState } from 'react';
import type { ElementV } from '../../../shared/protocol';
import type { ElementStyle, ElementType } from '../../../shared/scenario';
import { cx } from '../lib/util';
import { RichText } from '../ui/RichText';
import type { Act } from '../lib/room';
import { useDeck } from './Deck';
import { CharacterStatusPanel } from './CharacterStatusPanel';

export interface ElementVisualProps {
  status?: ElementV['status'];
  onOpenItem?: (id:string) => void;
  opensDialog?: boolean;
  type: ElementType;
  label?: string;
  sub?: string;
  image?: string;
  style?: ElementStyle;
  item?: { name: string; image?: string; visible: boolean; hoverImage?: boolean };
  disabled?: boolean;
  done?: boolean;
  clickable?: boolean;
  costText?: string;
  remaining?: number;
  editor?: boolean;
  hiddenFromMe?: boolean;
  badge?: boolean; // 新しい物がある印（システムボタン）
  on?: boolean; // 押している状態（準備完了など）
  onClick?: () => void;
  onAnswer?: (text: string) => Promise<boolean> | void;
}

export function elementCss(type: ElementType, s?: ElementStyle): CSSProperties {
  const css: CSSProperties = {};
  if (!s) return css;
  if (s.bg && type !== 'panel' && type !== 'text' && type !== 'image' && type !== 'character') css.background = s.bg;
  if (s.bg && type === 'text') css.background = s.bg;
  if (s.fg) css.color = s.fg;
  // システムボタンは小さい画面でも読めるように、最低の大きさを決めておく
  if (s.size) css.fontSize = type === 'system' ? `max(${s.size}cqh, 11px)` : `${s.size}cqh`;
  if (s.radius != null) css.borderRadius = `${s.radius * 0.1}cqh`;
  if (s.opacity != null) css.opacity = s.opacity;
  if (s.border) css.border = s.border;
  if (s.align) {
    css.textAlign = s.align;
    css.justifyContent = s.align === 'left' ? 'flex-start' : s.align === 'right' ? 'flex-end' : 'center';
    if (type === 'button') css.alignItems = s.align === 'left' ? 'flex-start' : s.align === 'right' ? 'flex-end' : 'center';
  }
  return css;
}

function InputBox({ disabled, onAnswer, label }: { disabled?: boolean; label?: string; onAnswer?: (t: string) => Promise<boolean> | void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      style={{ display: 'contents' }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!text.trim() || !onAnswer || busy) return;
        setBusy(true);
        const correct = await onAnswer(text);
        setBusy(false);
        if (correct) setText('');
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <input value={text} placeholder={label ?? '答えを入力'} disabled={disabled || busy} onChange={(e) => setText(e.target.value)} maxLength={100} />
      <button type="submit" disabled={disabled || busy || !text.trim()}>
        決定
      </button>
    </form>
  );
}

export function ElementVisual(p: ElementVisualProps) {
  const s = p.style;
  const css = elementCss(p.type, s);
  const interactive = !p.editor && p.clickable && !p.disabled;
  const onClick = interactive ? p.onClick : undefined;
  const hidden = p.hiddenFromMe ? 'el-hidden-gm' : undefined;

  switch (p.type) {
    case 'status':
      return <CharacterStatusPanel data={p.status} css={css} hidden={hidden} open={p.onOpenItem}/>;
    case 'system':
      return (
        <div
          className={cx('el el-button el-system', s?.shadow && 'el-shadow', p.on && 'el-on', hidden)}
          style={{ background: '#1c1c1e', color: '#fff', borderRadius: '0.2cqh', ...css }}
          onClick={p.editor ? undefined : p.onClick}
          role={p.editor ? undefined : 'button'}
          aria-haspopup={p.opensDialog ? 'dialog' : undefined}
          tabIndex={p.opensDialog ? 0 : undefined}
          onKeyDown={p.opensDialog ? e => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              e.stopPropagation();
              if (!e.repeat) e.currentTarget.click();
            }
          } : undefined}
        >
          {p.image && <img src={p.image} alt="" style={{ maxHeight: '70%', maxWidth: '90%', objectFit: 'contain' }} />}
          {p.label && <span className="el-system-label">{p.label}</span>}
          {p.badge && <span className="el-badge" />}
        </div>
      );
    case 'button':
      return (
        <div
          className={cx('el el-button', s?.shadow && 'el-shadow', p.disabled && 'el-disabled', hidden)}
          style={{ background: '#2f2f33', color: '#fff', borderRadius: '0.2cqh', ...css }}
          onClick={onClick}
          role={interactive ? 'button' : undefined}
        >
          {p.image && <img src={p.image} alt="" style={{ maxHeight: '60%', maxWidth: '90%', objectFit: 'contain' }} />}
          {p.label && <RichText inline text={p.label} />}
          {p.sub && <span className="el-sub">{p.sub}</span>}
          {(p.costText || p.remaining != null) && !p.done && (
            <span className="el-meta">
              {p.costText}
              {p.remaining != null ? `${p.costText ? '・' : ''}残り${p.remaining}` : ''}
            </span>
          )}
          {p.done && <span className="el-done-mark">調査済み</span>}
        </div>
      );
    case 'panel':
      return (
        <div className={cx('el el-panel', p.disabled && 'el-disabled', hidden)} style={{ borderRadius: css.borderRadius }} onClick={onClick}>
          {p.editor ? <div className="ed-panel-outline">{p.label || '透明パネル'}</div> : p.label ? <span className="el-panel-label">{p.label}</span> : null}
        </div>
      );
    case 'text':
      return (
        <div
          className={cx('el el-text', s?.shadow && 'el-text-shadow', p.clickable && 'el-clickable', hidden)}
          style={{ color: '#fff', ...css, padding: s?.bg ? '0.8cqh 1cqw' : undefined }}
          onClick={onClick}
        >
          <RichText inline text={p.label ?? ''} />
        </div>
      );
    case 'image':
      return (
        <div className={cx('el el-image', p.clickable && 'el-clickable', hidden)} style={{ borderRadius: css.borderRadius, opacity: css.opacity }} onClick={onClick}>
          {p.image ? <img src={p.image} alt="" /> : p.editor ? <div className="ed-panel-outline">画像を選んでください</div> : null}
        </div>
      );
    case 'character':
      return (
        <div className={cx('el el-character', p.clickable && 'el-clickable', hidden)} style={{ opacity: css.opacity }} onClick={onClick}>
          {p.image ? <img src={p.image} alt="" /> : p.editor ? <div className="ed-panel-outline">キャラを選んでください</div> : null}
        </div>
      );
    case 'item': {
      const it = p.item;
      const visible = it?.visible ?? true;
      return (
        <div className={cx('el el-item', !visible && 'el-item-back', it?.hoverImage && 'el-item-zoom', hidden)} style={{ borderRadius: css.borderRadius }} onClick={p.editor ? undefined : p.onClick}>
          {it?.image ? <img src={it.image} alt="" /> : <span style={{ flex: 1, display: 'flex', alignItems: 'center', fontSize: '5cqh' }}>{visible ? '資料' : '？'}</span>}
          <span className="el-item-name">{it?.name ?? '情報・アイテム'}</span>
          {!p.done && p.costText && <span className="el-item-name">{p.costText}</span>}
        </div>
      );
    }
    case 'input':
      return (
        <div className={cx('el el-input', hidden)} style={{ background: '#222224', color: '#fff', borderRadius: '0.2cqh', ...css }}>
          {p.done ? (
            <span className="el-solved">{p.label ? `${p.label}：` : ''}解決済み</span>
          ) : p.editor ? (
            <>
              <input placeholder={p.label ?? '答えを入力'} disabled />
              <button disabled>決定</button>
            </>
          ) : (
            <InputBox label={p.label} disabled={!p.clickable || p.disabled} onAnswer={p.onAnswer} />
          )}
        </div>
      );
  }
}

export function confirmInspection(el: ElementV) {
  if (el.lockedMessage != null) {
    window.alert(el.lockedMessage || '今は調べられません');
    return false;
  }
  return !el.confirmMessage || window.confirm(el.confirmMessage);
}

/** プレイ画面の要素レイヤー */
export function ScreenLayer({
  elements,
  act,
  onAnswer,
  onOpenItem,
}: {
  elements: ElementV[];
  act: Act;
  onAnswer: (id: string, text: string) => Promise<boolean>;
  onOpenItem: (itemId: string) => void;
}) {
  const deck = useDeck(elements,act);
  return (
    <div className="layer" style={{ zIndex: 3 }}>
      {deck.modal}
      {elements.map((el) => (
        <div key={el.id} data-card={el.movable ? el.id : undefined} title={el.help} style={{ position: 'absolute', left: `${el.x}%`, top: `${el.y}%`, width: `${el.w}%`, height: `${el.h}%` }}>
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
                else if (confirmInspection(el)) void act({ t:'click', element:el.id, confirmId:el.confirmId });
              }
              else if (el.type === 'item' && el.item?.visible) onOpenItem(el.item.id);
            }}
            onAnswer={(text) => onAnswer(el.id, text)}
          />
        </div>
      ))}
    </div>
  );
}
