import { useEffect, useMemo, useState } from 'react';
import { LANGUAGES, textFields, type Language } from '../../../shared/texts';
import { api } from '../lib/api';
import { copyText, download } from '../lib/util';
import { toast } from '../ui/Toasts';
import { useEd } from './context';
import { MediaTranslations } from './MediaTranslations';
import { Field, Select, TextArea, TextInput } from './fields';

type Counts = { id: string | number; count: number }[];
interface Stats {
  total: number; started: number; completed: number; discord: number; duration: number | null;
  endings: Counts; active: Counts; players: Counts;
}
const report = (e: Error) => toast(e.message, 'error');

function Team({ owner }: { owner: boolean }) {
  const { sc } = useEd();
  const [editors, setEditors] = useState<string[]>([]);
  const [id, setId] = useState('');
  const [stats, setStats] = useState<Stats>();
  const [access, setAccess] = useState<{key:string|null}>();
  const path = '/api/scenarios/' + sc.id;
  const url = location.origin + '/edit/' + sc.id;
  useEffect(() => {
    if (owner) api<string[]>('GET', path + '/editors').then(setEditors).catch(report);
    if (owner) api<{key:string|null}>('GET', path + '/creation-key').then(setAccess).catch(report);
    api<Stats>('GET', path + '/stats').then(setStats).catch(report);
  }, [owner, path]);
  async function changeAccess(enabled:boolean) {
    if (access?.key && !confirm(enabled ? '今までのキーを無効にして作り直しますか？' : '公開中の作品は誰でも複製できるようになります。キーを解除しますか？')) return;
    try { setAccess(await api('POST',path+'/creation-key',{enabled})); }
    catch(e) { report(e as Error); }
  }
  async function change(id: string, remove: boolean) {
    if (!confirm(id + (remove ? ' の編集権限を解除しますか？' : ' に秘密・素材を含む作品全体の編集を許可しますか？'))) return;
    try {
      await api('POST', path + '/editors', { id, remove });
      setEditors(await api('GET', path + '/editors'));
      setId('');
    } catch (e) { report(e as Error); }
  }
  return <div className="ed-page">
    <h2>共同制作</h2>
    <p className="muted">共同制作者は作品全体の閲覧・編集・書き出し・テストとGMでの部屋作成ができます。公開設定・削除と編集者の管理は所有者が行います。保存後、他の人が編集中でなければ約5秒で反映されます。</p>
    {owner && <>
      <Field label="共同制作者のDiscordユーザーID" help="追加後、編集用URLを本人に渡してください。">
        <div className="row row-nowrap"><TextInput value={id} onChange={setId} placeholder="DiscordのユーザーID" />
          <button className="btn" disabled={!id.trim()} onClick={() => void change(id.trim(),false)}>追加</button></div>
      </Field>
      {editors.map(user => <div className="member-row" key={user}><code className="grow">{user}</code>
        <button className="btn btn-sm" onClick={() => void change(user,true)}>解除</button></div>)}
    </>}
    <button className="btn btn-sm" onClick={async () => toast(await copyText(url) ? '編集用URLをコピーしました' : url)}>編集用URLをコピー</button>
    <h2 className="mt">公開後の部屋作成</h2>
    <p className="muted">キーを設定すると、制作者以外は作品の複製ができなくなり、部屋を作るときにキーが必要になります。GMありを選べる作品では、キーを知る人がGMとしてすべての秘密を見られます。参加者には部屋のURLだけを送ってください。</p>
    <div className="row">
      <button className="btn btn-sm" onClick={async () => toast(await copyText(location.origin + '/?create=' + sc.id) ? '部屋作成URLをコピーしました' : 'コピーできませんでした')}>部屋作成URLをコピー</button>
      {access && <button className="btn btn-sm" onClick={() => void changeAccess(true)}>{access.key ? 'キーを再発行' : '作成キーを発行'}</button>}
      {access?.key && <>
        <button className="btn btn-sm" onClick={async () => { if (!await copyText(access.key!)) prompt('部屋作成キー',access.key!); else toast('キーをコピーしました'); }}>キーをコピー</button>
        <button className="btn btn-sm" onClick={() => void changeAccess(false)}>キーを解除</button>
      </>}
    </div>
    <h2 className="mt">プレイ統計</h2>
    <p className="muted">テストと端末内の1人用を除くオンライン卓の集計です。平均時間は完走した卓の開始から終了までで、中断時間を含みます。</p>
    {stats && <>
      <div className="row">{[['部屋',stats.total],['開始',stats.started],['完走',stats.completed],['完走率',stats.started ? Math.round(100*stats.completed/stats.started)+'%' : '—'],['Discord連携',stats.discord],['平均',stats.duration == null ? '—' : Math.round(stats.duration/60000)+'分']].map(([label,value]) =>
        <div className="card grow" key={label}><div className="muted">{label}</div><strong style={{fontSize:22}}>{value}</strong></div>)}</div>
      {([['エンディング',stats.endings],['進行中のフェーズ',stats.active],['参加人数',stats.players]] as const).map(([title,rows]) => <div key={title}>
        <h3 className="mt">{title}</h3>{rows.length === 0 && <div className="muted">記録なし</div>}
        {rows.map(r => {
          const phase = sc.phases.find(p => p.id === r.id);
          return <div className="member-row" key={r.id}><span className="grow">{typeof r.id === 'number' ? r.id+'人' : phase?.endingName || phase?.name || r.id || '未指定'}</span>
            <meter value={r.count} max={stats.total || 1} /> {r.count}卓</div>;
        })}
      </div>)}
    </>}
  </div>;
}

