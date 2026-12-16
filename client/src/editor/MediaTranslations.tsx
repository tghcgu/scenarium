import { useState } from 'react';
import { LANGUAGES, mediaTextKey, type Language } from '../../../shared/texts';
import { download } from '../lib/util';
import { toast } from '../ui/Toasts';
import { useEd } from './context';
import { AssetSelect, TextInput } from './fields';

export function MediaTranslations({language}:{language:Language}) {
  const {sc,update,assetUrl} = useEd();
  const [search,setSearch] = useState('');
  const [busy,setBusy] = useState(false);
  const [selection,setSelection] = useState<string[]>([]);
  const [open,setOpen] = useState(false);
  const [offset,setOffset] = useState(0);
  const matches = sc.assets.filter(a => a.name.toLowerCase().includes(search.trim().toLowerCase()));
  const start = Math.min(offset,Math.max(0,Math.floor((matches.length-1)/12)*12));
  const chosen = sc.assets.filter(a => selection.includes(a.id));
  const entries = sc.translations?.[language] ?? {};
  const missing = Object.keys(entries).filter(key => key.startsWith('assets/') && !sc.assets.some(a => mediaTextKey(a.id)===key));
  const change = (key:string,id?:string) => update(d => {
    const map = (d.translations ??= {})[language] ??= {};
    if (id) map[key] = id;
    else delete map[key];
  });
  async function exportFiles() {
    setBusy(true);
    try {
      const {packTranslationMedia} = await import('../lib/archive');
      const zip = await packTranslationMedia(chosen,assetUrl);
      download(sc.id+'-'+language+'-media.zip',zip);
    } catch (e) { toast((e as Error).message,'error'); }
    finally { setBusy(false); }
  }
  return <details className="card mb" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>素材の翻訳と書き出し</summary>
    {open && <>
      <p className="muted">{LANGUAGES[language]}の卓で使う画像・PDF・音声・動画を原文の素材ごとに指定します。元の素材名や台本はそのまま使えます。</p>
      <div className="row mb">
        <TextInput value={search} onChange={text => {setSearch(text);setOffset(0);}} placeholder="素材名を検索"/>
        <button className="btn btn-sm" onClick={() => setSelection(matches.map(a => a.id))}>検索結果を選択</button>
        <button className="btn btn-sm" onClick={() => setSelection([])}>選択を解除</button>
        <button className="btn btn-sm" disabled={busy || !chosen.length} onClick={() => void exportFiles()}>
          {busy ? '書き出し中…' : '選択した素材をZIPで保存（'+chosen.length+'件）'}
        </button>
      </div>
      <p className="small muted">ZIPに含まれるのはチェックした原文のファイルとファイル名の対応表です。保存する前に、渡してよい素材だけを選んだか確認してください。</p>
      {missing.map(key => <div className="row mb" key={key}>削除済みの素材　{key}
        <button className="btn btn-sm" onClick={() => change(key)}>設定を外す</button></div>)}
      {!matches.length && <p>該当する素材がありません。</p>}
      {matches.length>12 && <div className="row mb">
        <button className="btn btn-sm" disabled={start===0} onClick={() => setOffset(start-12)}>前の素材</button>
        {start+1}〜{Math.min(start+12,matches.length)} / {matches.length}
        <button className="btn btn-sm" disabled={start+12>=matches.length} onClick={() => setOffset(start+12)}>次の素材</button>
      </div>}
      {matches.slice(start,start+12).map(a => {
        const key = mediaTextKey(a.id);
        return <div className="grid2 mb" key={a.id}>
          <label className="check">
            <input type="checkbox" checked={selection.includes(a.id)}
              onChange={e => setSelection(e.target.checked ? [...selection,a.id] : selection.filter(id => id!==a.id))}/>
            {a.name}
          </label>
          <AssetSelect kind={a.kind} noneLabel="原文の素材を使う" value={entries[key]}
            onChange={id => change(key,id===a.id ? undefined : id)}/>
        </div>;
      })}
    </>}
  </details>;
}
