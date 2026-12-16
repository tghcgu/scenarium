import { newId, type Character } from '../../../shared/scenario';
import { ConditionEditor } from './ActionsEditor';
import { AssetSelect, Field, NumInput, TextArea, TextInput, Toggle } from './fields';

const images = {
  characterSelectImage: '配役画面',
  readingImage: '読み合わせの履歴',
  speakingImage: 'セリフを話しているとき',
  idleImage: 'ほかの人が話しているとき',
  tokenImage: 'トークン',
};
const changedImages = { image: '立ち絵', face: '顔', readingImage: '履歴', tokenImage: 'トークン' };
const placement = { x: ['横位置', 0, 100], bottom: ['下から', -200, 80], scale: ['拡大率', 20, 220] } as const;
type Props = { c: Character; update: (change: (d: Character) => void, key?: string) => void };

export function CharacterOptions({ c, update }: Props) {
  return (
    <>
      <Field><Toggle checked={c.showInCast !== false} label="登場人物の一覧に出す" onChange={(v) => update((d) => (d.showInCast = v))} /></Field>
      <details className="doc-box mb">
        <summary>用途別の画像と立ち絵の位置</summary>
        <div className="grid2 mt">
          {(Object.keys(images) as (keyof typeof images)[]).map((k) => (
            <Field key={k} label={images[k]}><AssetSelect kind="image" value={c[k]} onChange={(v) => update((d) => (d[k] = v))} /></Field>
          ))}
        </div>
        <Field><Toggle checked={!!c.standing} label="立ち絵を指定した位置と大きさで出す" onChange={(v) => update((d) => (d.standing = v ? { x: 50, bottom: 0, scale: 100 } : undefined))} /></Field>
        {c.standing && <div className="grid3">
          {(Object.keys(placement) as (keyof typeof placement)[]).map((k) => {
            const [label, min, max] = placement[k];
            return <Field key={k} label={label + '（%）'}><NumInput value={c.standing![k]} min={min} max={max}
              onChange={(v) => update((d) => (d.standing![k] = Math.max(min, Math.min(v, max))), k)} /></Field>;
          })}
        </div>}
      </details>
      <details className="doc-box mb">
        <summary>条件で名前・立ち絵を変更（{c.variants?.length ?? 0}）</summary>
        <p className="small muted">上から最初に当てはまった設定を使います。条件の「押した人」はこのキャラを指します。台本は元の名前で書きます。</p>
        {c.variants?.map((variant, i) => (
          <div key={variant.id} className="act-row mb">
            <div className="act-row-head">
              <strong>{i + 1}</strong>
              <TextInput value={variant.name} placeholder="変更後の名前（空なら元の名前）" onChange={(v) => update((d) => (d.variants![i].name = v), variant.id)} />
              <button className="icon-btn" title="優先順位を上げる" disabled={!i} onClick={() => update((d) => {
                const rows = d.variants!;
                [rows[i], rows[i - 1]] = [rows[i - 1], rows[i]];
              })}>↑</button>
              <button className="icon-btn" title="削除" onClick={() => update((d) => d.variants!.splice(i, 1))}>✕</button>
            </div>
            <div className="act-fields">
              <ConditionEditor value={variant.condition} onChange={(v) => v && update((d) => (d.variants![i].condition = v))} />
              <div className="grid2">
                {(Object.keys(changedImages) as (keyof typeof changedImages)[]).map((k) => (
                  <Field key={k} label={changedImages[k]}><AssetSelect kind="image" value={variant[k]} onChange={(v) => update((d) => (d.variants![i][k] = v))} /></Field>
                ))}
              </div>
            </div>
          </div>
        ))}
        <button className="btn btn-sm" onClick={() => update((d) => (d.variants ??= []).push({ id: newId('variant'), condition: { op: 'var', var: '' } }))}>＋ 変化を追加</button>
      </details>
      {c.playable && <details className="doc-box mb">
        <summary>個人ミッション（{c.missions?.length ?? 0}）</summary>
        <p className="small muted">内容と配点は本人の資料に表示されます。達成条件をゲーム終了時に判定します。</p>
        {c.missions?.map((m, i) => (
          <div className="act-row mb" key={m.id}>
            <div className="act-row-head">
              <TextInput value={m.title} placeholder="ミッション名" onChange={(v) => update((d) => (d.missions![i].title = v), m.id)} />
              <NumInput value={m.score} style={{ width: 90 }} onChange={(v) => update((d) => (d.missions![i].score = v), m.id + 'score')} />点
              <button className="icon-btn" title="削除" onClick={() => update((d) => d.missions!.splice(i, 1))}>✕</button>
            </div>
            <div className="act-fields">
              <TextArea value={m.description} rows={2} placeholder="達成内容" onChange={(v) => update((d) => (d.missions![i].description = v), m.id + 'description')} />
              <Field label="達成条件"><ConditionEditor value={m.condition} onChange={(v) => v && update((d) => (d.missions![i].condition = v))} /></Field>
            </div>
          </div>
        ))}
        <button className="btn btn-sm" onClick={() => update((d) => (d.missions ??= []).push({ id: newId('mission'), title: '', score: 1, condition: { op: 'var', var: '' } }))}>＋ ミッションを追加</button>
      </details>}
    </>
  );
}
