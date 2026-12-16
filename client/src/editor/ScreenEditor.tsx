// 画面エディター：ボタン・画像・テキスト・透明パネルなどを好きな位置に置く
import { type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode, useRef, useState } from 'react';
import type { ElementType, Scenario, Screen, ScreenElement, SystemKind } from '../../../shared/scenario';
import { createElement, ELEMENT_LABEL, newId, SYSTEM_HELP, SYSTEM_LABEL } from '../../../shared/scenario';
import { clamp, cx } from '../lib/util';
import { ElementVisual } from '../play/Elements';
import { previewStatus, StatusSettings } from './StatusSettings';
import { CardArrangement } from './CardArrangement';
import { ActionsEditor, ConditionEditor } from './ActionsEditor';
import { useEd } from './context';
import { AssetSelect, CharSelect, ColorInput, Field, ItemSelect, NumInput, Select, TextArea, TextInput, Toggle, VarSelect } from './fields';

const ADD_ORDER: ElementType[] = ['button', 'panel', 'text', 'image', 'item', 'character', 'status', 'input', 'system'];
// フェーズや場所を切り替えても同じ作品の中で貼り付けられる。
let clipboard: { scenario: string; elements: ScreenElement[] } | undefined;

function round(n: number, snap: boolean) {
  return snap ? Math.round(n * 2) / 2 : Math.round(n * 10) / 10;
}

