import { type ScenarioProgram, newId } from '../../../shared/scenario';
import { ProgramButtons } from '../play/ProgramButtons';
import { toast } from '../ui/Toasts';
import { useEd } from './context';
import { Field, PhaseSelect, Select, TextArea, TextInput } from './fields';

const demo = `<style>
body { color: #f0e8d5; text-align: center; font: 20px serif; padding: 6vh; }
article { background: #242221; padding: 2em; border: 1px solid #c8a03c; }
button { padding: .7em; }
</style>
<article>
<p>真鍮の懐中時計</p>
<button onclick="this.textContent='時計の針は、九時十五分を指している。'">ふたを開く</button>
</article>`;

export function ProgramSettings() {
  const { sc, update } = useEd();
  const programs = sc.look.programs ?? [];
  return <div className="card mt">
    <div className="side-h">作品内プログラム</div>
    <p className="muted">タイトル、資料、指定の場面にHTMLを開くボタンを置きます。内容はその画面を見る人に届きます。秘密は書かないでください。結果で分岐する場合は「自由」の外部ゲームを使います。</p>
    {programs.map((p,i) => {
      const change = (fn:(d:ScenarioProgram)=>void, key?:string) =>
        update(d => fn(d.look.programs![i]), key ? {coalesce:'program.' + p.id + '.' + key} : undefined);
      return <details key={p.id} className="card mb">
        <summary>{p.label || '作品内プログラム'}</summary>
        <div className="grid2 mt">
          <Field label="ボタン名"><TextInput value={p.label} maxLength={40} onChange={v => change(d => { d.label=v; }, 'label')}/></Field>
          <Field label="置く場所"><Select value={p.place} options={[['title','タイトル画面'],['docs','資料'],['overlay','場面に重ねる']]}
            onChange={v => change(d => { d.place=v; d.phase = v==='overlay' ? sc.phases[0]?.id : undefined; })}/></Field>
          {p.place==='overlay' && <Field label="演出を重ねる場面"><PhaseSelect value={p.phase} onChange={v => change(d => { d.phase=v; })}/></Field>}
        </div>
        <Field label="HTML（10万文字まで）" help="JavaScriptとCSSを含む1ファイルを使えます。外部素材や通信には対応しません。">
          <TextArea rows={9} value={p.content} onChange={v => change(d => { d.content=v; },'html')}/>
        </Field>
        <div className="row mb">
          <label className="btn btn-sm">HTMLファイルを開く<input hidden type="file" accept=".html,.htm" onChange={async e => {
            const file=e.target.files?.[0]; e.target.value=''; if (!file) return;
            const text=await file.text();
            if (text.length>100000) return toast('10万文字を超えています','error');
            if (confirm('現在のHTMLを入れ替えますか？')) update(d => {
              const item = d.look.programs?.find(item => item.id===p.id);
              if (item) item.content=text;
            });
          }}/></label>
          <button className="btn btn-sm" onClick={() => { if (confirm('このプログラムを削除しますか？')) update(d => { d.look.programs!.splice(i,1); }); }}>削除</button>
        </div>
        <ProgramButtons programs={[p]} place={p.place} preview/>
      </details>;
    })}
    <button disabled={programs.length>=8} className="btn btn-sm" onClick={() => update(d => {
      (d.look.programs ??= []).push({id:newId('prg'),label:'懐中時計',place:'docs',content:demo});
    })}>＋ プログラムを追加（{programs.length} / 8）</button>
  </div>;
}
