// 処理（Action）・条件（Condition）・次へ（Next）の編集
import type { Action, ActionType, Cmp, Condition, Next, VarValue } from '../../../shared/scenario';
import { useEd } from './context';
import { findVote, voteList } from '../../../shared/voting';
import { phaseScreen } from '../../../shared/board';
import { AssetSelect, CharSelect, CutinSelect, HandoutSelect, ItemSelect, LocationSelect, NumInput, PhaseSelect, Select, TargetSelect, TextArea, TextInput, Toggle, VarSelect } from './fields';

export const ACTION_LABEL: Record<ActionType, string> = {
  move: '場所へ移動（画面とDiscordのボイス）',
  give: '情報・アイテムを渡す',
  reveal: '全体に公開する',
  take: '回収する',
  show: 'ポップアップを表示',
  set: '変数を変える',
  add: '数を足す・引く',
  if: '条件で分ける',
  goto: 'フェーズへ移動',
  next: '次のフェーズへ進む',
  bg: '背景を変える',
  bgm: 'BGMを変える',
  se: '効果音を鳴らす',
  timer: 'タイマー',
  timerPool: '時間プールを変える',
  log: 'ログに書く',
  discord: 'Discordを操作',
  handout: 'HOを配る',
  cutin: 'カットインを出す',
  random: 'ダイス・くじ引き',
};

function defaultAction(t: ActionType): Action {
  switch (t) {
    case 'give':
      return { do: 'give', item: '', to: 'actor' };
    case 'take':
      return { do: 'take', item: '' };
    case 'reveal':
      return { do: 'reveal', item: '' };
    case 'set':
      return { do: 'set', var: '', value: true };
    case 'add':
      return { do: 'add', var: '', value: 1 };
    case 'show':
      return { do: 'show', to: 'actor', title: '', text: '' };
    case 'goto':
      return { do: 'goto', phase: '' };
    case 'next':
      return { do: 'next' };
    case 'bgm':
      return { do: 'bgm', asset: null };
    case 'se':
      return { do: 'se', asset: '' };
    case 'bg':
      return { do: 'bg', asset: null };
    case 'log':
      return { do: 'log', text: '' };
    case 'if':
      return { do: 'if', cond: { op: 'var', var: '', cmp: 'truthy' }, then: [], else: [] };
    case 'timer':
      return { do: 'timer', op: 'start', seconds: 300 };
    case 'timerPool':
      return { do: 'timerPool', pool: '', op: 'add', seconds: 30 };
    case 'discord':
      return { do: 'discord', voice: 'main' };
    case 'move':
      return { do: 'move', location: '', who: 'actor' };
    case 'handout':
      return { do: 'handout', handout: '', to: 'owner' };
    case 'cutin':
      return { do: 'cutin', cutin: '', text: '', to: 'all' };
    case 'random':
      return { do: 'random', var: '', kind: 'dice', sides: 6 };
  }
}

function ValueInput({ varId, value, onChange }: { varId: string; value: VarValue | undefined; onChange: (v: VarValue) => void }) {
  const { sc } = useEd();
  const v = sc.variables.find((x) => x.id === varId);
  if (v?.type === 'flag')
    return <Select value={value ? 'true' : 'false'} onChange={(x) => onChange(x === 'true')} options={[['true', 'オン（はい）'], ['false', 'オフ（いいえ）']]} />;
  if (v?.type === 'number') return <NumInput value={Number(value ?? 0)} onChange={onChange} />;
  return <TextInput value={value == null ? '' : String(value)} onChange={onChange} placeholder="値" />;
}

function CharScope({ varId, value, onChange, allowAll }: { varId: string; value?: string; onChange: (v: string | undefined) => void; allowAll?: boolean }) {
  const { sc } = useEd();
  const v = sc.variables.find((x) => x.id === varId);
  if (!v?.perCharacter) return null;
  const extra: [string, string][] = [['actor', '押した人の値']];
  if (allowAll) extra.push(['all', '全員の値']);
  return <CharSelect value={value ?? 'actor'} onChange={(x) => onChange(x === 'actor' ? undefined : x)} extra={extra} playableOnly />;
}

