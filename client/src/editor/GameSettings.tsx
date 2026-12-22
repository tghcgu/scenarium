import type { Phase, PhaseGame } from '../../../shared/scenario';
import { gameIssues } from '../../../shared/game';
import { ActionsEditor } from './ActionsEditor';
import { Field, Select, Toggle, TextArea, TextInput, VarSelect, CharSelect } from './fields';
import { toast } from '../ui/Toasts';

const example = `<style>body{background:#19191b;color:#fff;text-align:center;font:20px sans-serif}button{padding:1em}</style>
<p>3つの鍵のうち、金の鍵は真ん中にあった。</p>
<button onclick="finish('failure',0)">左</button>
<button onclick="finish('success',1)">中央</button>
<button onclick="finish('failure',0)">右</button>
<script>
function finish(result,score) {
  parent.postMessage({type:"scenarium.finish",result,score},"*");
}
</script>`;

export function GameSettings({ phase, upd }: { phase:Phase; upd:(fn:(p:Phase)=>void,key?:string)=>void }) {
  const game = phase.game;
  const change = (fn:(g:PhaseGame)=>void,key?:string) => upd(p => { if(p.game) fn(p.game); },key);
  return <div className="card mt">
    <Toggle label="外部ゲーム・作品内プログラムを使う" checked={!!game} onChange={v => {
      if (!v && !confirm('ゲームと結果の設定を解除しますか？')) return;
      upd(p => { p.game = v ? {source:'html', content:example, mode:'each',results:[{code:'success',actions:[]},{code:'failure',actions:[]}]} : undefined; });
    }}/>
    {game && <>
      <p className="muted">本文はプレイ前の案内です。上のタイマーで制限時間を設定します。全員の結果で自動的に進める場合は進め方を「終わったら自動で進む」にします。</p>
      <div className="grid2">
        <Field label="種類"><Select value={game.source} options={[['html','HTMLを埋め込む'],['url','外部ゲームのURL']]} onChange={source => {
          if (!game.content || confirm('入力中の内容を消して種類を切り替えますか？')) change(g => { g.source=source;g.content=source==='html' ? example : ''; });
        }}/></Field>
        <Field label="遊ぶ人"><Select value={game.mode} options={[['each','PCがそれぞれ遊ぶ'],['single','指定のPCだけ'],['shared','同じゲームで最初の結果を共有']]} onChange={mode => change(g => {g.mode=mode;})}/></Field>
        {game.mode==='single' && <Field label="担当"><CharSelect playableOnly value={game.character} placeholder="選択" onChange={v => change(g => {g.character=v;})}/></Field>}
        <Field label="スコアを記録する数値変数"><VarSelect numberOnly value={game.scoreVar} onChange={v => change(g => { g.scoreVar=v||undefined; })}/></Field>
      </div>
      {game.source==='url' ? <Field label="埋め込み対応のURL"><TextInput value={game.content} placeholder="https://" onChange={v => change(g => { g.content=v; },'game.content')}/></Field> : <>
        <Field label="HTML（10万文字まで）" help="CSSとJavaScriptもこの中に書きます。外部素材や通信には対応しません。秘密は入れないでください。">
          <TextArea rows={10} value={game.content} onChange={v => change(g => {g.content=v;},'game.content')}/>
        </Field>
        <label className="btn btn-sm">HTMLファイルを開く<input hidden type="file" accept=".htm,.html" onChange={async e => {
          const file=e.target.files?.[0]; e.target.value=''; if(!file) return;
          const content=await file.text();
          if(content.length>100000) return toast('10万文字を超えています','error');
          if(confirm('現在のHTMLと入れ替えますか？')) change(g => {g.content=content;});
        }}/></label>
      </>}
      {gameIssues(game).map((message,i) => <div key={i} className="notice notice-warn mt">{message}</div>)}
      <p>ゲームから結果を返す例　<code>{'parent.postMessage({type:"scenarium.finish",result:"success",score:1},"*")'}</code></p>
      {game.results.map((result,i) => <div key={i} className="card mb">
        <div className="row row-nowrap mb"><span>結果名</span>
          <TextInput maxLength={80} value={result.code} onChange={v => change(g => {g.results[i].code=v;},'game.code'+i)}/>
          <button className="btn btn-sm" onClick={() => change(g => g.results.splice(i,1))}>削除</button>
        </div>
        <ActionsEditor value={result.actions} onChange={v => change(g => {g.results[i].actions=v;})}/>
      </div>)}
      <button className="btn btn-sm" onClick={() => change(g => g.results.push({code:'',actions:[]}))}>＋ 結果</button>
      <div className="side-h mt">時間切れ</div>
      <ActionsEditor value={game.onTimeout} onChange={v => change(g => {g.onTimeout=v;})}/>
      <div className="side-h mt">スキップしたとき</div>
      <ActionsEditor value={game.onSkip} onChange={v => change(g => {g.onSkip=v;})}/>
    </>}
  </div>;
}
