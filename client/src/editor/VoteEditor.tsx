import { useState } from 'react';
import { newId, type Phase, type TieRule, type VoteConfig, type VoteOption, type VoteRule } from '../../../shared/scenario';
import { voteLimits } from '../../../shared/voting';
import { ConditionEditor } from './ActionsEditor';
import { useEd } from './context';
import { CharSelect, Field, NumInput, Select, TextArea, TextInput, Toggle } from './fields';

const newVote = (): VoteConfig => ({ question: '犯人は誰？', options: 'characters', tie: 'gm', showVoters: true });
const clamp = (n: number, max = 100) => Math.max(1, Math.min(max, Math.round(n)));
const toggleId = (ids: string[], id: string) => ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];

function RuleEditor({ rule, options, set }: { rule: TieRule; options: [string, string][]; set: (r: TieRule) => void }) {
  return <>
    <Select value={rule.type} options={[
      ['runoff', '決選投票'], ['characterBallot', '指定した人の投票先'], ['candidateGroup', 'グループを優先'],
      ['candidatePriority', '候補の優先順'], ['allow', '同票のまま確定'],
    ]} onChange={(type) => {
      switch (type) {
        case 'runoff': return set({ type, maxRounds: 1 });
        case 'characterBallot': return set({ type, characterId: '' });
        case 'allow': return set({ type });
        default: return set({ type, candidateIds: [] });
      }
    }} />
    {rule.type === 'runoff' && <Field label="決選の上限回数"><NumInput value={rule.maxRounds} min={1} max={10} onChange={(n) => set({ ...rule, maxRounds: clamp(n, 10) })} /></Field>}
    {rule.type === 'characterBallot' && <CharSelect playableOnly placeholder="投票した人を選ぶ" value={rule.characterId} onChange={(characterId) => set({ ...rule, characterId })} />}
    {(rule.type === 'candidateGroup' || rule.type === 'candidatePriority') && <>
      {rule.type === 'candidateGroup' && <TextInput value={rule.label} onChange={(label) => set({ ...rule, label })} placeholder="グループ名" />}
      <div className="row">
        {options.map(([id, name]) => {
          const i = rule.candidateIds.indexOf(id);
          return <Toggle key={id} checked={i >= 0} label={i >= 0 && rule.type === 'candidatePriority' ? `${i + 1}. ${name}` : name}
            onChange={() => set({ ...rule, candidateIds: toggleId(rule.candidateIds, id) })} />;
        })}
      </div>
      {rule.type === 'candidatePriority' && <div className="field-help">チェックした順に優先します。</div>}
    </>}
  </>;
}

