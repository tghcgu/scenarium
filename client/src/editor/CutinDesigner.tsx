import { useEffect, useRef, useState } from 'react';
import { makeCutin, motionKeys } from '../../../shared/cutin';
import { newId, type CutinPart, type CutinTemplate } from '../../../shared/scenario';
import { clamp } from '../lib/util';
import { CutinVisual } from '../play/CutinVisual';
import { useEd } from './context';
import { AssetSelect, ColorInput, Field, NumInput, Select, TextArea } from './fields';

type Update = (fn: (d:CutinTemplate) => void, key?:string) => void;
type Kind = CutinPart['kind'];
type Motion = NonNullable<CutinPart['motion']>;
const labels:Record<Kind,string> = { text:'文字', image:'画像', shape:'図形' };
const motions:[Motion,string][] = [
  ['none','動かさない'],['fade','フェード'],['slide','左から右へ'],['rise','下から浮かぶ'],
  ['pop','拡大して止まる'],['flash','一瞬だけ光る'],['custom','キーで指定'],
];

function layer(kind:Kind, values:Partial<CutinPart>={}): CutinPart {
  return {
    id:newId('part'), kind, x:50, y:50, w:kind==='image' ? 35:85, h:kind==='image' ? 75:24,
    motion:kind==='shape' ? 'slide':'rise',
    ...(kind==='text' ? {text:'{セリフ}',color:'#ffffff',size:6} : kind==='shape' ? {color:'#18181b'} : {}),
    ...values,
  };
}

export function presetLayers(preset:'line'|'title'|'result'): CutinPart[] {
  if (preset==='line') return [
    layer('shape',{y:57,w:120,h:35,rotate:-4,opacity:93}),
    layer('shape',{y:40,w:120,h:1,rotate:-4,color:'#d9b15e'}),
    layer('image',{x:23,y:53,w:39,h:90}),
    layer('text',{x:64,y:45,w:54,h:10,text:'{キャラ名}',size:4,color:'#e9c679'}),
    layer('text',{x:64,y:58,w:58,h:23,text:'{セリフ}',size:5.5,motion:'pop'}),
  ];
  if (preset==='title') return [
    layer('image',{w:100,h:100,motion:'fade'}),
    layer('shape',{w:100,h:100,motion:'fade',opacity:75}),
    ...[35,65].map(y => layer('shape',{y,w:68,h:1,color:'#d9b15e'})),
    layer('text',{text:'{フェーズ名}',size:8}),
  ];
  return [
    layer('shape',{x:50,y:50,h:38,w:88,shape:'slash',color:'#722c2e'}),
    layer('text',{text:'投票結果',y:41,size:4,color:'#f4dcaf'}),
    layer('text',{text:'{結果}',y:55,size:8,motion:'pop'}),
  ];
}

function NumberField({ label, value, min, max, onChange }: {
  label:string; value:number; min:number; max:number; onChange:(n:number)=>void;
}) {
  return <Field label={label}><NumInput value={value} min={min} max={max} onChange={v => onChange(clamp(v,min,max))}/></Field>;
}

export function CutinPreview({ c }: { c:CutinTemplate }) {
  const ed = useEd();
  const [position,seek] = useState(50);
  const [playing,setPlaying] = useState(false);
  const [run,restart] = useState(0);
  const sound = useRef<HTMLAudioElement | null>(null);
  const [sample,setSample] = useState('');
  const seconds = c.seconds ?? 2;
  const name = ed.sc.characters[0]?.name ?? '管理人';
  const event = makeCutin(c, {
    text:sample || undefined, sample:name,
    phase:ed.sc.phases[0]?.name || '第一章',
    speaker:{ name, text:'あの手紙を、どこで？' },
  },ed.assetUrl);
  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(() => setPlaying(false), seconds*1000);
    return () => { clearTimeout(t); sound.current?.pause(); };
  },[playing,seconds,run]);
  const toggle = () => {
    if (playing) { setPlaying(false); return; }
    const se = ed.assetUrl(c.se);
    if (se) {
      const audio = new Audio(se);
      audio.volume = (ed.sc.assets.find(a => a.id===c.se)?.volume ?? 100)/100;
      void audio.play().catch(() => {});
      sound.current = audio;
    }
    restart(n => n+1);
    setPlaying(true);
  };
  return <div className="mb">
    <div className="ci-preview"><CutinVisual key={run} value={event} position={playing ? undefined:position}/></div>
    <div className="row mt-sm ci-preview-controls">
      <button className="btn btn-sm" onClick={toggle}>{playing ? '止める':'見本を再生'}</button>
      {c.style==='layers' && <>
        <input type="range" aria-label="見本の位置" min={0} max={100} value={position} onChange={e => { setPlaying(false); seek(+e.target.value); }}/>
        <span className="small muted">{(seconds*position/100).toFixed(2)}秒</span>
      </>}
      <input className="input input-sm" style={{width:165}} placeholder="見本に入れる文字" value={sample} onChange={e => setSample(e.target.value)}/>
    </div>
  </div>;
}