function ActionFields({ a, onChange }: { a: Action; onChange: (a: Action) => void }) {
  const { sc } = useEd();
  const pools = sc.timerPools ?? [];
  switch (a.do) {
    case 'give':
      return (
        <div className="grid2">
          <ItemSelect value={a.item} onChange={(item) => onChange({ ...a, item })} />
          <TargetSelect value={a.to} onChange={(to) => onChange({ ...a, to })} withPublic />
        </div>
      );
    case 'take':
    case 'reveal':
      return <ItemSelect value={a.item} onChange={(item) => onChange({ ...a, item })} />;
    case 'set':
      return (
        <div className="grid3">
          <VarSelect value={a.var} onChange={(v) => onChange({ ...a, var: v })} />
          <ValueInput varId={a.var} value={a.value} onChange={(value) => onChange({ ...a, value })} />
          <CharScope varId={a.var} value={a.char} onChange={(char) => onChange({ ...a, char })} allowAll />
        </div>
      );
    case 'add':
      return (
        <div className="grid3">
          <VarSelect numberOnly value={a.var} onChange={(v) => onChange({ ...a, var: v })} />
          <NumInput value={a.value} onChange={(value) => onChange({ ...a, value })} />
          <CharScope varId={a.var} value={a.char} onChange={(char) => onChange({ ...a, char })} allowAll />
        </div>
      );
    case 'show':
      return (
        <>
          <div className="grid2">
            <TargetSelect value={a.to} onChange={(to) => onChange({ ...a, to })} withAll />
            <TextInput value={a.title} onChange={(title) => onChange({ ...a, title })} placeholder="タイトル（任意）" />
          </div>
          <TextArea rows={3} value={a.text} onChange={(text) => onChange({ ...a, text })} placeholder="表示する文（**太字** [赤]赤字[/赤] なども使えます）" />
          <div className="grid2">
            <AssetSelect kind="image" value={a.image} onChange={(image) => onChange({ ...a, image })} noneLabel="（画像なし）" />
            <ItemSelect value={a.item} onChange={(item) => onChange({ ...a, item: item || undefined })} />
          </div>
        </>
      );
    case 'goto':
      return <PhaseSelect value={a.phase} onChange={(phase) => onChange({ ...a, phase })} />;
    case 'move':
      return (
        <div className="grid2">
          <LocationSelect value={a.location} onChange={(location) => onChange({ ...a, location })} />
          <CharSelect value={a.who ?? 'actor'} onChange={(who) => onChange({ ...a, who })} extra={[['actor', '押した人（選んだ人）'], ['all', '全員']]} playableOnly />
        </div>
      );
    case 'next':
      return null;
    case 'bgm':
      return <AssetSelect kind="audio" value={a.asset} onChange={(asset) => onChange({ ...a, asset: asset ?? null })} noneLabel="（BGMを止める）" />;
    case 'se':
      return <AssetSelect kind="audio" value={a.asset} onChange={(asset) => onChange({ ...a, asset: asset ?? '' })} noneLabel="（効果音を選ぶ）" />;
    case 'bg':
      return <AssetSelect kind="image" value={a.asset} onChange={(asset) => onChange({ ...a, asset: asset ?? null })} noneLabel="（背景なし）" />;
    case 'log':
      return <TextInput value={a.text} onChange={(text) => onChange({ ...a, text })} placeholder="ログに残す文" />;
    case 'timer':
      return (
        <div className="grid2">
          <Select value={a.op} onChange={(op) => onChange({ ...a, op })} options={[['start', '開始（秒）'], ['add', '延長（秒・マイナスで短縮）'], ['stop', '止める']]} />
          {a.op !== 'stop' && <NumInput value={a.seconds} onChange={(seconds) => onChange({ ...a, seconds })} />}
        </div>
      );
    case 'timerPool':
      return (
        <div className="grid3">
          <Select value={a.pool} onChange={(pool) => onChange({ ...a, pool })} options={[[ '', '時間プールを選択' ], ...pools.map((p) => [p.id, p.name] as [string, string])]} />
          <Select value={a.op} onChange={(op) => onChange({ ...a, op })} options={[[ 'add', '増減（秒）' ], [ 'set', '残りを指定（秒）' ]]} />
          <NumInput min={-604800} max={604800} value={a.seconds} onChange={(seconds) => onChange({ ...a, seconds: Math.max(-604800, Math.min(seconds, 604800)) })} />
        </div>
      );
    case 'discord':
      return (
        <>
          <div className="grid2">
            <Select
              value={a.voice ?? 'keep'}
              onChange={(voice) => onChange({ ...a, voice })}
              options={[['keep', 'ボイス：そのまま'], ['main', 'ボイス：全員を全体へ'], ['private', 'ボイス：キャラ別の個室へ']]}
            />
            <Select value={a.mute ?? 'keep'} onChange={(mute) => onChange({ ...a, mute })} options={[['keep', 'ミュート：そのまま'], ['all', 'ミュート：全員'], ['none', 'ミュート：解除']]} />
          </div>
          <TextInput value={a.message} onChange={(message) => onChange({ ...a, message: message || undefined })} placeholder="進行チャンネルに投稿する文（任意）" />
        </>
      );
    case 'handout':
      return (
        <div className="grid2">
          <HandoutSelect value={a.handout} onChange={(handout) => onChange({ ...a, handout })} />
          <CharSelect value={a.to ?? 'owner'} onChange={(to) => onChange({ ...a, to })} extra={[['owner', 'HOの持ち主（いなければ全員）'], ['all', '全員'], ['actor', '押した人（選んだ人）']]} playableOnly />
        </div>
      );
    case 'cutin': {
      const tpl = sc.cutins?.find(t => t.id===a.cutin);
      const canSetImage = tpl?.style==='layers' ? tpl.layers?.some(p => p.kind==='image' && !p.image) : !tpl?.image;
      return (
        <>
          <div className="grid2">
            <CutinSelect value={a.cutin} onChange={(cutin) => onChange({ ...a, cutin: cutin || undefined })} />
            <TargetSelect value={a.to ?? 'all'} onChange={(to) => onChange({ ...a, to })} withAll />
          </div>
          <TextInput value={a.text} onChange={(text) => onChange({ ...a, text: text || undefined })} placeholder="出す文字（型の {文字} {セリフ} に入ります）" />
          {canSetImage && <AssetSelect kind="image" value={a.image} onChange={(image) => onChange({ ...a, image })} noneLabel={tpl?.image ? '（型の標準画像）':'（画像なし）'} />}
        </>
      );
    }
    case 'random':
      return (
        <>
          <div className="grid3">
            <Select value={a.kind} onChange={(kind) => onChange(kind === 'dice' ? { ...a, kind, sides: a.sides ?? 6, items: undefined } : { ...a, kind, sides: undefined, items: a.items ?? ['当たり', 'はずれ'] })} options={[['dice', 'ダイス'], ['lottery', 'くじ引き']]} />
            {a.kind === 'dice' ? <NumInput value={a.sides ?? 6} min={2} max={1000} onChange={(sides) => onChange({ ...a, sides })} /> : <span className="small faint">くじは1行に1つ</span>}
            <VarSelect value={a.var} onChange={(v) => onChange({ ...a, var: v })} />
          </div>
          {a.kind === 'lottery' && <TextArea rows={3} value={(a.items ?? []).join('\n')} onChange={(t) => onChange({ ...a, items: t.split('\n').map((x) => x.trim()).filter(Boolean) })} placeholder="当たり&#10;はずれ" />}
          <CharScope varId={a.var} value={a.char} onChange={(char) => onChange({ ...a, char })} allowAll />
          <Toggle checked={a.show !== false} onChange={(v) => onChange({ ...a, show: v ? undefined : false })} label="結果を全員に見せる" />
        </>
      );
    case 'if':
      return (
        <>
          <ConditionEditor value={a.cond} onChange={(cond) => onChange({ ...a, cond: cond ?? { op: 'var', var: '', cmp: 'truthy' } })} />
          <div className="act-nested">
            <div className="mini-label">満たす時</div>
            <ActionsEditor value={a.then} onChange={(then) => onChange({ ...a, then })} />
          </div>
          <div className="act-nested">
            <div className="mini-label">満たさない時</div>
            <ActionsEditor value={a.else ?? []} onChange={(els) => onChange({ ...a, else: els })} />
          </div>
        </>
      );
  }
}