function Review({ warnings }: { warnings: Record<string,string[]> }) {
  const { sc, update, select } = useEd();
  const [query,setQuery] = useState('');
  const [replacement,setReplacement] = useState('');
  const [skip,setSkip] = useState<string[]>([]);
  const matches = useMemo(() => query ? textFields(sc).filter(f => f.value.includes(query)) : [],[sc,query]);
  const chosen = new Set(matches.map(f => f.key).filter(k => !skip.includes(k)));
  const phaseName = (id: string) => sc.phases.find(p => p.id === id)?.name || '（未設定）';
  return <div className="ed-page">
    <h2>設定の確認</h2>
    {!Object.keys(warnings).length && <p className="muted">確認項目はありません。</p>}
    {Object.entries(warnings).map(([key, messages]) => {
      const phase = sc.phases.find(p => p.id === key);
      return <div className="notice notice-warn mb" key={key}>
        <button className="btn btn-sm mb" onClick={() => select(phase ? 'phase:'+key : key)}>{phase?.name || '該当の設定を開く'}</button>
        {messages.map((m,i) => <div key={i}>{m}</div>)}</div>;
    })}
    <h2 className="mt">フェーズの流れ</h2>
    {sc.phases.map((p,i) => <div className="member-row" key={p.id}>
      <button className="btn btn-sm" onClick={() => select('phase:'+p.id)}>{i+1}. {p.name}</button>
      <span className="muted">→</span>
      {(p.next.type==='branch' ? [...p.next.branches.map(b => b.phase),p.next.else] : p.next.type==='goto' ? [p.next.phase] : p.next.type==='next' && sc.phases[i+1] ? [sc.phases[i+1].id] : []).map((id,index) =>
        <button className="btn btn-sm btn-ghost" key={index} onClick={() => select('phase:'+id)} disabled={!sc.phases.some(s => s.id === id)}>{p.next.type==='branch' && (index === p.next.branches.length ? 'その他 ／ ' : '分岐'+(index+1)+' ／ ')}{phaseName(id)}</button>)}
      {(p.next.type==='end' || (p.next.type==='next' && !sc.phases[i+1])) && 'ゲーム終了'}
    </div>)}
    <h2 className="mt">文章の一括置換</h2>
    <p className="muted">台本の命令も置換されます。変更後は設定を確認してください。1回の「元に戻す」で取り消せます。</p>
    <div className="row row-nowrap mb"><TextInput placeholder="検索する文" value={query} onChange={v => { setQuery(v); setSkip([]); }}/>
      <TextInput placeholder="置き換える文" value={replacement} onChange={setReplacement}/>
      <button className="btn btn-primary" disabled={!chosen.size || query === replacement} onClick={() => {
        if (!confirm(chosen.size + '件の欄で置換しますか？')) return;
        update(d => { for (const f of textFields(d)) if (chosen.has(f.key)) f.set(f.value.split(query).join(replacement)); });
        setQuery(''); setSkip([]);
      }}>{chosen.size}件を置換</button>
    </div>
    {matches.length > 0 && <button className="btn btn-sm" onClick={() => setSkip(chosen.size ? matches.map(m => m.key) : [])}>{chosen.size ? 'すべて外す':'すべて選択'}</button>}
    {matches.map(f => <label key={f.key} className="member-row"><input type="checkbox" checked={chosen.has(f.key)} onChange={e => setSkip(e.target.checked ? skip.filter(k => k!==f.key) : [...skip,f.key])}/><span><b>{f.label}</b><br/>{f.value.slice(Math.max(0,f.value.indexOf(query)-25),f.value.indexOf(query)+query.length+35)}</span></label>)}
  </div>;
}

