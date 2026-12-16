import { createElement, type Item, type ScreenElement } from '../../../shared/scenario';

type Rect = Pick<ScreenElement,'x'|'y'|'w'|'h'>;
export interface LayoutOptions extends Rect {
  shape: 'wide' | 'square' | 'tall';
  columns: number;
  gap: number;
  titles: boolean;
}
export const defaultLayout: LayoutOptions = {x:5, y:13, w:90, h:72, shape:'tall', columns:0, gap:2, titles:false};
export interface LayoutCard {
  id:string;
  item?:string;
  name:string;
  selected:boolean;
  group:string;
  order:number;
  add:boolean;
}
export type Slot = Rect & { group:string; card?:LayoutCard };

export function layoutCards(elements:ScreenElement[], items:Item[], selection:string[]):LayoutCard[] {
  const existing = elements.filter(e => e.type==='item');
  const byId = new Map(items.map(it => [it.id,it]));
  const used = new Set(existing.map(el => el.item));
  const subset = existing.some(el => selection.includes(el.id));
  const cards:LayoutCard[] = existing.map((el,i) => {
    const it = el.item && byId.get(el.item);
    return {
      id:el.id, item:el.item, name:(it && it.name) || el.name || 'カード ' + (i+1),
      selected:subset ? selection.includes(el.id) : !el.pinned,
      group:el.arrangement?.group ?? (it && it.tab) ?? '', order:el.arrangement?.order ?? i+1, add:false,
    };
  });
  for (const it of items) if (!used.has(it.id)) {
    cards.push({id:createElement('item').id, item:it.id, name:it.name, selected:false,
      group:it.tab ?? '', order:cards.length+1, add:true});
  }
  return cards;
}

// 盤面は横16・縦9。横幅と高さをそれぞれの軸の百分率に換算する。
export function arrangeCards(cards:LayoutCard[], options:LayoutOptions):Slot[] {
  const {x,y,w,h,columns,gap,shape,titles} = options;
  if (![x,y,w,h,columns,gap].every(Number.isFinite) || Math.min(x,y,gap,columns)<0 ||
      !Number.isInteger(columns) || w<=0 || h<=0 || x+w>100 || y+h>100) return [];
  const groups = new Map<string,LayoutCard[]>();
  const chosen = cards.filter(c => c.selected).sort((a,b) => a.order-b.order);
  if (!chosen.length) return [];
  for (const card of chosen) {
    const key = card.group.trim();
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key)!.push(card);
  }
  const ratio = ({wide:1.5,square:1,tall:2/3})[shape] * 9/16;
  const gx = gap*9/16;
  const headingCount = titles ? [...groups.keys()].filter(Boolean).length : 0;
  const headingHeight = 4.5;
  const counts = [...groups.values()].map(list => list.length);
  const maxColumns = Math.max(...counts);
  let best = {cols:0,height:0,rows:0};
  for (let cols=columns ? Math.min(columns,maxColumns) : 1; cols<=maxColumns; cols++) {
    const rows = counts.reduce((sum,count) => sum+Math.ceil(count/cols),0);
    const height = Math.min(
      (w-(cols-1)*gx)/(cols*ratio),
      (h-headingCount*(headingHeight+gap)-(rows-1)*gap)/rows,
    );
    if (height>best.height) best={cols,height,rows};
    if (columns || (w-(cols-1)*gx)/(cols*ratio) <= best.height) break;
  }
  const {cols,rows,height} = best;
  const width = height*ratio;
  if (width<0.5 || height<0.5) return [];
  const left = x+(w-(cols-1)*gx-cols*width)/2;
  let top = y+(h-rows*height-(rows-1)*gap-headingCount*(headingHeight+gap))/2;
  const slots:Slot[] = [];
  for (const [group,list] of groups) {
    if (titles && group) {
      slots.push({x:left,y:top,w:cols*width+(cols-1)*gx,h:headingHeight,group});
      top += headingHeight+gap;
    }
    list.forEach((card,i) => {
      slots.push({x:left+(i%cols)*(width+gx),y:top+Math.floor(i/cols)*(height+gap),w:width,h:height,group,card});
    });
    top += Math.ceil(list.length/cols)*(height+gap);
  }
  return slots;
}

// 座標と編集用の並びだけを更新。公開先・条件・消費ポイントと重なり順は維持する。
export function applyLayout(elements: ScreenElement[], slots:Slot[], inspect:boolean) {
  const existing = new Map(elements.map(e => [e.id,e]));
  for (const {group,card,x,y,w,h} of slots) {
    let el = card ? existing.get(card.id) :
      elements.find(e => e.type==='text' && e.arrangement?.group===group && e.label===group);
    if (!el) {
      if (card && !card.add) continue;
      el = card ? {...createElement('item'),id:card.id,item:card.item,inspect}
        : {...createElement('text'),label:group,style:{size:3,align:'left'}};
      elements.push(el);
    }
    Object.assign(el,{x,y,w,h,arrangement:{group,order:card?.order ?? 0}});
  }
}
