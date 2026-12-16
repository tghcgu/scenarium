import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import type { CutinPart } from '../../../shared/scenario';
import { motionKeys } from '../../../shared/cutin';
import type { CutinFx } from '../lib/room';
import { RichText } from '../ui/RichText';
import './cutins.css';

function Part({ part, seconds, position }: { part:CutinPart; seconds:number; position?:number }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const keys = motionKeys(part);
    if (!ref.current || !keys.length || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const anim = ref.current.animate(keys.map(k => ({
      offset:k.at / 100, opacity:(k.opacity ?? 100) / 100,
      transform:`translate(${k.x ?? 0}cqw,${k.y ?? 0}cqh) rotate(${k.rotate ?? 0}deg) scale(${(k.scale ?? 100)/100})`,
      easing:part.motion === 'custom' ? 'linear' : 'ease-out',
    })), { duration:seconds * 1000, fill:'both' });
    if (position !== undefined) {
      anim.pause();
      anim.currentTime = position * seconds * 10;
    }
    return () => anim.cancel();
  }, [part,seconds,position]);

  const style: CSSProperties = {
    left:part.x+'%', top:part.y+'%', width:part.w+'%', height:part.h+'%',
    opacity:(part.opacity ?? 100)/100, transform:`translate(-50%, -50%) rotate(${part.rotate ?? 0}deg)`,
  };
  return <div className="ci-slot" style={style} data-motion={part.motion}>
    <div className="ci-part" ref={ref}>
      {part.kind === 'shape' && <div className={'ci-shape ci-'+(part.shape ?? 'rect')} style={{ backgroundColor:part.color ?? '#322b23' }}/>}
      {part.kind === 'image' && part.image && <img src={part.image} alt="" draggable={false}/>}
      {part.kind === 'text' && <div className="cutin-text" style={{ color:part.color ?? '#fff', fontSize:(part.size ?? 6)+'cqh' }}>
        <RichText inline text={part.text ?? ''}/>
      </div>}
    </div>
  </div>;
}

export function CutinVisual({ value:c, position, onDone }: {
  value: Omit<CutinFx,'id'>; position?:number; onDone?:() => void;
}) {
  const seconds = Math.max(0.3, c.seconds ?? 2);
  const style = { '--ci-bg': c.color ?? 'rgba(14, 14, 15, 0.92)', '--ci-fg': c.fg ?? '#ffffff', '--ci-dur': seconds+'s' } as CSSProperties;
  return <div className={`cutin cutin-${c.style}${position != null ? ' ci-paused' : ''}`} style={style} onClick={onDone}>
    {c.style === 'layers' ? c.layers?.map(p => <Part key={p.id} part={p} seconds={seconds} position={position}/>)
      : <div className="cutin-box">
        {c.image && <img className="cutin-img" src={c.image} alt="" draggable={false}/>}
        {c.text && <div className="cutin-text"><RichText inline text={c.text}/></div>}
      </div>}
  </div>;
}