export function ProjectTools({ team, owner, warnings }: { team:boolean; owner:boolean; warnings:Record<string,string[]> }) {
  return team ? <Team owner={owner}/> : <Review warnings={warnings}/>;
}

export function Translations({ language, setLanguage }: { language: Language; setLanguage:(language: Language) => void }) {
  const { sc, update } = useEd();
  const fields = textFields(sc);
  const map = sc.translations?.[language] ?? {};
  const [missing,setMissing] = useState(false);
  const [page,setPage] = useState(0);
  const list = fields.filter(f => !missing || !map[f.key]?.trim());
  const offset = Math.min(page,Math.max(0,Math.floor((list.length-1)/20)*20));
  function apply(entries: Record<string,string>) {
    update(d => { const maps = d.translations ??= {}; maps[language] = {...maps[language], ...entries}; });
  }
  return <div className="ed-page">
    <h2>作品の翻訳</h2><p>台本・資料・案内の文章を言語ごとに設定します。未入力の部分は原文が使われます。台本のキャラクター名・命令・素材名は変えないでください。</p>
    <div className="row mb">
      <Select value={language} onChange={v => {setLanguage(v);setPage(0);}} options={Object.entries(LANGUAGES) as [Language,string][]}/>
      <span>{fields.filter(f => map[f.key]?.trim()).length} / {fields.length}件</span>
      <label className="check"><input type="checkbox" checked={missing} onChange={e => {setMissing(e.target.checked);setPage(0);}}/>未入力だけ</label>
      <button className="btn btn-sm" onClick={async () => {
        const { sheet } = await import('../lib/archive');
        download(sc.id+'-'+language+'.xlsx', sheet([['ID','項目','原文','訳'],...fields.map(f => [f.key,f.label,f.value,map[f.key] ?? ''])]));
      }}>Excel書き出し</button>
      <label className="btn btn-sm">Excel読込<input type="file" hidden accept=".xlsx" onChange={async e => {
        const file = e.target.files?.[0]; e.target.value=''; if(!file) return;
        try {
          const { readSheet } = await import('../lib/archive');
          const rows = await readSheet(file);
          const changes: Record<string,string> = {};
          for (const [key,,source,target] of rows) if (target?.trim() && fields.some(f => f.key===key && f.value===source)) changes[key]=target;
          const n = Object.keys(changes).length;
          if (!n) return toast('原文が一致する訳がありません','error');
          if (confirm(LANGUAGES[language]+' の訳を'+n+'件更新しますか？')) apply(changes);
        } catch (err) { report(err as Error); }
      }}/></label>
    </div>
    <MediaTranslations language={language} key={language}/>
    <div className="row mb"><button className="btn btn-sm" disabled={!offset} onClick={() => setPage(offset-20)}>前へ</button>{list.length ? offset+1 : 0}〜{Math.min(list.length,offset+20)} / {list.length}
      <button className="btn btn-sm" disabled={offset+20>=list.length} onClick={() => setPage(offset+20)}>次へ</button></div>
    {list.slice(offset,offset+20).map(f => <Field key={f.key} label={f.label}>
      <div style={{whiteSpace:'pre-wrap'}} className="small muted mb">{f.value}</div>
      <TextArea rows={3} value={map[f.key]} onChange={v => update(d => { const maps = d.translations ??= {}; (maps[language] ??= {})[f.key]=v; }, {coalesce:'lang.'+language+f.key})}/>
    </Field>)}
  </div>;
}