function VoteFields({ v, set }: { v: VoteConfig; set: (fields: Partial<VoteConfig>, key?: string) => void }) {
  const { sc } = useEd();
  const chars = sc.characters.filter((c) => c.playable);
  const options: [string, string][] = v.options === 'characters' ? chars.map((c) => [c.id, c.name])
    : v.options === 'free' ? [] : v.options.map((o) => [o.id, o.label]);
  const custom = Array.isArray(v.options) ? v.options : [];
  const patchOption = (id: string, fields: Partial<VoteOption>) => set({ options: custom.map((o) => o.id === id ? { ...o, ...fields } : o) }, id);
  const { min, max } = voteLimits(v);
  const weighted = Object.values(v.voteWeights ?? {}).some((w) => w !== 1);
  const rules = v.tieRules ?? [];
  const results = v.resultRules ?? [];
  const variables: [string, string][] = [['', '（保存しない）'], ...sc.variables.filter((x) => !x.perCharacter && x.type === 'number').map((x) => [x.id, x.name] as [string, string])];
  const patchRule = (id: string, fields: Partial<VoteRule>) => set({ resultRules: results.map((r) => r.id === id ? { ...r, ...fields } : r) });
  const eligible = v.eligibleCharacterIds ?? [];
  return <>
    <Field label="投票名" help="台本から <投票:投票名> で開けます。質問文でも指定できます。">
      <TextInput value={v.title} onChange={(title) => set({ title }, 'title')} />
    </Field>
    <Field label="質問"><TextInput value={v.question} onChange={(question) => set({ question }, 'q')} /></Field>
    <Field label="案内文"><TextArea rows={2} value={v.subtitle} onChange={(subtitle) => set({ subtitle }, 'subtitle')} /></Field>
    <div className="grid2">
      <Field label="選択肢">
        <Select value={Array.isArray(v.options) ? 'custom' : v.options}
          onChange={(kind) => set({ options: kind === 'custom' ? [{ id: newId('o'), label: '選択肢1' }] : kind, timeoutOption: undefined })}
          options={[['characters', 'プレイヤーキャラクター全員'], ['custom', '自由に作る'], ['free', '自由回答']]} />
      </Field>
      {v.options !== 'free' && <Field label="並び方"><Select value={v.layout ?? 'horizontal'} onChange={(layout) => set({ layout })} options={[['horizontal', '横'], ['vertical', '縦']]} /></Field>}
    </div>
    {Array.isArray(v.options) && <div className="act-list mb">
      {custom.map((o) => <div key={o.id}>
        <div className="row row-nowrap">
          <TextInput className="grow" value={o.label} onChange={(label) => patchOption(o.id, { label })} />
          <button className="icon-btn" onClick={() => set({ options: custom.filter((x) => x.id !== o.id) })}>✕</button>
        </div>
        <details open={!!o.condition}><summary className="small">出す条件</summary>
          <ConditionEditor allowNone value={o.condition} onChange={(condition) => patchOption(o.id, { condition })} />
        </details>
      </div>)}
      <button className="btn btn-sm" onClick={() => set({ options: [...custom, { id: newId('o'), label: `選択肢${custom.length + 1}` }] })}>＋ 選択肢を追加</button>
    </div>}
    {v.options !== 'free' && !weighted && <div className="grid2">
      <Field label="最低いくつ選ぶ"><NumInput min={1} max={100} value={min} onChange={(n) => set({ minSelections: clamp(n), multiple: Math.max(max, clamp(n)) })} /></Field>
      <Field label="最大いくつ選ぶ"><NumInput min={1} max={100} value={max} onChange={(n) => set({ multiple: clamp(n), minSelections: Math.min(min, clamp(n)) })} /></Field>
    </div>}
    <div className="row mb">
      {v.options === 'characters' && <Toggle checked={v.allowSelf !== false} onChange={(allowSelf) => set({ allowSelf })} label="自分への投票可" />}
      <Toggle checked={v.allowAbstain} onChange={(allowAbstain) => set({ allowAbstain })} label="棄権可" />
    </div>
    <details className="card mb">
      <summary>投票できる人・票の重み</summary>
      <div className="field-help mb">未選択なら全員が投票できます。重みを付けると1人1票になります。重みの設定は参加者には届きません。</div>
      {chars.map((c) => <div className="grid2" key={c.id}>
        <Toggle checked={eligible.includes(c.id)} label={c.name} onChange={() => set({ eligibleCharacterIds: toggleId(eligible, c.id) })} />
        <Select value={String(v.voteWeights?.[c.id] ?? 1)} options={[1, 1.5, 2, 3, 4, 5].map((n) => [String(n), `${n}票`])}
          onChange={(w) => set({ voteWeights: { ...v.voteWeights, [c.id]: Number(w) } })} />
      </div>)}
      <Field label="投票できない人">
        <Select value={v.ineligibleVisibility ?? 'view'} onChange={(ineligibleVisibility) => set({ ineligibleVisibility })} options={[['view', '見るだけ'], ['hidden', '質問と結果を隠す']]} />
      </Field>
    </details>
    <Field label="締め切り（秒）" help="0 で時間制限なし。時間切れでは書きかけの回答も有効なら確定します。">
      <NumInput min={0} max={86400} value={v.deadlineSeconds ?? 0} onChange={(n) => set({ deadlineSeconds: Math.max(0, Math.min(86400, Math.round(n))) })} />
    </Field>
    {v.options !== 'free' && <Field label="時間切れで未投票の人">
      <Select value={v.timeoutOption ?? ''} options={[['', '未投票のまま'], ...options]} onChange={(id) => set({ timeoutOption: id || undefined })} />
    </Field>}
    <div className="mb"><Toggle checked={v.autoAdvance !== false} onChange={(autoAdvance) => set({ autoAdvance })} label="全員の投票で締め切る（オフならGMが操作、GMレスは自動）" /></div>
    <details className="card mb">
      <summary>同票のルール（{rules.length}）</summary>
      <p className="field-help">上から順に適用します。決まらない場合は下の「同票が残ったら」に従います。</p>
      {rules.map((rule, i) => <div className="mb" key={i}>
        <div className="row">
          <strong>{i + 1}</strong>
          <button className="btn btn-sm" disabled={!i} onClick={() => {
            const copy = [...rules];
            [copy[i], copy[i - 1]] = [copy[i - 1], copy[i]];
            set({ tieRules: copy });
          }}>上へ</button>
          <button className="btn btn-sm" onClick={() => set({ tieRules: rules.filter((_, j) => j !== i) })}>削除</button>
        </div>
        <RuleEditor rule={rule} options={options} set={(r) => set({ tieRules: rules.map((x, j) => i === j ? r : x) })} />
      </div>)}
      <button className="btn btn-sm" onClick={() => set({ tieRules: [...rules, { type: 'runoff', maxRounds: 1 }] })}>＋ 同票のルール</button>
    </details>
    <Field label="同票が残ったら">
      <Select value={v.tie} onChange={(tie) => set({ tie })} options={[
        ['gm', 'GMが決める（GMレスならランダム）'], ['random', 'ランダムで決める'], ['none', '決めない（分岐の「どれにも当てはまらない」へ）'],
      ]} />
    </Field>
    <Field label="結果の公開">
      <Select value={v.resultVisibility ?? 'counts'} onChange={(resultVisibility) => set({ resultVisibility })} options={[
        ['counts', '得票数も表示'], ['winner', '結果だけ表示'], ['hidden', '非公開（GMのみ）'],
      ]} />
    </Field>
    {v.resultVisibility !== 'hidden' && <>
      <div className="mb"><Toggle checked={v.showVoters} onChange={(showVoters) => set({ showVoters })} label="結果の後に誰がどこに投票したかを見せる" /></div>
      <Field label="結果のカットイン" help="型の中に {結果} と書くと、選ばれた候補を表示します。">
        <Select value={v.resultCutin ?? ''} onChange={(id) => set({ resultCutin: id || undefined })} options={[
          ['', 'なし'], ...(sc.cutins ?? []).map((c) => [c.id, c.name] as [string, string]),
        ]} />
      </Field>
    </>}
    <details className="card mb">
      <summary>結果を数値に残す</summary>
      <div className="grid2">
        <Field label="候補の番号を保存する変数" help="先頭は1、該当候補なしは0">
          <Select value={v.resultFlagId ?? ''} options={variables} onChange={(id) => set({ resultFlagId: id || undefined })} />
        </Field>
        <Field label="保存する順位"><NumInput value={v.storeRank ?? 1} min={1} max={100} onChange={(n) => set({ storeRank: clamp(n) })} /></Field>
      </div>
      {results.map((rule) => <div key={rule.id} className="card mb">
        <div className="grid2 mb">
          <Select value={rule.mode} options={[['winner', '最多票が'], ['ballot', '投票先が']]} onChange={(mode) => patchRule(rule.id, { mode })} />
          {rule.mode === 'ballot' && <CharSelect playableOnly placeholder="投票した人" value={rule.voterId} onChange={(voterId) => patchRule(rule.id, { voterId })} />}
          {v.options === 'free' ? <TextInput value={rule.choiceId} placeholder="回答" onChange={(choiceId) => patchRule(rule.id, { choiceId })} />
            : <Select value={rule.choiceId} options={[['', '候補'], ...options]} onChange={(choiceId) => patchRule(rule.id, { choiceId })} />}
        </div>
        <div className="grid3">
          <Select value={rule.flagId} options={variables} onChange={(flagId) => patchRule(rule.id, { flagId })} />
          <Select value={rule.operation} options={[['set', '代入'], ['add', '加算'], ['subtract', '減算']]} onChange={(operation) => patchRule(rule.id, { operation })} />
          <NumInput value={rule.value} onChange={(value) => patchRule(rule.id, { value })} />
        </div>
        <button className="btn btn-sm" onClick={() => set({ resultRules: results.filter((r) => r.id !== rule.id) })}>削除</button>
      </div>)}
      <button className="btn btn-sm" onClick={() => set({ resultRules: [...results, { id: newId('vr'), mode: 'winner', choiceId: '', flagId: '', operation: 'add', value: 1 }] })}>＋ 結果ルール</button>
    </details>
  </>;
}

