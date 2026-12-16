import { useRef, useState, type PointerEvent, type ReactNode } from 'react';
import type { ElementV, ScreenV } from '../../../shared/protocol';
import { boardPoint } from '../../../shared/board';
import { clamp } from '../lib/util';
import type { Act } from '../lib/room';
import './board.css';

interface Point { x: number; y: number }
interface Gesture {
  id: number;
  start: Point;
  origin: Point;
  card?: ElementV;
  moved: boolean;
}

const center = { x: 0, y: 0 };
const limit = (n: number, zoom: number) => clamp(n, -(zoom - 1) * 50, (zoom - 1) * 50);

// 背景と盤面だけを一緒に拡大する。カメラは端末ごと、カードの位置は卓ごとに保持する。
export function BoardLayer({ screen, act, children, background }: {
  screen: ScreenV;
  act: Act;
  children: (elements: ElementV[]) => ReactNode;
  background: ReactNode;
}) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point>(center);
  const [preview, setPreview] = useState<(Point & { id: string }) | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);
  const saving = useRef(false);
  const movable = screen.elements.some(el => el.movable);
  const changeZoom = (value: number) => {
    setPan({ x: limit(pan.x * value / zoom, value), y: limit(pan.y * value / zoom, value) });
    setZoom(value);
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !e.isPrimary || gesture.current) return;
    suppressClick.current = false;
    if ((e.target as Element).closest('button,input,textarea,a')) return;
    const id = (e.target as Element).closest<HTMLElement>('[data-card]')?.dataset.card;
    const card = screen.elements.find(el => el.id === id && el.movable);
    if ((!card && zoom === 1) || (card && saving.current)) return;
    gesture.current = { id:e.pointerId, start:{x:e.clientX,y:e.clientY}, origin:card ?? pan, card, moved:false };
  };
  function position(e: PointerEvent<HTMLDivElement>, g: Gesture) {
    const dx = e.clientX - g.start.x;
    const dy = e.clientY - g.start.y;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = g.origin.x + dx * 100 / rect.width / (g.card ? zoom : 1);
    const y = g.origin.y + dy * 100 / rect.height / (g.card ? zoom : 1);
    return g.card ? boardPoint(g.card, x,y,screen.gridSize) : { x: limit(x,zoom), y:limit(y,zoom) };
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    if (!g.moved) {
      if (Math.hypot(e.clientX-g.start.x,e.clientY-g.start.y)<5) return;
      g.moved = true;
      suppressClick.current = true;
      e.currentTarget.setPointerCapture(g.id);
    }
    const point = position(e,g);
    if (g.card) setPreview({id:g.card.id,...point});
    else setPan(point);
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    if (!g.moved || !g.card) return;
    if (e.type !== 'pointerup' || !screen.key) return setPreview(null);
    const point = position(e,g);
    setPreview({id:g.card.id,...point});
    saving.current = true;
    void act({ t:'board.move',screen:screen.key,element:g.card.id,...point }).finally(() => {
      saving.current = false;
      setPreview(null);
    });
  };
  const floating = screen.elements.filter(el => !el.pinned);
  const fixed = screen.elements.filter(el => el.pinned);
  const active = zoom > 1 || movable;
  return <>
    <div className="layer board-viewport" style={{touchAction: active ? 'none' : undefined, cursor:zoom>1 ? 'grab' : undefined}}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onPointerLeave={e => {
        if (gesture.current?.id === e.pointerId && !gesture.current.moved) gesture.current = null;
      }}
      onLostPointerCapture={e => { if (e.target === e.currentTarget) up(e); }}
      onDragStart={e => {if (active) e.preventDefault();}}
      onClickCapture={e => {
        if (suppressClick.current) {e.stopPropagation(); e.preventDefault(); suppressClick.current=false;}
      }}>
      <div className="layer" style={{transform:`translate(${pan.x}%, ${pan.y}%) scale(${zoom})`}}>
        {background}
        {preview && screen.gridSize && <div className="layer canvas-grid" style={{backgroundSize:`${screen.gridSize}% ${screen.gridSize}%`}}/>}
        {children(preview ? floating.map(el => el.id===preview.id ? {...el,...preview} : el) : floating)}
      </div>
    </div>
    {fixed.length>0 && <div className="layer board-fixed">{children(fixed)}</div>}
    {screen.zoomable && <div className="board-camera">
      <button type="button" disabled={zoom<=1} onClick={() => changeZoom(zoom - .5)} aria-label="盤面を縮小">−</button>
      <button type="button" onClick={() => changeZoom(1)} title="等倍に戻す" aria-label="盤面を等倍に戻す">{Math.round(zoom*100)}%</button>
      <button type="button" disabled={zoom>=4} onClick={() => changeZoom(zoom + .5)} aria-label="盤面を拡大">＋</button>
    </div>}
  </>;
}
