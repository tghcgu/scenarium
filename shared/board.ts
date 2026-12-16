import type { Phase, Scenario, ScreenElement } from './scenario';

/** セットで共有するのは配置と操作設定。背景はこのフェーズで選んだものを使う。 */
export function phaseScreen(sc: Scenario, phase: Phase) {
  const board = phase.kind === 'board' && phase.boardSetId
    ? sc.boardSets?.find(s => s.id === phase.boardSetId) : undefined;
  return {
    board,
    key: board ? 'board:' + board.id : phase.id,
    screen: board ? { ...board.screen, background: phase.screen?.background } : phase.screen,
  };
}

export function movableElement(el: Pick<ScreenElement, 'type' | 'movable' | 'pinned'>) {
  return !el.pinned && el.type !== 'system' && el.type !== 'input' && el.type !== 'status' && (el.movable ?? el.type === 'item');
}

// エディターと同じ左上基準。画面の範囲を超えず、グリッドは最寄りの交点にそろえる。
export function boardPoint(el: Pick<ScreenElement, 'w' | 'h'>, x: number, y: number, grid?: number) {
  function coord(value: number, size: number) {
    const max = Math.max(0, 100 - size);
    const amount = grid ? Math.min(Math.floor(max/grid), Math.round(value/grid))*grid : value;
    return Math.max(0, Math.min(max, Math.round(amount*100)/100));
  }
  return { x: coord(x, el.w), y: coord(y, el.h) };
}
