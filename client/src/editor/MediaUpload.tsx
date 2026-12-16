import { useEffect, useRef, useState } from 'react';
import { cx } from '../lib/util';
import { defaultMediaOptions, formatBytes, optimizeFile, uploadLimit, type MediaPreview } from '../lib/optimize';
import { Field } from './fields';

function Preview({file}:{file:File}) {
  const [src,setSrc] = useState('');
  useEffect(() => {
    const url=URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  },[file]);
  if (!src) return null;
  return file.type.startsWith('image/') ? <img loading="lazy" src={src} alt={file.name} style={{maxWidth:'100%',maxHeight:180}}/>
    : <audio preload="none" controls src={src} style={{maxWidth:'100%',height:32}}/>;
}

type Row = MediaPreview & { useSmaller:boolean; include:boolean };
type Props = { busy:boolean; onUpload:(files:File[])=>Promise<void> };

export function MediaUpload({busy,onUpload}:Props) {
  const [over,setOver] = useState(false);
  const [enabled,setEnabled] = useState(false);
  const [options,setOptions] = useState(defaultMediaOptions);
  const [progress,setProgress] = useState('');
  const [rows,setRows] = useState<Row[]>([]);
  const task = useRef(0);
  useEffect(() => () => { task.current++; },[]);
  const locked = busy || !!progress || !!rows.length;
  const prepare = async (input:FileList) => {
    if (locked || !input.length) return;
    const files=Array.from(input);
    if (!enabled) return onUpload(files);
    const current=++task.current;
    const result:Row[]=[];
    for (const file of files) {
      setProgress('変換中　'+(result.length+1)+' / '+files.length);
      const preview=await optimizeFile(file,options);
      if (current!==task.current) return;
      result.push({...preview,useSmaller:!!preview.smaller,include:(preview.smaller ?? file).size<=uploadLimit});
    }
    setRows(result);
    setProgress('');
  };
  const output = (row:Row) => row.useSmaller && row.smaller ? row.smaller : row.original;
  const chosen = rows.filter(r => r.include);
  const originalSize = chosen.reduce((n,r) => n+r.original.size,0);
  const uploadSize = chosen.reduce((n,r) => n+output(r).size,0);
  const change = (index:number, patch:Partial<Row>) => setRows(prev => prev.map((row,i) => {
    if (i!==index) return row;
    const next={...row,...patch};
    if (output(next).size>uploadLimit) next.include=false;
    return next;
  }));
  return <>
    <div className="mb">
      <label className="check"><input type="checkbox" checked={enabled} disabled={locked}
        onChange={e => setEnabled(e.target.checked)}/>画像・音声をまとめて軽量化してから登録</label>
      {enabled && <>
        <p className="small muted">この端末で変換します。画質や音質が変わるため、送信前に確認してください。小さくならない場合と対象外の形式は原本を使います。</p>
        <div className="grid3">
          <Field label="JPEG・静止PNGの長辺">
            <select className="select" value={options.edge} disabled={locked} onChange={e => setOptions({...options,edge:Number(e.target.value)})}>
              <option value={0}>変換しない</option>
              {[1280,1920,2560,3840].map(n => <option key={n} value={n}>{n}pxまで</option>)}
            </select>
          </Field>
          <Field label="WebPの画質">
            <select className="select" value={options.quality} disabled={locked || !options.edge} onChange={e => setOptions({...options,quality:Number(e.target.value)})}>
              <option value={95}>高画質（95）</option><option value={85}>標準（85）</option><option value={70}>軽さ優先（70）</option>
            </select>
          </Field>
          <Field label="WAV音声（16bit）">
            <select className="select" value={options.rate} disabled={locked} onChange={e => setOptions({...options,rate:Number(e.target.value)})}>
              <option value={0}>変換しない</option>
              {[24000,32000,44100].map(rate => <option key={rate} value={rate}>{rate/1000} kHzまで</option>)}
            </select>
          </Field>
        </div>
      </>}
    </div>
    <label className={cx('dropzone',over && 'over')} style={{display:'block',cursor:locked?'default':'pointer'}}
      onDragOver={e => {e.preventDefault();setOver(!locked);}} onDragLeave={() => setOver(false)}
      onDrop={e => {e.preventDefault();setOver(false);void prepare(e.dataTransfer.files);}}>
      <span role="status">{busy ? '処理中…' : progress || (rows.length ? '登録するファイルを確認してください'
        : 'ここにドロップ、またはクリックして選択（画像・音声・動画 mp4 / webm / ogv・PDF、登録は各24MiBまで）')}</span>
      <input type="file" multiple hidden disabled={locked} accept="image/*,audio/*,video/mp4,video/webm,video/ogg,application/pdf"
        onChange={e => { if (e.target.files) void prepare(e.target.files); e.target.value=''; }}/>
    </label>
    {progress && <button className="btn btn-sm mt" onClick={() => { task.current++;setProgress(''); }}>変換を取り消す</button>}
    {!!rows.length && <div className="card mt">
      <div className="side-h">送信前の確認</div>
      {rows.map((row,i) => {
        const file=output(row);
        const tooLarge=file.size>uploadLimit;
        return <div className="mb" key={i}>
          <div className="row">
            <label className="check grow" style={{overflowWrap:'anywhere'}}><input type="checkbox" checked={row.include} disabled={busy || tooLarge}
              onChange={e => change(i,{include:e.target.checked})}/>{row.original.name}</label>
            {row.smaller && <label className="check"><input type="checkbox" disabled={busy} checked={row.useSmaller} onChange={e => change(i,{useSmaller:e.target.checked})}/>軽量版を使う</label>}
          </div>
          <div className="small muted">{formatBytes(row.original.size)} → {formatBytes(file.size)}　{row.useSmaller ? row.note : row.smaller ? '原本を使用' : '原本　'+row.note}</div>
          {tooLarge && <div className="notice notice-warn">24MiBを超えるため登録できません。</div>}
          {row.smaller && <details><summary className="small">原本と軽量版を比較</summary>
            <div className="grid2">
              <div>原本（{formatBytes(row.original.size)}）<br/><Preview file={row.original}/></div>
              <div>軽量版（{formatBytes(row.smaller.size)}）<br/><Preview file={row.smaller}/></div>
            </div>
          </details>}
        </div>;
      })}
      <div className="row">
        <span className="grow">合計　{formatBytes(originalSize)} → {formatBytes(uploadSize)}</span>
        <button className="btn btn-sm" disabled={busy} onClick={() => setRows([])}>取り消す</button>
        <button className="btn btn-primary" disabled={busy || !chosen.length} onClick={async () => {
          await onUpload(chosen.map(output));
          setRows([]);
        }}>{chosen.length}件を登録</button>
      </div>
    </div>}
  </>;
}
