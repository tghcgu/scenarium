import type { DocumentPage, Phase, PhaseDocuments } from '../../../shared/scenario';
import { documentChoices, documentIssues } from '../../../shared/documents';
import { useEd } from './context';
import { AssetSelect, CharSelect, Field, NumInput, Select, Toggle } from './fields';

type Props = { phase: Phase; upd: (f: (p: Phase) => void, key?: string) => void };

export function DocumentSettings({ phase, upd }: Props) {
  const { sc, select } = useEd();
  const config = phase.documents;
  const change = (fn: (d: PhaseDocuments) => void) => upd(p => { if (p.documents) fn(p.documents); });
  return <div className="card mt">
    <Toggle checked={!!config} label="この場面で読む資料とHOを指定する" onChange={v => {
      if (!v && config?.pages.length && !confirm('表示する資料の設定を解除しますか？')) return;
      upd(p => { p.documents = v ? { pages: [] } : undefined; });
    }}/>
    {config && <>
      <p className="muted">ここで選んだ資料とHOは配布前でも表示されます。後の場面でも読めるようにするには別途配布してください。</p>
      <div className="row mb">
        <Toggle checked={config.showOwn !== false} label="最初に本人のHOを表示" onChange={v => change(d => { d.showOwn = v; })}/>
        <Toggle checked={config.showFaces} label="PCの顔画像を表示" onChange={v => change(d => { d.showFaces = v; })}/>
        <Toggle checked={config.showReady !== false} label="最終ページに「読み終わった」を表示" onChange={v => change(d => { d.showReady = v; })}/>
      </div>
      <div className="grid2">
        <Field label="用紙の画像"><AssetSelect kind="image" value={config.paper} onChange={v => change(d => { d.paper = v; })}/></Field>
        {config.paper && <Field label="用紙の余白（幅の2〜40%）"><NumInput min={2} max={40} value={config.inset ?? 5} onChange={v => change(d => { d.inset = Math.max(2,Math.min(40,v)); })}/></Field>}
      </div>
      {config.pages.map((page,i) => {
        const options = documentChoices(sc,page);
        const edit = (fn: (x: DocumentPage) => void) => change(d => fn(d.pages[i]));
        const move = (by:number) => change(d => { d.pages.splice(i+by,0,d.pages.splice(i,1)[0]); });
        return <div className="card mb" key={i}>
          <div className="row mb">
            <strong className="grow">表示順 {i+1}</strong>
            <button className="btn btn-sm" disabled={!i} onClick={() => move(-1)}>上へ</button>
            <button className="btn btn-sm" disabled={i===config.pages.length-1} onClick={() => move(1)}>下へ</button>
            <button className="btn btn-sm" onClick={() => change(d => { d.pages.splice(i,1); })}>外す</button>
          </div>
          <div className={page.kind === 'common' ? 'grid2' : 'grid3'}>
            <Field label="種類"><Select value={page.kind} options={[['common','全員に資料を表示'],['material','PCに資料を表示'],['handout','PCにHOを表示']]}
              onChange={kind => edit(p => { p.kind=kind; p.ref=''; if (kind==='common') p.character=undefined; })}/></Field>
            {page.kind !== 'common' && <Field label="読めるPC"><CharSelect playableOnly placeholder="PCを選ぶ" value={page.character}
              onChange={v => edit(p => { p.character=v; p.ref=''; })}/></Field>}
            <Field label={page.kind==='handout' ? 'あとから配るHO' : '情報・アイテムの資料'}>
              <Select value={page.ref} disabled={page.kind!=='common' && !page.character} onChange={v => edit(p => { p.ref=v; })}
                options={[['', '表示するものを選ぶ'], ...options.map(s => [s.id,s.name] as [string,string])]}/>
            </Field>
          </div>
        </div>;
      })}
      <div className="row">
        <button className="btn btn-sm" disabled={config.pages.length>=100} onClick={() => change(d => { d.pages.push({kind:'common',ref:''}); })}>＋ 読む資料を追加</button>
        <button className="btn btn-sm btn-ghost" onClick={() => select('items')}>資料を作る</button>
        <button className="btn btn-sm btn-ghost" onClick={() => select('hos')}>HOを作る</button>
      </div>
      <p className="small muted">全員向けの資料は通常の観戦者にも見えます。個人に割り当てられたHOや初期所持者がいる資料は、本人向けだけに設定できます。</p>
      {documentIssues(sc,config).map(text => <div key={text} className="notice notice-warn mt">{text}</div>)}
    </>}
  </div>;
}
