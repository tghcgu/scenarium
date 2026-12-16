import { useState } from 'react';
import type { HandoutV, PhaseV, PlayView } from '../../../shared/protocol';
import type { Act } from '../lib/room';
import { RichText } from '../ui/RichText';
import { Missions } from './Missions';
import './documents.css';

type Documents = NonNullable<PhaseV['documents']>;
type Page = Documents['pages'][number] & { own?: HandoutV };

export function DocumentReader({ view, docs, act }: { view: PlayView; docs: Documents; act: Act }) {
  const [index,setIndex] = useState(0);
  const pages: Page[] = docs.showOwn ? view.handouts.map(own => ({
    charId: own.charId, name:'HO', text:own.handout || '（HOはありません）', own,
  })) : [];
  pages.push(...docs.pages);
  const pos = Math.min(index, Math.max(0,pages.length-1));
  const page = pages[pos];
  const pc = view.characters.find(c => c.id === page?.charId);
  const face = docs.showFaces && (pc?.face || pc?.portrait);
  const end = pos + 1 >= pages.length;
  const ready = docs.showReady && end && view.ready.enabled && view.me.role === 'player';
  return <div className="stage-window stage-window-wide document-reader">
    {docs.paper && <img src={docs.paper} className="document-paper" alt=""/>}
    <div className="sw-head">
      {face && <img className="document-face" src={face} alt=""/>}
      <div className="sw-title ellipsis">{page ? (pc ? pc.name + ' ／ ' : '') + page.name : view.phase?.name}</div>
      {pages.length>1 && <>
        <button type="button" className="ho-tab" disabled={!pos} onClick={() => setIndex(pos-1)}>前の資料</button>
        <span aria-live="polite">{pos+1} / {pages.length}</span>
        <button type="button" className="ho-tab" disabled={end} onClick={() => setIndex(pos+1)}>次の資料</button>
      </>}
    </div>
    <div className="sw-body" key={pos} style={docs.paper ? {paddingInline:(docs.inset ?? 5)+'%'} : undefined}>
      {view.phase?.body && <div className="document-note"><RichText text={view.phase.body}/></div>}
      {page ? <>
        {page.image && <img src={page.image} className="document-picture" alt={page.name}/>}
        <RichText text={page.text}/>
        {page.pdf && <a className="ho-tab" target="_blank" rel="noopener noreferrer" href={page.pdf}>PDFを開く</a>}
        {page.own?.goals && <><div className="ho-section-title">目標</div><RichText text={page.own.goals}/></>}
        {page.own && <Missions handout={page.own}/>}
      </> : <p>この場面で読む資料はありません。</p>}
      {ready && <div className="sw-foot"><button type="button" className="ho-tab active"
        onClick={() => void act({t:'ready',value:!view.ready.mine})}>
        {view.ready.mine ? '読み終わったのを取り消す' : '読み終わった'}
      </button></div>}
    </div>
  </div>;
}