export function ActionsEditor({ value, onChange, emptyText }: { value: Action[] | undefined; onChange: (v: Action[]) => void; emptyText?: string }) {
  const list = value ?? [];
  const set = (i: number, a: Action) => onChange(list.map((x, j) => (j === i ? a : x)));
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  return (
    <div className="act-list">
      {list.length === 0 && emptyText && <div className="small faint">{emptyText}</div>}
      {list.map((a, i) => (
        <div key={i} className="act-row">
          <div className="act-row-head">
            <span className="small faint">{i + 1}</span>
            <select className="select select-sm grow" value={a.do} onChange={(e) => set(i, defaultAction(e.target.value as ActionType))}>
              {(Object.keys(ACTION_LABEL) as ActionType[]).map((t) => (
                <option key={t} value={t}>
                  {ACTION_LABEL[t]}
                </option>
              ))}
            </select>
            <button className="icon-btn" title="上へ" onClick={() => move(i, -1)}>
              ↑
            </button>
            <button className="icon-btn" title="下へ" onClick={() => move(i, 1)}>
              ↓
            </button>
            <button className="icon-btn" title="削除" onClick={() => onChange(list.filter((_, j) => j !== i))}>
              ✕
            </button>
          </div>
          <div className="act-fields">
            <ActionFields a={a} onChange={(na) => set(i, na)} />
          </div>
        </div>
      ))}
      <select
        className="select select-sm"
        value=""
        onChange={(e) => {
          if (e.target.value) onChange([...list, defaultAction(e.target.value as ActionType)]);
        }}
      >
        <option value="">＋ 処理を追加…</option>
        {(Object.keys(ACTION_LABEL) as ActionType[]).map((t) => (
          <option key={t} value={t}>
            {ACTION_LABEL[t]}
          </option>
        ))}
      </select>
    </div>
  );
}

