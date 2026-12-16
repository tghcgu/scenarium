import type { ElementV } from '../../../shared/protocol';
import type { CharacterStatus, ScreenElement } from '../../../shared/scenario';
import { useEd, type EditorCtx } from './context';
import { Field, Select, Toggle } from './fields';

export function previewStatus(ed: EditorCtx, el:ScreenElement): ElementV['status'] {
  if (el.type !== 'status') return;
  const s = el.status ?? {};
  const values = ed.sc.variables.flatMap(v =>
    v.perCharacter && v.type !== 'text' && s.variableIds?.includes(v.id) && typeof v.initial !== 'string'
      ? [{name:v.name, value:v.initial}] : []);
  return {
    vertical:s.vertical,
    rows:ed.sc.characters.filter(c => c.playable && (!s.characters?.length || s.characters.includes(c.id))).map(c => ({
      id:c.id, name:c.name, face:ed.assetUrl(c.face ?? c.portrait), values, cards:[],
    })),
  };
}

interface Props {
  el: ScreenElement;
  upd: (fn:(el:ScreenElement)=>void)=>void;
}

export function StatusSettings({el,upd}:Props) {
  const {sc} = useEd();
  const s = el.status ?? {};
  const change = (values:Partial<CharacterStatus>) => upd(d => { d.status={...d.status,...values}; });
  const choices = (key:'characters'|'variableIds'|'meetingLocations', list:{id:string;name:string}[]) => {
    const selected=s[key] ?? [];
    const clear = (id:string) => change({[key]:selected.filter(x => x !== id)});
    return <>
      {list.map(entry => <Toggle key={entry.id} checked={selected.includes(entry.id)} label={entry.name}
        onChange={yes => yes ? change({[key]:[...selected,entry.id]}) : clear(entry.id)}/>)}
      {selected.filter(id => !list.some(x => x.id===id)).map(id => <button key={id} className="btn btn-sm"
        onClick={() => clear(id)}>削除済みの設定を外す（{id}）</button>)}
    </>;
  };
  const vars = sc.variables.filter(v => v.perCharacter && v.type !== 'text');
  const tabs = [...new Set(sc.items.flatMap(it => it.tab ? [it.tab] : []))];
  return <>
    <div className="props-h">キャラの状態</div>
    <Toggle checked={s.vertical} label="縦に並べる" onChange={v => change({vertical:v})}/>
    <Field label="表示するPC" help="選択しない場合は全PCを表示します。">
      {choices('characters',sc.characters.filter(c => c.playable))}
    </Field>
    <Field label="公開する数値とフラグ">
      <p className="small notice notice-warn">選ぶと、この欄を見られる人全員に各PCの値を公開します。秘密の変数は選ばないでください。</p>
      {!vars.length && <div className="small muted">キャラごとの数値かフラグを作ると選べます。</div>}
      {choices('variableIds',vars)}
    </Field>
    <Field label="所持カード" help="各自の所持品と全員に公開したカードを表示します。GMは全て確認できます。">
      <Select value={s.cards ?? 'none'} onChange={cards => change({cards,tab:cards==='tab' ? tabs[0] : undefined})}
        options={[['none','表示しない'],['all','見られるカード'],['takeOut','持ち出すカードだけ'],['tab','タブを指定']]}/>
    </Field>
    {s.cards==='tab' && <Field label="タブ">
      <select className="select" value={s.tab ?? ''} onChange={e => change({tab:e.target.value})}>
        <option value="">タブを選択</option>
        {tabs.map(tab => <option key={tab}>{tab}</option>)}
      </select>
    </Field>}
    {!!(sc.locations?.length || s.meetingLocations?.length) && <Field label="「密談中」と表示する場所" help="探索中にその人の居場所を知ることができる場合だけ表示します。">
      {choices('meetingLocations',sc.locations ?? [])}
    </Field>}
  </>;
}