export function CutinDesigner({ c, update }: { c:CutinTemplate; update:Update }) {
  const [id,select] = useState(c.layers?.at(-1)?.id);
  const layers = c.layers ?? [];
  const part = layers.find(p => p.id===id) ?? layers.at(-1);
  const idx = part ? layers.indexOf(part) : -1;
  const edit = (change: Partial<CutinPart>, key?:string) => update(d => {
    const p = d.layers?.find(x => x.id===part?.id);
    if (p) Object.assign(p,change);
  }, key && part?.id+'.'+key);
  const add = (p:CutinPart) => {
    update(d => { (d.layers ??= []).push(p); });
    select(p.id);
  };
  const move = (delta:number) => update(d => {
    const list = d.layers!;
    const [p] = list.splice(idx,1);
    list.splice(idx+delta,0,p);
  });
  const replace = (preset:Parameters<typeof presetLayers>[0]) => {
    if (layers.length && !confirm('今の部品を見本で置き換えますか？')) return;
    const next = presetLayers(preset);
    update(d => { d.layers=next; });
    select(next.at(-1)?.id);
  };
  return <>
    <div className="row mb">
      <span className="small muted">見本から作る</span>
      <button className="btn btn-sm" onClick={() => replace('line')}>キャラとセリフ</button>
      <button className="btn btn-sm" onClick={() => replace('title')}>章タイトル</button>
      <button className="btn btn-sm" onClick={() => replace('result')}>投票結果</button>
    </div>
    <div className="row mb">
      <b>部品　{layers.length} / 16</b>
      {(['text','image','shape'] as const).map(k => <button className="btn btn-sm" key={k} disabled={layers.length>=16} onClick={() => add(layer(k))}>＋ {labels[k]}</button>)}
    </div>
    <div className="ci-layer-list">
      {layers.map((p,i) => <button key={p.id} className={`btn btn-sm ${part===p ? 'btn-on':''}`} onClick={() => select(p.id)}>{i+1}　{p.text || labels[p.kind]}</button>)}
    </div>
    {part && <>
      <div className="row mt mb">
        <span className="small muted">番号の大きい順に手前</span>
        <button className="btn btn-sm" disabled={idx===0} onClick={() => move(-1)}>奥へ</button>
        <button className="btn btn-sm" disabled={idx===layers.length-1} onClick={() => move(1)}>手前へ</button>
        <button className="btn btn-sm" disabled={layers.length>=16} onClick={() => add({...structuredClone(part),id:newId('part')})}>複製</button>
        <button className="btn btn-sm" onClick={() => update(d => d.layers!.splice(idx,1))}>部品を削除</button>
      </div>
      {part.kind==='text' && <Field label="出す文字" help="{セリフ}、{キャラ名}、{文字}、{結果}、{フェーズ名} が使えます">
        <TextArea value={part.text} rows={2} onChange={text => edit({text:text.slice(0,1000)},'text')}/>
      </Field>}
      {part.kind==='image' && <Field label="画像" help="空欄にすると、処理で指定した画像か型の標準画像を使います">
        <AssetSelect kind="image" value={part.image} onChange={image => edit({image})}/>
      </Field>}
      <div className="grid2">
        {part.kind==='shape' && <Field label="形"><Select value={part.shape ?? 'rect'} options={[['rect','長方形'],['ellipse','楕円'],['diamond','ひし形'],['slash','ななめ帯']]} onChange={shape => edit({shape})}/></Field>}
        {part.kind==='text' && <NumberField label="文字サイズ（高さ％）" value={part.size ?? 6} min={1} max={50} onChange={size => edit({size},'size')}/>}
        {part.kind!=='image' && <Field label="色"><ColorInput value={part.color} onChange={color => edit({color},'color')}/></Field>}
      </div>
      <div className="ci-fields">
        {([['x','中心X％',-200,200],['y','中心Y％',-200,200],['w','幅％',1,300],['h','高さ％',1,300],['rotate','角度°',-1080,1080],['opacity','濃さ％',0,100]] as const).map(([key,label,min,max]) =>
          <NumberField key={key} label={label} value={part[key] ?? (key==='opacity'?100:0)} min={min} max={max} onChange={v => edit({[key]:v},key)}/>)}
      </div>
      <Field label="動き">
        <Select value={part.motion ?? 'none'} options={motions} onChange={motion => {
          const keys = motionKeys(part);
          edit({motion, keys: motion==='custom' && !part.keys?.length ? structuredClone(keys.length ? keys : [{at:0},{at:100}]) : part.keys});
        }}/>
      </Field>
      {part.motion==='custom' && <>
        <p className="small muted">時刻は演出全体に対する割合です。位置と角度は設定した値に加算し、倍率と濃さは掛け合わせます。時刻の早い順に再生します。</p>
        {(part.keys ?? []).map((key,i) => <div className="ci-key ci-fields" key={i}>
          {([['at','時刻％',0,100],['x','移動X％',-200,200],['y','移動Y％',-200,200],['rotate','回転°',-1080,1080],['scale','倍率％',0,500],['opacity','濃さ％',0,100]] as const).map(([k,label,min,max]) =>
            <NumberField key={k} label={label} min={min} max={max} value={key[k] ?? (k==='scale'||k==='opacity' ? 100:0)} onChange={v => edit({keys:part.keys!.map((a,j) => i===j ? {...a,[k]:v} : a)},'key.'+i+'.'+k)}/>)}
          <button className="btn btn-sm" onClick={() => edit({keys:part.keys!.filter((_,j) => i!==j)})}>キーを削除</button>
        </div>)}
        <button className="btn btn-sm mb" disabled={(part.keys?.length ?? 0)>=12} onClick={() => edit({keys:[...(part.keys ?? []),{at:50}]})}>＋ キーを追加</button>
      </>}
    </>}
  </>;
}