/** 画面の編集。mutate は下書きの中の Screen を返す（無ければ作る） */
/** hud：共通ボタンの画面（背景なし・システムボタンを置ける） */
export function ScreenEditor({ screen: screenProp, mutate, note, hud, onBackground, allowCardLayout }: {
  allowCardLayout?: boolean;
  screen?: Screen;
  mutate: (d: Scenario) => Screen;
  note?: ReactNode;
  hud?: boolean;
  onBackground?: (value: string | undefined) => void;
}) {
  const ed = useEd();
  const { sc } = ed;
  const screen = screenProp ?? { elements: [] };
  const [selection, select] = useState<string[]>([]);
  const [arranging, setArranging] = useState(false);
  const selected = selection.at(-1);
  const setSelected = (id: string | null) => select(id ? [id] : []);
  const group = screen.elements.filter(el => selection.includes(el.id));
  const positions = useRef<ScreenElement[]>([]);
  const [previewAs, setPreviewAs] = useState('edit');
  const [showHidden, setShowHidden] = useState(true);
  const [snap, setSnap] = useState(true);
  const [grid, setGrid] = useState(true);
  const canvasRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; mode: 'move' | 'resize'; sx: number; sy: number; ox: number; oy: number; ow: number; oh: number; w: number; h: number } | null>(null);

  const updScreen = (fn: (els: ScreenElement[], scr: Screen) => void, opts?: { history?: boolean; coalesce?: string }) =>
    ed.update((d) => {
      const scr = mutate(d);
      fn(scr.elements, scr);
    }, opts);
  const updEl = (id: string, fn: (el: ScreenElement) => void, key?: string) =>
    updScreen(
      (els) => {
        const el = els.find((e) => e.id === id);
        if (el) fn(el);
      },
      key ? { coalesce: `${id}.${key}` } : undefined,
    );

  const sel = screen.elements.find((e) => e.id === selected);

  const insert = (elements: ScreenElement[]) => {
    const copies = structuredClone(elements).filter(el => hud || el.type !== 'system');
    if (!copies.length) return;
    const ids = new Map(copies.map(el => [el.id, newId('el')]));
    function remap(value: unknown) {
      if (!value || typeof value !== 'object') return;
      const c = value as { op?:string; element?:string };
      if (c.op === 'clicked' && c.element && ids.has(c.element)) c.element = ids.get(c.element);
      Object.values(value).forEach(remap);
    }
    for (const el of copies) {
      el.id = ids.get(el.id)!;
      el.x = clamp(el.x+2,-10,95);
      el.y = clamp(el.y+2,-10,95);
      remap(el);
    }
    updScreen(els => els.push(...copies));
    select(copies.map(el => el.id));
  };
  const align = (axis: 'x'|'y', proportion: number) => {
    const size = axis === 'x' ? 'w' : 'h';
    const start = Math.min(...group.map(e => e[axis]));
    const end = Math.max(...group.map(e => e[axis]+e[size]));
    updScreen(els => {
      for (const e of els) if (selection.includes(e.id)) e[axis] = round(start + (end-start-e[size])*proportion,false);
    });
  };

  const visibleIn = (el: ScreenElement) => {
    if (previewAs === 'edit') return true;
    if (!el.visibleTo?.length) return true;
    return el.visibleTo.includes(previewAs);
  };

  const add = (type: ElementType) => {
    const el = createElement(type, 40, 40);
    if (type === 'button') el.label = `ボタン${screen.elements.filter((e) => e.type === 'button').length + 1}`;
    updScreen((els) => els.push(el));
    setSelected(el.id);
  };

  const addMoveButton = () => {
    const locs = sc.locations ?? [];
    const target = locs[0];
    if (!target) return;
    const el = createElement('button', 40, 80);
    el.label = `${target.name}へ`;
    el.sub = '移動する';
    el.w = 22;
    el.h = 12;
    el.style = { bg: '#0b7285', fg: '#ffffff', size: 3.4, radius: 12, shadow: true };
    el.onClick = [{ do: 'move', location: target.id, who: 'actor' }];
    updScreen((els) => els.push(el));
    setSelected(el.id);
  };

  const remove = (id: string) => {
    updScreen((els) => {
      const ids = selection.includes(id) ? selection : [id];
      for (let i=els.length-1; i>=0; i--) if (ids.includes(els[i].id)) els.splice(i,1);
    });
    setSelected(null);
  };

  const duplicate = (id: string) => {
    if (group.length > 1) return insert(group);
    const src = screen.elements.find((e) => e.id === id);
    if (!src) return;
    const copy: ScreenElement = { ...structuredClone(src), id: newId('el'), x: clamp(src.x + 2, 0, 95), y: clamp(src.y + 2, 0, 95) };
    updScreen((els) => els.push(copy));
    setSelected(copy.id);
  };

  const reorder = (id: string, dir: 'front' | 'back') =>
    updScreen((els) => {
      const i = els.findIndex((e) => e.id === id);
      if (i < 0) return;
      const [el] = els.splice(i, 1);
      if (dir === 'front') els.push(el);
      else els.unshift(el);
    });

  const onPointerDown = (e: RPointerEvent, el: ScreenElement, mode: 'move' | 'resize') => {
    e.stopPropagation();
    e.preventDefault();
    canvasRef.current?.focus({ preventScroll:true });
    if (mode === 'move' && (e.shiftKey || e.ctrlKey || e.metaKey)) {
      select(selection.includes(el.id) ? selection.filter(id => id !== el.id) : [...selection, el.id]);
      return;
    }
    const multi = mode === 'move' && selection.includes(el.id) && group.length > 1;
    positions.current = multi ? group : [el];
    if (!multi) setSelected(el.id);
    const rect = canvasRef.current!.getBoundingClientRect();
    drag.current = { id: el.id, mode, sx: e.clientX, sy: e.clientY, ox: el.x, oy: el.y, ow: el.w, oh: el.h, w: rect.width, h: rect.height };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = ((e.clientX - d.sx) / d.w) * 100;
    const dy = ((e.clientY - d.sy) / d.h) * 100;
    if (!('started' in d)) {
      if (Math.abs(dx)+Math.abs(dy)<0.15) return;
      Object.assign(d,{started:true});
      ed.checkpoint();
    }
    updScreen(
      (els) => {
        const el = els.find((x) => x.id === d.id);
        if (!el) return;
        if (d.mode === 'move') {
          for (const before of positions.current) {
            const moved = els.find(e => e.id === before.id);
            if (!moved) continue;
            moved.x = round(clamp(before.x + dx, -10, 100 - Math.min(before.w,10)),snap);
            moved.y = round(clamp(before.y + dy, -10, 100 - Math.min(before.h,10)),snap);
          }
        } else {
          el.w = round(clamp(d.ow + dx, 1, 120), snap);
          el.h = round(clamp(d.oh + dy, 1, 120), snap);
        }
      },
      { history: false },
    );
  };
  const onPointerUp = () => {
    drag.current = null;
  };

  const onKeyDown = (e: RKeyboardEvent) => {
    if (arranging) return;
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.ctrlKey || e.metaKey) {
      switch (e.key.toLowerCase()) {
        case 'a': e.preventDefault(); select(screen.elements.map(el => el.id)); return;
        case 'c':
          if (group.length) { e.preventDefault(); clipboard = { scenario: sc.id, elements: structuredClone(group) }; }
          return;
        case 'v':
          if (clipboard?.scenario === sc.id) { e.preventDefault(); insert(clipboard.elements); }
          return;
      }
    }
    if (!sel) return;
    const step = e.shiftKey ? 2.5 : 0.5;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[e.key]) {
      e.preventDefault();
      const [mx, my] = moves[e.key];
      updScreen(els => {
        for (const el of els) if (selection.includes(el.id)) {
          el.x = round(clamp(el.x + mx,-10,99),false);
          el.y = round(clamp(el.y + my,-10,99),false);
        }
      }, { coalesce: 'nudge.' + selection.join('.') });
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      remove(sel.id);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      duplicate(sel.id);
    } else if (e.key === 'Escape') setSelected(null);
  };

  const imageOf = (el: ScreenElement) => {
    if (el.type === 'character') {
      const ch = sc.characters.find((c) => c.id === el.character);
      return ed.assetUrl(el.asset ?? (el.asToken ? ch?.tokenImage ?? ch?.face ?? ch?.portrait : ch?.portrait));
    }
    return ed.assetUrl(el.asset);
  };
  const itemOf = (el: ScreenElement) => {
    const it = sc.items.find((i) => i.id === el.item);
    return it ? { name: it.name, image: ed.assetUrl(it.image), visible: true } : undefined;
  };
  const costText = (el: ScreenElement) => (el.cost && el.cost.amount > 0 ? `${el.cost.amount}pt` : undefined);

  const bg = ed.assetUrl(screen.background);
  const playable = sc.characters.filter((c) => c.playable);

  return (
    <div className="screen-ed" onKeyDown={onKeyDown}>
      <div>
        <div className="screen-toolbar">
          <span className="small muted">追加：</span>
          {ADD_ORDER.filter((t) => t !== 'system' || hud).map((t) => (
            <button key={t} className="btn btn-sm" onClick={() => add(t)} title={`${ELEMENT_LABEL[t]}を追加`}>
              ＋ {ELEMENT_LABEL[t]}
            </button>
          ))}
          {(sc.locations ?? []).length > 0 && (
            <button className="btn btn-sm btn-primary" onClick={addMoveButton} title="押すと画面が別の場所に変わり、Discordのボイスも自動で移動するボタン">
              ＋ 場所へ移動するボタン
            </button>
          )}
        </div>
        <div className="screen-toolbar">
          {!hud && (
            <>
              <span className="small muted">背景：</span>
              <AssetSelect kind="image" value={screen.background} onChange={onBackground ?? ((v) => updScreen((_, scr) => (scr.background = v)))} noneLabel="（背景なし）" />
            </>
          )}
          <span className="spacer" />
          <span className="small muted">表示：</span>
          <select className="select select-sm" style={{ width: 'auto' }} value={previewAs} onChange={(e) => setPreviewAs(e.target.value)}>
            <option value="edit">全部（編集用）</option>
            <option value="gm">GM</option>
            {playable.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}の画面
              </option>
            ))}
            <option value="spectator">観戦者</option>
          </select>
          <Toggle checked={showHidden} onChange={setShowHidden} label={<span className="small">見えない物を薄く出す</span>} />
          <Toggle checked={snap} onChange={setSnap} label={<span className="small">0.5%単位</span>} />
          <Toggle checked={grid} onChange={setGrid} label={<span className="small">グリッド</span>} />
        </div>
        {!hud && <div className="screen-toolbar small">
          <span className="muted">プレイ中</span>
          <Toggle checked={screen.zoomable} onChange={v => updScreen((_, s) => { s.zoomable = v; })} label="盤面の拡大・縮小" />
          <Toggle checked={screen.moveCards} onChange={v => updScreen((_, s) => { s.moveCards = v; })} label="カードを動かす" />
          {screen.moveCards && <>
            <Toggle checked={!!screen.gridSize} onChange={v => updScreen((_, s) => { s.gridSize = v ? 5 : undefined; })} label="グリッドに合わせる" />
            {screen.gridSize != null && <label className="row">間隔
              <NumInput value={screen.gridSize} min={1} max={25} style={{ width: 70 }} onChange={v => updScreen((_, s) => { s.gridSize = clamp(v,1,25); })} />%
            </label>}
          </>}
        </div>}
        <div className="screen-toolbar">
          <button className="btn btn-sm" onClick={() => select(screen.elements.map(e => e.id))}>全選択</button>
          {allowCardLayout && <button className="btn btn-sm" onClick={() => setArranging(true)}>カードを自動で並べる</button>}
          <button className="btn btn-sm" disabled={!group.length} onClick={() => { clipboard = { scenario:sc.id, elements:structuredClone(group) }; select([...selection]); }}>コピー</button>
          <button className="btn btn-sm" disabled={clipboard?.scenario !== sc.id} onClick={() => clipboard && insert(clipboard.elements)}>貼り付け</button>
          {group.length > 1 && <>
            <span>{group.length}個を整列</span>
            {['左','中央','右','上','上下中央','下'].map((label,i) => <button className="btn btn-sm" key={label} onClick={() => align(i<3 ? 'x':'y',(i%3)/2)}>{label}</button>)}
          </>}
        </div>
        {arranging && <CardArrangement screen={screen} selection={selection} onClose={() => setArranging(false)}
          onApply={(apply, ids) => {
            updScreen(apply);
            select(ids);
            setArranging(false);
          }} />}
        <div className="canvas-outer">
          <div
            ref={canvasRef}
            className="canvas"
            tabIndex={0}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerDown={() => setSelected(null)}
          >
            {bg ? <img className="stage-bg" src={bg} alt="" draggable={false} style={{ position: 'absolute', inset: 0 }} /> : <div className="layer stage-bg-fallback" />}
            {grid && <div className="canvas-grid" style={screen.moveCards && screen.gridSize ? { backgroundSize: `${screen.gridSize}% ${screen.gridSize}%` } : undefined} />}
            {screen.elements.map((el, i) => {
              const vis = visibleIn(el);
              if (!vis && !showHidden) return null;
              return (
                <div
                  key={el.id}
                  className={cx('ed-el', selection.includes(el.id) && 'selected', !vis && 'invisible')}
                  style={{ left: `${el.x}%`, top: `${el.y}%`, width: `${el.w}%`, height: `${el.h}%` }}
                  onPointerDown={(e) => onPointerDown(e, el, 'move')}
                  title={el.name || el.label || ELEMENT_LABEL[el.type]}
                >
                  <span className="ed-el-num">
                    {i + 1}
                    {el.showIf ? '（条件）' : ''}
                  </span>
                  <ElementVisual
                    editor
                    type={el.type}
                    label={el.label}
                    sub={el.sub}
                    image={imageOf(el)}
                    style={el.style}
                    item={itemOf(el)}
                    status={previewStatus(ed,el)}
                    costText={costText(el)}
                    remaining={el.gives?.length ? el.gives.length : undefined}
                  />
                  {selected === el.id && <div className="resize-handle" onPointerDown={(e) => onPointerDown(e, el, 'resize')} />}
                </div>
              );
            })}
          </div>
        </div>
        <div className="small faint mt">
          Shift＋クリックで複数選択。ドラッグで移動・右下の■で大きさ・矢印キーで微調整。Deleteで削除、Ctrl+Dで複製、Ctrl+C / Vでコピー・貼り付け。
        </div>
      </div>

      <div className="props">
        {group.length > 1 ? <div>
          <div className="props-h">{group.length}個を選択中</div>
          <div className="row"><button className="btn btn-sm" onClick={() => insert(group)}>複製</button>
            <button className="btn btn-sm" onClick={() => remove(group[0].id)}>削除</button>
            <button className="btn btn-sm" onClick={() => setSelected(null)}>解除</button></div>
          {group.map(el => <div className="member-row" key={el.id}>{el.name || el.label || ELEMENT_LABEL[el.type]}</div>)}
        </div> : !sel ? (
          <>
            <div className="props-h">要素の一覧（{screen.elements.length}）</div>
            {screen.elements.length === 0 && <div className="small faint">左上の「＋」から、ボタンや画像を追加してください。</div>}
            <div className="el-list">
              {screen.elements.map((el, i) => (
                <button key={el.id} className="el-list-item" onClick={() => setSelected(el.id)}>
                  <span className="faint">{i + 1}</span> <span className="ellipsis grow">{el.name || el.label || ELEMENT_LABEL[el.type]}</span> <span className="faint small">{ELEMENT_LABEL[el.type]}</span>
                </button>
              ))}
            </div>
            {note && <div className="notice small mt">{note}</div>}
          </>
        ) : (
          <ElementProps
            key={sel.id}
            el={sel}
            board={hud ? undefined : screen}
            index={screen.elements.indexOf(sel)}
            upd={(fn, key) => updEl(sel.id, fn, key)}
            onDelete={() => remove(sel.id)}
            onDuplicate={() => duplicate(sel.id)}
            onFront={() => reorder(sel.id, 'front')}
            onBack={() => reorder(sel.id, 'back')}
            onClose={() => setSelected(null)}
          />
        )}
      </div>
    </div>
  );
}