// ---------------------------------------------------------------- 条件
type CondOp = Condition['op'] | 'none';
const COND_LABEL: Record<CondOp, string> = {
  none: '条件なし（いつでも）',
  var: '変数・フラグ',
  has: '情報・アイテムを持っている',
  vote: '投票の結果',
  voteCount: '投票の得票数',
  voteOutcome: '投票の決着',
  clicked: 'ボタンが押された',
  visited: 'フェーズを通った',
  at: 'その場所にいる',
  ballot: 'そのキャラの投票先',
  mode: 'GMがいる・いない',
  char: '見ている人（押した人）がそのキャラ',
  hasHo: 'HOを受け取っている',
  and: 'すべて満たす',
  or: 'どれかを満たす',
  not: '〜ではない',
};
const CMP_LABEL: [Cmp, string][] = [
  ['truthy', 'がオン（0や空でない）'],
  ['falsy', 'がオフ（0や空）'],
  ['==', 'が次と同じ'],
  ['!=', 'が次と違う'],
  ['>=', 'が次以上'],
  ['>', 'が次より大きい'],
  ['<=', 'が次以下'],
  ['<', 'が次より小さい'],
];

function defaultCond(op: Condition['op']): Condition {
  switch (op) {
    case 'var':
      return { op: 'var', var: '', cmp: 'truthy' };
    case 'has':
      return { op: 'has', item: '', char: 'any' };
    case 'vote':
      return { op: 'vote', phase: '', option: '' };
    case 'voteCount':
      return { op: 'voteCount', phase: '', option: '', cmp: '>=', value: 1 };
    case 'voteOutcome':
      return { op: 'voteOutcome', phase: '', decided: true };
    case 'clicked':
      return { op: 'clicked', element: '', char: 'any' };
    case 'visited':
      return { op: 'visited', phase: '' };
    case 'at':
      return { op: 'at', location: '', char: 'actor' };
    case 'ballot':
      return { op: 'ballot', phase: '', char: '', option: '' };
    case 'mode':
      return { op: 'mode', mode: 'gm' };
    case 'char':
      return { op: 'char', char: '' };
    case 'hasHo':
      return { op: 'hasHo', handout: '', char: 'actor' };
    case 'and':
      return { op: 'and', conds: [] };
    case 'or':
      return { op: 'or', conds: [] };
    case 'not':
      return { op: 'not', cond: { op: 'var', var: '', cmp: 'truthy' } };
  }
}

function VoteSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { sc } = useEd();
  return <Select value={value} onChange={onChange} options={[['', '（投票）'], ...voteList(sc).map((v) => [v.id, v.name] as [string, string])]} />;
}

function VoteOptionSelect({ phaseId, value, onChange }: { phaseId: string; value: string; onChange: (v: string) => void }) {
  const { sc } = useEd();
  const ph = findVote(sc, phaseId);
  if (!ph?.vote) return <span className="small faint">投票を選んでください</span>;
  if (ph.vote.options === 'free') return <TextInput value={value} onChange={onChange} placeholder="回答" />;
  if (ph.vote.options === 'characters') return <CharSelect value={value} onChange={onChange} playableOnly placeholder="（選択肢）" />;
  return <Select value={value} onChange={onChange} options={[['', '（選択肢）'], ...ph.vote.options.map((o) => [o.id, o.label] as [string, string])]} />;
}

function ElementRefSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { sc } = useEd();
  return (
    <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">（ボタンを選ぶ）</option>
      {sc.phases.flatMap((p) =>
        (phaseScreen(sc,p).screen?.elements ?? []).map((el) => (
          <option key={`${p.id}:${el.id}`} value={el.id}>
            {p.name} ／ {el.name || el.label || el.id}
          </option>
        )),
      )}
    </select>
  );
}

export function ConditionEditor({ value, onChange, allowNone }: { value: Condition | null | undefined; onChange: (c: Condition | null) => void; allowNone?: boolean }) {
  const op: CondOp = value ? value.op : 'none';
  const ops = (Object.keys(COND_LABEL) as CondOp[]).filter((o) => allowNone || o !== 'none');
  return (
    <div className="cond-box">
      <select className="select select-sm" value={op} onChange={(e) => onChange(e.target.value === 'none' ? null : defaultCond(e.target.value as Condition['op']))}>
        {ops.map((o) => (
          <option key={o} value={o}>
            {COND_LABEL[o]}
          </option>
        ))}
      </select>
      {value?.op === 'var' && (
        <>
          <div className="grid2">
            <VarSelect value={value.var} onChange={(v) => onChange({ ...value, var: v })} />
            <Select value={value.cmp ?? 'truthy'} onChange={(cmp) => onChange({ ...value, cmp })} options={CMP_LABEL} />
          </div>
          {value.cmp && value.cmp !== 'truthy' && value.cmp !== 'falsy' && <ValueInput varId={value.var} value={value.value} onChange={(v) => onChange({ ...value, value: v })} />}
          <CharScope varId={value.var} value={value.char} onChange={(char) => onChange({ ...value, char })} />
        </>
      )}
      {value?.op === 'has' && (
        <div className="grid2">
          <ItemSelect value={value.item} onChange={(item) => onChange({ ...value, item })} />
          <CharSelect value={value.char ?? 'any'} onChange={(char) => onChange({ ...value, char })} extra={[['any', '誰かが持っている（公開も含む）'], ['actor', '押した人が持っている']]} playableOnly />
        </div>
      )}
      {(value?.op === 'vote' || value?.op === 'voteCount') && (
        <div className="grid2">
          <VoteSelect value={value.phase} onChange={(phase) => onChange({ ...value, phase, option: '' })} />
          <VoteOptionSelect phaseId={value.phase} value={value.option} onChange={(option) => onChange({ ...value, option })} />
          {value.op === 'vote' ? (
            <label className="row">順位 <NumInput min={1} value={value.rank ?? 1} onChange={(rank) => onChange({ ...value, rank: Math.max(1, Math.round(rank)) })} /></label>
          ) : (
            <>
              <Select options={CMP_LABEL.slice(2)} value={value.cmp} onChange={(cmp) => onChange({ ...value, cmp })} />
              <NumInput value={value.value} step={0.5} onChange={(n) => onChange({ ...value, value: n })} />
            </>
          )}
        </div>
      )}
      {value?.op === 'voteOutcome' && (
        <div className="grid2">
          <VoteSelect value={value.phase} onChange={(phase) => onChange({ ...value, phase })} />
          <Select value={value.decided ? 'yes' : 'no'} options={[['yes', '決まった'], ['no', '決まらなかった']]} onChange={(v) => onChange({ ...value, decided: v === 'yes' })} />
        </div>
      )}
      {value?.op === 'clicked' && (
        <div className="grid2">
          <ElementRefSelect value={value.element} onChange={(element) => onChange({ ...value, element })} />
          <Select value={value.char === 'actor' ? 'actor' : 'any'} onChange={(char) => onChange({ ...value, char })} options={[['any', '誰かが押した'], ['actor', 'その人自身が押した']]} />
        </div>
      )}
      {value?.op === 'visited' && <PhaseSelect value={value.phase} onChange={(phase) => onChange({ ...value, phase })} />}
      {value?.op === 'at' && (
        <div className="grid2">
          <LocationSelect value={value.location} onChange={(location) => onChange({ ...value, location })} />
          <CharSelect value={value.char ?? 'actor'} onChange={(char) => onChange({ ...value, char })} extra={[['actor', '押した人が']]} playableOnly />
        </div>
      )}
      {value?.op === 'ballot' && (
        <div className="grid3">
          <VoteSelect value={value.phase} onChange={(phase) => onChange({ ...value, phase, option: '' })} />
          <CharSelect value={value.char} onChange={(char) => onChange({ ...value, char })} playableOnly placeholder="（投票した人）" />
          <VoteOptionSelect phaseId={value.phase} value={value.option} onChange={(option) => onChange({ ...value, option })} />
        </div>
      )}
      {value?.op === 'mode' && <Select value={value.mode} onChange={(mode) => onChange({ ...value, mode })} options={[['gm', 'GMがいる部屋'], ['gmless', 'GMがいない部屋（GMレス）']]} />}
      {value?.op === 'char' && <CharSelect value={value.char} onChange={(char) => onChange({ ...value, char })} playableOnly placeholder="（キャラを選ぶ）" />}
      {value?.op === 'hasHo' && (
        <div className="grid2">
          <HandoutSelect value={value.handout} onChange={(handout) => onChange({ ...value, handout })} />
          <CharSelect value={value.char ?? 'actor'} onChange={(char) => onChange({ ...value, char })} extra={[['actor', '押した人（見ている人）が'], ['any', '誰かが']]} playableOnly />
        </div>
      )}
      {(value?.op === 'and' || value?.op === 'or') && (
        <div className="act-nested">
          {value.conds.map((c, i) => (
            <div key={i} className="row row-nowrap" style={{ alignItems: 'flex-start', marginBottom: 6 }}>
              <div className="grow">
                <ConditionEditor value={c} onChange={(nc) => onChange({ ...value, conds: value.conds.map((x, j) => (j === i ? (nc ?? defaultCond('var')) : x)) })} />
              </div>
              <button className="icon-btn" onClick={() => onChange({ ...value, conds: value.conds.filter((_, j) => j !== i) })}>
                ✕
              </button>
            </div>
          ))}
          <button className="btn btn-sm" onClick={() => onChange({ ...value, conds: [...value.conds, defaultCond('var')] })}>
            ＋ 条件を追加
          </button>
        </div>
      )}
      {value?.op === 'not' && (
        <div className="act-nested">
          <ConditionEditor value={value.cond} onChange={(c) => onChange({ ...value, cond: c ?? defaultCond('var') })} />
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 次へ・分岐
export function NextEditor({ value, onChange }: { value: Next; onChange: (n: Next) => void }) {
  return (
    <div>
      <Select
        value={value.type}
        onChange={(t) =>
          onChange(t === 'next' ? { type: 'next' } : t === 'goto' ? { type: 'goto', phase: '' } : t === 'end' ? { type: 'end' } : { type: 'branch', branches: [], else: '' })
        }
        options={[
          ['next', '一つ下のフェーズへ'],
          ['goto', '指定したフェーズへ'],
          ['branch', '条件で分岐する'],
          ['end', 'ゲーム終了'],
        ]}
      />
      {value.type === 'goto' && (
        <div className="mt">
          <PhaseSelect value={value.phase} onChange={(phase) => onChange({ ...value, phase })} />
        </div>
      )}
      {value.type === 'branch' && (
        <div className="mt">
          {value.branches.map((b, i) => (
            <div key={i} className="act-row mb">
              <div className="act-row-head">
                <b className="small">分岐 {i + 1}</b>
                <span className="spacer" />
                <button className="icon-btn" onClick={() => onChange({ ...value, branches: value.branches.filter((_, j) => j !== i) })}>
                  ✕
                </button>
              </div>
              <div className="act-fields">
                <div className="mini-label">この条件を満たしたら</div>
                <ConditionEditor value={b.cond} onChange={(cond) => onChange({ ...value, branches: value.branches.map((x, j) => (j === i ? { ...x, cond: cond ?? defaultCond('var') } : x)) })} />
                <div className="mini-label">このフェーズへ</div>
                <PhaseSelect value={b.phase} onChange={(phase) => onChange({ ...value, branches: value.branches.map((x, j) => (j === i ? { ...x, phase } : x)) })} />
              </div>
            </div>
          ))}
          <button className="btn btn-sm mb" onClick={() => onChange({ ...value, branches: [...value.branches, { cond: defaultCond('vote'), phase: '' }] })}>
            ＋ 分岐を追加
          </button>
          <div className="mini-label">どれにも当てはまらない時</div>
          <PhaseSelect value={value.else} onChange={(e) => onChange({ ...value, else: e })} />
        </div>
      )}
    </div>
  );
}
