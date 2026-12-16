import { useState } from 'react';
import { formatSeconds } from '../../../shared/scenario';
import { insertPresentation } from '../../../shared/presentation';
import { Modal } from '../ui/Modal';
import { toast } from '../ui/Toasts';
import { useEd } from './context';
import { Field, PhaseSelect, Toggle } from './fields';

export function AddPresentation({ phaseId }: { phaseId: string | null }) {
  const [open,setOpen] = useState(false);
  return <>
    <button className="btn btn-sm mb" style={{width:'100%'}} onClick={() => setOpen(true)}>＋ 推理発表を追加</button>
    {open && <PresentationEditor phaseId={phaseId} close={() => setOpen(false)}/>}
  </>;
}

function PresentationEditor({ phaseId, close }: { phaseId: string | null; close: () => void }) {
  const {sc,update,select} = useEd();
  const pcs = sc.characters.filter(c => c.playable);
  const [rows,setRows] = useState(() => pcs.map(c => ({character:c.id, seconds:'60', enabled:true})));
  const [after,setAfter] = useState(() => {
    if (phaseId && sc.phases.some(p => p.id===phaseId)) return phaseId;
    const vote = sc.phases.findIndex(p => p.kind === 'vote' || p.isEnding);
    return sc.phases[(vote<0 ? sc.phases.length : vote) - 1]?.id ?? '';
  });
  const [keepTime,setKeepTime] = useState(true);
  const selected = rows.filter(r => r.enabled).map(r => ({character:r.character,seconds:Number(r.seconds)}));
  const valid = selected.length > 0 && selected.every(({seconds}) => Number.isInteger(seconds) && seconds >= 1 && seconds <= 86400);
  const anchor = sc.phases.find(p => p.id===after);
  const swap = (i:number, j:number) => {
    const list = rows.slice();
    [list[i],list[j]] = [list[j],list[i]];
    setRows(list);
  };
  const submit = () => {
    try {
      let id = '';
      update(d => { id = insertPresentation(d,after,selected,keepTime); });
      select('phase:'+id);
      close();
      toast('推理発表を追加しました。1回の「元に戻す」で取り消せます。');
    } catch (e) { toast((e as Error).message,'error'); }
  };
  return <Modal open onClose={close} title="推理発表を追加" footer={<>
    <button className="btn" onClick={close}>キャンセル</button>
    <button className="btn btn-primary" disabled={!valid} onClick={submit}>{selected.length}人の発表を追加</button>
  </>}>
    {!rows.length ? <div className="empty">先に「キャラクター」でPCを追加してください。</div> : <>
      <Field label="このフェーズの後に追加">
        <PhaseSelect value={after} onChange={setAfter} placeholder="一番初め"/>
      </Field>
      {anchor && anchor.next.type !== 'next' && <p className="notice notice-warn">このフェーズの移動先や終了条件を最後の発表に移します。台本や処理による移動は変わりません。</p>}
      <p className="muted">発表するPCを選び、順番と持ち時間を決めます。時間切れか、発表者が「発表を終える」を押すと次へ進みます。</p>
      {rows.map((row,i) => {
        const name = pcs.find(c => c.id===row.character)?.name || '未設定のPC';
        return <div className="member-row" key={row.character}>
          <label className="check grow" style={{minWidth:0,overflowWrap:'anywhere'}}>
            <input type="checkbox" checked={row.enabled} onChange={e => setRows(rows.map(r => r===row ? {...r,enabled:e.target.checked} : r))} />
            {name}
          </label>
          <input type="number" min={1} max={86400} aria-label={name+'の持ち時間（秒）'} className="input input-sm" style={{width:75}}
            value={row.seconds} disabled={!row.enabled} onChange={e => setRows(rows.map(r => r===row ? {...r,seconds:e.target.value} : r))}/>
          <span>秒</span>
          <button className="btn btn-sm" aria-label={name+'を上へ'} disabled={!i} onClick={() => swap(i,i-1)}>↑</button>
          <button className="btn btn-sm" aria-label={name+'を下へ'} disabled={i===rows.length-1} onClick={() => swap(i,i+1)}>↓</button>
        </div>;
      })}
      <p className="small">{!selected.length ? '発表者を選んでください。' : valid ? '合計 '+formatSeconds(selected.reduce((t,s) => t+s.seconds,0)) : '1〜86400秒の整数で入力してください。'}</p>
      <Toggle label="再び同じ発表をするときに残り時間を引き継ぐ" checked={keepTime} onChange={setKeepTime}/>
      <p className="small muted">1人ずつの自由盤面と、各PCの発表の番が終わったかを示すフラグを作ります。{keepTime && '時間プールも各自に作ります。残り0秒の回は飛ばします。'}</p>
    </>}
  </Modal>;
}
