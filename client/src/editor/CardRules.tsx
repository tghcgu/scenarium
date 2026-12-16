import { newId, type CardAction, type Item } from '../../../shared/scenario';
import { ActionsEditor, ConditionEditor } from './ActionsEditor';
import { useEd } from './context';
import { AssetSelect, CharSelect, Field, NumInput, Select, TextInput, Toggle } from './fields';

export function CardRules({ item, update }: { item: Item; update: (fn: (i: Item) => void, key?: string) => void }) {
  const { sc } = useEd();
  const set = (fields: Partial<Item>) => update((i) => Object.assign(i, fields), Object.keys(fields)[0]);
  const vars = sc.variables.filter((v) => v.type === 'number' && v.perCharacter);
  const actions = item.clueActions ?? [];
  const patch = (id: string, data: Partial<CardAction>) => set({ clueActions: actions.map((a) => a.id === id ? { ...a, ...data } : a) });
  return <>
    <div className="grid2 mt">
      <Field label="資料のタブ名" help="同じ名前のカードをまとめます。">
        <TextInput value={item.tab} onChange={(tab) => set({ tab })} placeholder="例　手紙" />
      </Field>
      <Field label="裏向きの画像"><AssetSelect kind="image" value={item.frontImage} onChange={(frontImage) => set({ frontImage })} /></Field>
    </div>
    <details className="card mb">
      <summary>調べる時の設定</summary>
      <div className="field-help mb">調査ボタンの山札と、画面で「押すとこのカードを調べる」を有効にしたカードに適用します。</div>
      <div className="row mb">
        <Toggle checked={item.takeOut} onChange={(takeOut) => set({ takeOut })} label="持ち出す（先着1人が入手し、全員の盤面から消える）" />
        {!item.takeOut && <Toggle checked={item.exclusive !== false} onChange={(exclusive) => set({ exclusive })} label="調べられるのは先着1人だけ" />}
        <Toggle checked={item.hoverImage} onChange={(hoverImage) => set({ hoverImage })} label="カーソルを合わせて画像を拡大" />
      </div>
      {!item.takeOut && <div className="grid2">
        <Field label="最初に見る人">
          <Select value={item.revealMode ?? 'private'} options={[['private', '調べた人'], ['public', '全員'], ['target', '指定した相手だけ']]} onChange={(revealMode) => set({ revealMode })} />
          {item.revealMode === 'target' && <CharSelect value={item.targetId} onChange={(targetId) => set({ targetId })} playableOnly placeholder="相手を選択" />}
        </Field>
        <Field label="持ち主">
          <Select value={item.ownerMode ?? 'finder'} options={[['finder', '受け取った人'], ['none', '持ち主を作らない']]} onChange={(ownerMode) => set({ ownerMode })} />
        </Field>
      </div>}
      <Field label="確認メッセージ（空なら確認なし）"><TextInput value={item.confirmMessage} onChange={(confirmMessage) => set({ confirmMessage })} /></Field>
      <div className="grid2">
        <Field label="確認前の説明"><TextInput value={item.helpHidden} onChange={(helpHidden) => set({ helpHidden })} /></Field>
        <Field label="確認後の説明"><TextInput value={item.helpRevealed} onChange={(helpRevealed) => set({ helpRevealed })} /></Field>
      </div>
      <Field label="調べられる条件"><ConditionEditor allowNone value={item.acquireCondition} onChange={(acquireCondition) => set({ acquireCondition })} /></Field>
      <Field label="まだ調べられない時の文"><TextInput value={item.lockedMessage} onChange={(lockedMessage) => set({ lockedMessage })} /></Field>
      <div className="grid2">
        <Field label="調べると消費する数値" help="キャラごとの数値を選びます。ボタン側のコストにも加算されます。">
          <Select value={item.acquireCost?.flagId ?? ''} options={[['', '消費しない'], ...vars.map((v) => [v.id, v.name] as [string, string])]}
            onChange={(flagId) => set({ acquireCost: flagId ? { flagId, amount: item.acquireCost?.amount ?? 1 } : undefined })} />
        </Field>
        {item.acquireCost && <Field label="消費量"><NumInput min={1} value={item.acquireCost.amount} onChange={(n) => set({ acquireCost: { flagId: item.acquireCost!.flagId, amount: Math.max(1, Math.round(n)) } })} /></Field>}
      </div>
    </details>
    <details className="card mb">
      <summary>カードの処理・画像の押せる場所（{actions.length}）</summary>
      {actions.map((a) => {
        const h = a.hotspot;
        const spot = (value: Partial<NonNullable<CardAction['hotspot']>>) => patch(a.id, { hotspot: { ...h!, ...value } });
        return <div className="card mt" key={a.id}>
          <div className="row mb">
            <TextInput className="grow" value={a.label} onChange={(label) => patch(a.id, { label })} />
            <button className="btn btn-sm" onClick={() => set({ clueActions: actions.filter((b) => b.id !== a.id) })}>削除</button>
          </div>
          <div className="row mb">
            <Toggle checked={a.publicOnly} onChange={(publicOnly) => patch(a.id, { publicOnly })} label="全体公開中だけ" />
            <Toggle checked={!!h} onChange={(on) => patch(a.id, { hotspot: on ? { x: 0.4, y: 0.4, width: 0.2, height: 0.2 } : undefined })} label="画像の上に置く" />
          </div>
          {h && <>
            <div className="grid2">
              {(['x', 'y', 'width', 'height'] as const).map((k) => {
                const min = k === 'x' || k === 'y' ? 0 : 1;
                return <Field key={k} label={`${{ x: '左から', y: '上から', width: '幅', height: '高さ' }[k]}（%）`}>
                  <NumInput min={min} max={100} value={Math.round(h[k] * 100)} onChange={(n) => spot({ [k]: Math.min(100, Math.max(min, n)) / 100 })} />
                </Field>;
              })}
              <Field label="重なった時の優先度"><NumInput value={h.priority ?? 0} min={0} onChange={(n) => spot({ priority: Math.max(0, Math.round(n)) })} /></Field>
              <Field label="表示">
                <Select value={h.presentationMode ?? 'visible'} options={[['visible', '通常'], ['invisible', '透明'], ['image', '画像']]} onChange={(presentationMode) => spot({ presentationMode })} />
                {h.presentationMode === 'image' && <AssetSelect kind="image" value={h.imageId} onChange={(imageId) => spot({ imageId })} />}
              </Field>
            </div>
            {!item.image && <div className="notice mb">カードの画像を指定してください。</div>}
          </>}
          <Field label="使える条件"><ConditionEditor allowNone value={a.condition} onChange={(condition) => patch(a.id, { condition })} /></Field>
          <ActionsEditor value={a.actions} onChange={(list) => patch(a.id, { actions: list })} />
        </div>;
      })}
      <button className="btn btn-sm mt" onClick={() => set({ clueActions: [...actions, { id: newId('ca'), label: '調べる', actions: [] }] })}>＋ 処理を追加</button>
    </details>
  </>;
}