export function VotePhaseEditor({ phase, upd }: { phase: Phase; upd: (fn: (p: Phase) => void, key?: string) => void }) {
  const ed = useEd();
  const ids = phase.voteIds ?? [];
  const votes = ed.sc.votes ?? [];
  return <div style={{ maxWidth: 640 }}>
    <div className="card mb">
      <div className="row mb">
        <strong>このフェーズで行う投票</strong>
        <button className="btn btn-sm" onClick={() => ed.select('votes')}>共通の投票を編集</button>
      </div>
      <div className="mb">
        <Toggle label="このフェーズ専用の投票を最初に行う" checked={!!phase.vote} onChange={(on) => {
          if (!on && !window.confirm('専用の投票設定を削除しますか？')) return;
          upd((p) => { p.vote = on ? newVote() : undefined; });
        }} />
      </div>
      {ids.map((id, i) => <div className="row mb" key={i}>
        <span>{i + (phase.vote ? 2 : 1)}. {votes.find((v) => v.id === id)?.title || id}</span>
        <button className="btn btn-sm" onClick={() => upd((p) => p.voteIds!.splice(i, 1))}>外す</button>
      </div>)}
      <Select value="" onChange={(id) => id && upd((p) => (p.voteIds ??= []).push(id))} options={[
        ['', '＋ 共通の投票を追加'], ...votes.filter((v) => !ids.includes(v.id)).map((v) => [v.id, v.title || v.question] as [string, string]),
      ]} />
      {!phase.vote && !ids.length && <div className="notice mt">投票がありません。</div>}
    </div>
    {phase.vote && <VoteFields v={phase.vote} set={(fields, key) => upd((p) => Object.assign(p.vote!, fields), key && `vote.${key}`)} />}
    <div className="notice mt small">分岐は「次へ・分岐」で「投票の結果」「そのキャラの投票先」「投票の得票数」などを指定します。</div>
  </div>;
}