function ElementProps(p: {
  el: ScreenElement;
  board?: Screen;
  index: number;
  upd: (fn: (el: ScreenElement) => void, key?: string) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onFront: () => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const { sc } = useEd();
  const { el, upd } = p;
  const st = el.style ?? {};
  const setStyle = (k: keyof NonNullable<ScreenElement['style']>, v: unknown) =>
    upd((x) => {
      x.style = { ...(x.style ?? {}), [k]: v };
      if (v === undefined || v === '') delete (x.style as Record<string, unknown>)[k];
    }, `style.${k}`);
  const clickable = el.type === 'button' || el.type === 'panel' || el.type === 'image' || el.type === 'character' || el.type === 'item' || el.type === 'text';
  const playable = sc.characters.filter((c) => c.playable);
  const vis = el.visibleTo ?? [];
  const toggleVis = (key: string, on: boolean) => upd((x) => (x.visibleTo = on ? [...new Set([...(x.visibleTo ?? []), key])] : (x.visibleTo ?? []).filter((k) => k !== key)));

  return (
    <>
      <div className="row mb">
        <b>
          {p.index + 1}. {ELEMENT_LABEL[el.type]}
        </b>
        <span className="spacer" />
        <button className="icon-btn" title="一覧に戻る" onClick={p.onClose}>
          ✕
        </button>
      </div>
      <div className="row mb">
        <button className="btn btn-sm" onClick={p.onDuplicate}>
          複製
        </button>
        <button className="btn btn-sm" onClick={p.onFront}>
          最前面へ
        </button>
        <button className="btn btn-sm" onClick={p.onBack}>
          最背面へ
        </button>
        <button className="btn btn-sm btn-danger" onClick={p.onDelete}>
          削除
        </button>
      </div>

      <Field label="名前（エディター用・ログに出ます）">
        <TextInput value={el.name} onChange={(v) => upd((x) => (x.name = v || undefined), 'name')} placeholder={el.label} />
      </Field>

      {el.type === 'status' && <StatusSettings el={el} upd={upd}/>}
      {el.type === 'system' && (
        <>
          <Field label="ボタンの役目">
            <Select
              value={el.sys ?? 'docs'}
              onChange={(v) =>
                upd((x) => {
                  const k = v as SystemKind;
                  // 文字が前の役目のままなら、新しい役目の名前にする
                  if (!x.label || x.label === SYSTEM_LABEL[x.sys ?? 'docs']) x.label = SYSTEM_LABEL[k];
                  if (k === 'tutorial' && x.w === 9 && x.label === SYSTEM_LABEL[k]) x.w = 13;
                  if (k === 'progress' && x.w < 30) { x.w = 46; x.x = Math.min(54, x.x); }
                  x.sys = k;
                })
              }
              options={(Object.keys(SYSTEM_LABEL) as SystemKind[]).map((k) => [k, SYSTEM_LABEL[k]])}
            />
          </Field>
          <div className="field-help mb">{SYSTEM_HELP[el.sys ?? 'docs']}</div>
          {el.sys === 'progress' && sc.phases.map(phase => {
            const entry = el.milestones?.find(m => m.phase===phase.id);
            return <div className="mb" key={phase.id}>
              <Toggle label={phase.name} checked={!!entry} onChange={v => upd(x => {
                const list = (x.milestones ?? []).filter(m => m.phase!==phase.id);
                if (v) list.push({phase:phase.id,label:phase.name});
                x.milestones = list;
              })}/>
              {entry && <TextInput value={entry.label} placeholder="公開する名前" onChange={v => upd(x => {
                x.milestones!.find(m => m.phase===phase.id)!.label=v;
              },'milestones.'+phase.id)}/>}
            </div>;
          })}
          {el.sys === 'progress' && el.milestones?.some(m => !sc.phases.some(ph => ph.id === m.phase)) &&
            <button className="btn btn-sm" onClick={() => upd(x => {
              x.milestones = x.milestones?.filter(m => sc.phases.some(ph => ph.id === m.phase));
            })}>削除済みの場面を外す</button>}
          {el.sys !== 'timer' && el.sys !== 'progress' && (
            <Field label="ボタンの文字">
              <TextInput value={el.label} onChange={(v) => upd((x) => (x.label = v), 'label')} placeholder={SYSTEM_LABEL[el.sys ?? 'docs']} />
            </Field>
          )}
          {el.sys !== 'progress' && <Field label="ボタンの画像（任意）">
            <AssetSelect kind="image" value={el.asset} onChange={(v) => upd((x) => (x.asset = v))} />
          </Field>}
        </>
      )}
      {(el.type === 'button' || el.type === 'text' || el.type === 'panel' || el.type === 'input') && (
        <Field label={el.type === 'text' ? '文章' : el.type === 'input' ? '入力欄の案内（例：扉の番号）' : el.type === 'panel' ? 'マウスを乗せた時の表示' : 'ボタンの文字'}>
          {el.type === 'text' ? (
            <TextArea rows={3} value={el.label} onChange={(v) => upd((x) => (x.label = v), 'label')} />
          ) : (
            <TextInput value={el.label} onChange={(v) => upd((x) => (x.label = v), 'label')} />
          )}
        </Field>
      )}
      {el.type === 'button' && (
        <Field label="小さい文字（例：を調べる）">
          <TextInput value={el.sub} onChange={(v) => upd((x) => (x.sub = v || undefined), 'sub')} />
        </Field>
      )}
      {(el.type === 'image' || el.type === 'button') && (
        <Field label={el.type === 'button' ? 'ボタンの画像（任意）' : '画像'}>
          <AssetSelect kind="image" value={el.asset} onChange={(v) => upd((x) => (x.asset = v))} />
        </Field>
      )}
      {el.type === 'character' && (
        <>
          <Field label="キャラクター">
            <CharSelect value={el.character} onChange={(v) => upd((x) => (x.character = v || undefined))} placeholder="（選ぶ）" />
          </Field>
          <Toggle label="キャラクターのトークンを使う" checked={el.asToken} onChange={(v) => upd((x) => (x.asToken = v))} />
          <Field label="画像を上書き（任意）">
            <AssetSelect kind="image" value={el.asset} onChange={(v) => upd((x) => (x.asset = v))} noneLabel="（キャラの立ち絵）" />
          </Field>
        </>
      )}
      {el.type === 'item' && (
        <Field label="表示する情報・アイテム" help="持っていない人には裏向き（？）で表示されます">
          <ItemSelect value={el.item} onChange={(v) => upd((x) => (x.item = v || undefined))} />
          <Toggle checked={el.inspect} onChange={(v) => upd((x) => (x.inspect = v))} label="押すとこのカードを調べる（山札より優先）" />
        </Field>
      )}

      <div className="props-h">位置と大きさ（画面に対する%）</div>
      {(p.board?.zoomable || p.board?.moveCards) && <>
        <Toggle checked={el.pinned} onChange={v => upd(x => { x.pinned = v; })} label="プレイ中は画面に固定" />
        {p.board.moveCards && !el.pinned && clickable &&
          <Toggle checked={el.movable ?? el.type === 'item'} onChange={v => upd(x => { x.movable = v; })} label="ドラッグで動かせる" />}
      </>}
      <div className="grid2">
        {(['x', 'y', 'w', 'h'] as const).map((k) => (
          <Field key={k} label={{ x: '左から', y: '上から', w: '幅', h: '高さ' }[k]}>
            <NumInput value={el[k]} step={0.5} onChange={(v) => upd((x) => (x[k] = v), `pos.${k}`)} />
          </Field>
        ))}
      </div>

      {el.type !== 'panel' && el.type !== 'image' && el.type !== 'character' && (
        <>
          <div className="props-h">見た目</div>
          {el.type !== 'item' && (
            <div className="grid2">
              <Field label="背景色">
                <ColorInput value={st.bg} onChange={(v) => setStyle('bg', v)} allowEmpty />
              </Field>
              <Field label="文字色">
                <ColorInput value={st.fg} onChange={(v) => setStyle('fg', v)} allowEmpty />
              </Field>
            </div>
          )}
          <div className="grid2">
            <Field label="文字の大きさ">
              <NumInput value={st.size ?? 3.2} step={0.2} min={1} max={20} onChange={(v) => setStyle('size', v)} />
            </Field>
            <Field label="角の丸み">
              <NumInput value={st.radius ?? 10} step={2} min={0} max={999} onChange={(v) => setStyle('radius', v)} />
            </Field>
          </div>
          <div className="grid2">
            <Field label="揃え">
              <Select value={st.align ?? (el.type === 'text' ? 'left' : 'center')} onChange={(v) => setStyle('align', v)} options={[['left', '左'], ['center', '中央'], ['right', '右']]} />
            </Field>
            <Field label="不透明度">
              <NumInput value={st.opacity ?? 1} step={0.05} min={0} max={1} onChange={(v) => setStyle('opacity', v)} />
            </Field>
          </div>
          <Field label="枠線（CSS。例：2px solid #ffffff）">
            <TextInput value={st.border} onChange={(v) => setStyle('border', v || undefined)} />
          </Field>
          <Toggle checked={st.shadow} onChange={(v) => setStyle('shadow', v || undefined)} label="影をつける" />
        </>
      )}
      {(el.type === 'image' || el.type === 'character') && (
        <Field label="不透明度">
          <NumInput value={st.opacity ?? 1} step={0.05} min={0} max={1} onChange={(v) => setStyle('opacity', v)} />
        </Field>
      )}

      <div className="props-h">誰に見せるか</div>
      <div className="small faint mb">何もチェックしなければ全員に見えます。チェックすると、その人だけに見えます（GMには常に見えます）。</div>
      <div className="row">
        {playable.map((c) => (
          <label key={c.id} className="check small">
            <input type="checkbox" checked={vis.includes(c.id)} onChange={(e) => toggleVis(c.id, e.target.checked)} />
            {c.name}
          </label>
        ))}
        <label className="check small">
          <input type="checkbox" checked={vis.includes('spectator')} onChange={(e) => toggleVis('spectator', e.target.checked)} />
          観戦者
        </label>
      </div>
      <div className="mini-label mt mb">表示する条件</div>
      <ConditionEditor allowNone value={el.showIf} onChange={(c) => upd((x) => (x.showIf = c))} />

      {el.type === 'input' && (
        <>
          <div className="props-h">正解</div>
          <Field label="正解（1行に1つ。全角半角・ひらがなカタカナ・大文字小文字の違いは無視されます）">
            <TextArea
              rows={3}
              value={(el.answers ?? []).join('\n')}
              onChange={(v) => upd((x) => (x.answers = v.split('\n')), 'answers')}
            />
          </Field>
          <Field label="正解できる回数">
            <Select value={el.once ?? 'global'} onChange={(v) => upd((x) => (x.once = v))} options={[['global', '誰か1人が正解したら終わり'], ['perChar', '一人一回ずつ'], ['none', '何度でも']]} />
          </Field>
          <div className="mini-label mb">正解した時の処理</div>
          <ActionsEditor value={el.onClick} onChange={(v) => upd((x) => (x.onClick = v))} emptyText="例：フェーズへ移動・アイテムを渡す・ポップアップ" />
          <div className="mini-label mt mb">不正解の時の処理</div>
          <ActionsEditor value={el.onWrong} onChange={(v) => upd((x) => (x.onWrong = v))} />
          <div className="props-h">答え別の分岐</div>
          <p className="small muted">上から最初に一致した分岐だけを実行します。ここにない正解は通常の正解処理を使います。</p>
          {el.answerGroups?.map((g,i) => <div className="card mb" key={i}>
            <Field label={`分岐 ${i+1} の正解（1行に1つ）`}>
              <TextArea rows={2} value={g.answers.join('\n')} onChange={v => upd(x => { x.answerGroups![i].answers = v.split('\n'); }, 'group'+i)}/>
            </Field>
            <ActionsEditor value={g.actions} onChange={v => upd(x => { x.answerGroups![i].actions = v; })}/>
            <button className="btn btn-sm" onClick={() => upd(x => x.answerGroups!.splice(i,1))}>分岐を削除</button>
          </div>)}
          <button className="btn btn-sm" onClick={() => upd(x => (x.answerGroups ??= []).push({answers:[],actions:[]}))}>＋ 答え別の分岐</button>
        </>
      )}

      {clickable && el.type !== 'input' && (
        <>
          <div className="props-h">押した時</div>
          <Field label="押せる回数">
            <Select
              value={el.once ?? 'none'}
              onChange={(v) => upd((x) => (x.once = v))}
              options={[['none', '何度でも'], ['perChar', '一人一回'], ['global', '全体で一回（誰かが押したら終わり）']]}
            />
          </Field>
          <div className="mini-label mb">調査カード</div>
          {el.type === 'item' && el.inspect ? <p className="small muted">このカードを直接調べる設定が優先されます。</p> : <>
            <Toggle checked={!!el.deck} label="山札として引く" onChange={v => upd(x => { x.deck = v ? {mode:'random'} : undefined; })}/>
            {!el.deck ? <p className="small muted">上から順に調べられるものを1枚渡します。</p> : <>
              <Field label="引き方">
                <Select value={el.deck.mode} onChange={v => upd(x => { x.deck!.mode = v; })}
                  options={[['random','ランダム'],['choose','名前を見て選ぶ'],['order','上から順番']]}/>
              </Field>
              {el.deck.mode==='choose' && <p className="small muted">引く前に候補の名前が見えます。本文や画像は表示しません。</p>}
              <Field label="引いたときの公開範囲">
                <Select value={el.deck.reveal ?? ''} onChange={v => upd(x => { x.deck!.reveal = v || undefined; })}
                  options={[['','カードの設定どおり'],['private','受け取る人だけ'],['public','全員に公開']]}/>
              </Field>
              <Field label="1人の上限（0で制限なし）" help="上の「押せる回数」の制限も適用されます。">
                <NumInput min={0} max={999} value={el.deck.limit ?? 0} onChange={v => upd(x => { x.deck!.limit = Math.max(0,Math.min(999,Math.round(v))) || undefined; })}/>
              </Field>
              <Toggle checked={el.deck.remove !== false} label="引いたカードを全員の山札から除く" onChange={v => upd(x => { x.deck!.remove=v; })}/>
              <Toggle checked={!!el.deck.dealer} label="GMが受取人を選んで配る" onChange={v => upd(x => { x.deck!.dealer=v; })}/>
              {el.deck.dealer && <p className="small muted">条件やポイントは受取人に適用します。GMレスでは各自が引きます。</p>}
            </>}
          </>}
          <div className="act-list mb">
            {(el.gives ?? []).map((g, i) => (
              <div key={i} className="row row-nowrap">
                <span className="small faint">{i + 1}</span>
                <ItemSelect className="grow" value={g} onChange={(v) => upd((x) => (x.gives = (x.gives ?? []).map((y, j) => (j === i ? v : y))))} />
                <button className="icon-btn" onClick={() => upd((x) => (x.gives = (x.gives ?? []).filter((_, j) => j !== i)))}>
                  ✕
                </button>
              </div>
            ))}
            <button className="btn btn-sm" onClick={() => upd((x) => (x.gives = [...(x.gives ?? []), '']))}>
              ＋ カードを追加
            </button>
          </div>
          <div className="mini-label mb">使うポイント（調査ポイントなど）</div>
          <div className="grid2 mb">
            <VarSelect numberOnly value={el.cost?.var} onChange={(v) => upd((x) => (x.cost = v ? { var: v, amount: x.cost?.amount ?? 1 } : null))} />
            <NumInput value={el.cost?.amount ?? 0} min={0} onChange={(v) => upd((x) => (x.cost = x.cost ? { ...x.cost, amount: v } : null), 'cost')} />
          </div>
          <Toggle checked={el.hideWhenDone} onChange={(v) => upd((x) => (x.hideWhenDone = v || undefined))} label={<span className="small">使い切ったら消す</span>} />
          <div className="mini-label mt mb">押せる条件（満たさない時は灰色）</div>
          <ConditionEditor allowNone value={el.enableIf} onChange={(c) => upd((x) => (x.enableIf = c))} />
          <div className="mini-label mt mb">押した時の処理</div>
          <ActionsEditor value={el.onClick} onChange={(v) => upd((x) => (x.onClick = v))} emptyText="例：ポップアップを表示・アイテムを渡す・フラグを立てる・フェーズへ移動" />
        </>
      )}
    </>
  );
}