export function VotesEditor() {
  const ed = useEd();
  const [active, setActive] = useState('');
  const votes = ed.sc.votes ?? [];
  const v = votes.find((x) => x.id === active) ?? votes[0];
  return <div className="ed-page">
    <div className="ed-h1">共通の投票</div>
    <div className="ed-lead">投票フェーズで順に開いたり、台本の途中で使ったりできます。</div>
    <div className="row mb">
      {votes.map((x) => <button key={x.id} className={v === x ? 'btn btn-primary' : 'btn'} onClick={() => setActive(x.id)}>{x.title || x.question}</button>)}
      <button className="btn btn-sm" onClick={() => {
        const id = newId('vote');
        ed.update((d) => (d.votes ??= []).push({ ...newVote(), id, title: `投票${votes.length + 1}` }));
        setActive(id);
      }}>＋ 投票を追加</button>
    </div>
    {v && <div className="card" style={{ maxWidth: 680 }}>
      <VoteFields v={v} set={(fields, key) => ed.update((d) => Object.assign(d.votes!.find((x) => x.id === v.id)!, fields), key ? { coalesce: `vote.${v.id}.${key}` } : undefined)} />
      <button className="btn btn-sm" onClick={() => {
        if (window.confirm('この投票を削除し、各フェーズから外しますか？')) ed.update((d) => {
          d.votes = d.votes!.filter((x) => x.id !== v.id);
          for (const p of d.phases) if (p.voteIds) p.voteIds = p.voteIds.filter((id) => id !== v.id);
        });
      }}>投票を削除</button>
    </div>}
  </div>;
}
