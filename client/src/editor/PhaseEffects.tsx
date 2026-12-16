import type { ConfirmBy, Phase, TimerPool } from '../../../shared/scenario';
import { newId, SCENE_MARKS, formatSeconds } from '../../../shared/scenario';
import { ActionsEditor } from './ActionsEditor';
import { useEd } from './context';
import { AssetSelect, CharSelect, Field, NumInput, Select, TextArea, TextInput, Toggle } from './fields';

type Props = { phase: Phase; upd: (change: (p: Phase) => void, key?: string) => void };
const confirmBy: [ConfirmBy, string][] = [['all', 'プレイヤー全員'], ['gm', 'GM（いなければホスト）'], ['auto', 'GMがいればGM、いなければ全員']];

export function PhaseEffects({ phase: ph, upd }: Props) {
  const { sc } = useEd();
  const chapter = ph.chapterTitle;
  const flow = ph.progressFlow ?? {};
  const updateFlow = (v: Phase['progressFlow'], key?: string) => upd((p) => (p.progressFlow = { ...p.progressFlow, ...v }), key);
  const markKeys = Object.keys(SCENE_MARKS) as (keyof typeof SCENE_MARKS)[];
  return (
    <div style={{ maxWidth: 760 }}>
      <div className="side-h">場面の案内</div>
      <Field label="このPCが未配役なら場面を飛ばす" help="開始時と終了時の処理も行いません。一時的に接続が切れているだけなら、そのまま進行します。">
        <CharSelect playableOnly placeholder="飛ばさない" value={ph.skipIfUnassigned} onChange={v => upd(p => { p.skipIfUnassigned=v || undefined; })}/>
      </Field>
      <Field label="開始時の案内" help="最初の5秒間だけ表示します。開始前の確認を使うと、確認画面に表示します。">
        <TextArea rows={2} value={ph.startInstruction} onChange={(v) => upd((p) => (p.startInstruction = v || undefined), 'intro')} />
      </Field>
      <div className="grid2">
        <Field label="上部に表示する文"><TextInput value={ph.progressLabel} onChange={(v) => upd((p) => (p.progressLabel = v || undefined), 'progressLabel')} /></Field>
        <Field label="左上の印">
          <Select value={ph.sceneMark ?? ''} onChange={(v) => upd((p) => (p.sceneMark = v || undefined))}
            options={[[ '', 'なし' ], ...markKeys.map((k): [typeof k, string] => [k, SCENE_MARKS[k]])]} />
        </Field>
        <Field label="開始時のカットイン" help="「{文字}」にはフェーズ名が入ります。">
          <Select value={ph.startCutin ?? ''} onChange={(v) => upd((p) => (p.startCutin = v || undefined))}
            options={[[ '', 'なし' ], ...(sc.cutins ?? []).map((c): [string, string] => [c.id, c.name])]} />
        </Field>
        <Field label="場面転換"><Toggle label="暗転から明るくする" checked={flow.fade} onChange={(fade) => updateFlow({ fade })} /></Field>
      </div>
      <Field>
        <Toggle label="初めて入ったときだけ章タイトルを出す" checked={!!chapter} onChange={(v) => upd((p) => (p.chapterTitle = v ? { seconds: 3 } : undefined))} />
      </Field>
      {chapter && (
        <div className="grid2">
          <Field label="上の小さな文字"><TextInput value={chapter.label} maxLength={40} placeholder="第一章" onChange={(v) => upd((p) => (p.chapterTitle!.label = v), 'chapterLabel')} /></Field>
          <Field label="章タイトル"><TextInput value={chapter.title} maxLength={80} placeholder={ph.name} onChange={(v) => upd((p) => (p.chapterTitle!.title = v), 'chapterTitle')} /></Field>
          <Field label="背景画像"><AssetSelect kind="image" value={chapter.imageRef} onChange={(v) => upd((p) => (p.chapterTitle!.imageRef = v))} /></Field>
          <Field label="ボイス"><AssetSelect kind="audio" value={chapter.voiceRef} onChange={(v) => upd((p) => (p.chapterTitle!.voiceRef = v))} /></Field>
          <Field label="表示時間（1〜30秒）"><NumInput value={chapter.seconds ?? 3} min={1} max={30} onChange={(v) => upd((p) => (p.chapterTitle!.seconds = Math.min(30, Math.max(1, v))), 'chapterSec')} /></Field>
          <Toggle label="GMがいるときはGMの確認を待つ" checked={chapter.holdForGm} onChange={(v) => upd((p) => (p.chapterTitle!.holdForGm = v))} />
        </div>
      )}
      <div className="side-h mt">進行と確認</div>
      <Field><Toggle label="開始前に確認する" checked={flow.startGate} onChange={(startGate) => updateFlow({ startGate })} /></Field>
      {flow.startGate && (
        <>
          <Field label="確認画面の文"><TextArea rows={2} value={flow.startText} placeholder={ph.startInstruction || ph.name} onChange={(startText) => updateFlow({ startText }, 'startText')} /></Field>
          <div className="grid2">
            <Field label="確認する人"><Select value={ph.introCloseBy ?? 'all'} options={confirmBy} onChange={(v) => upd((p) => (p.introCloseBy = v))} /></Field>
            <Field label="ボタンの文字"><TextInput value={flow.startLabel} placeholder="OK" onChange={(startLabel) => updateFlow({ startLabel }, 'startLabel')} /></Field>
          </div>
        </>
      )}
      <Field><Toggle label="終了時にプレイヤー全員の確認を待つ" checked={flow.endGate} onChange={(endGate) => updateFlow({ endGate })} /></Field>
      {flow.endGate && (
        <div className="grid2">
          <Field label="確認画面の文"><TextArea rows={2} value={flow.endText} placeholder="次の場面に進みます。" onChange={(endText) => updateFlow({ endText }, 'endText')} /></Field>
          <Field label="ボタンの文字"><TextInput value={flow.endLabel} placeholder="確認しました" onChange={(endLabel) => updateFlow({ endLabel }, 'endLabel')} /></Field>
        </div>
      )}
      <div className="grid2">
        <Field label="GMの進行ボタン"><TextInput value={ph.gmNextLabel} maxLength={40} placeholder="次のフェーズへ" onChange={(v) => upd((p) => (p.gmNextLabel = v || undefined), 'gmLabel')} /></Field>
        <Toggle label="GMがいるときは自動進行を止める" checked={flow.gmOnly} onChange={(gmOnly) => updateFlow({ gmOnly })} />
      </div>
      <div className="side-h mt">音と背景</div>
      <div className="grid2">
        <Field label="開始SE"><AssetSelect kind="audio" value={ph.seId} onChange={(v) => upd((p) => (p.seId = v))} /></Field>
        <Field label="終了SE"><AssetSelect kind="audio" value={ph.endSeId} onChange={(v) => upd((p) => (p.endSeId = v))} /></Field>
        <Toggle label="終了時にBGMを止める" checked={ph.stopBgmOnExit} onChange={(v) => upd((p) => (p.stopBgmOnExit = v))} />
        <Toggle label="直前の背景を引き継ぐ" checked={ph.inheritPreviousBackground} onChange={(v) => upd((p) => (p.inheritPreviousBackground = v))} />
        <Field label="背景の表示方法"><Select value={ph.backgroundFit ?? 'cover'} options={[[ 'cover', '画面を覆う' ], [ 'contain', '画像全体を見せる' ]]} onChange={(v) => upd((p) => (p.backgroundFit = v))} /></Field>
        <Field label="拡大率（20〜300%）"><NumInput value={ph.backgroundScale ?? 100} min={20} max={300} onChange={(v) => upd((p) => (p.backgroundScale = Math.min(300, Math.max(20, v))), 'bgSize')} /></Field>
        {(['backgroundX', 'backgroundY'] as const).map((k) => (
          <Field key={k} label={k === 'backgroundX' ? 'X位置（%）' : 'Y位置（%）'}><NumInput value={ph[k] ?? 50} min={0} max={100} onChange={(v) => upd((p) => (p[k] = Math.min(100, Math.max(0, v))), k)} /></Field>
        ))}
      </div>
    </div>
  );
}

export function PhaseTimers({ phase: ph, upd }: Props) {
  const ed = useEd();
  const pools = ed.sc.timerPools ?? [];
  const editPool = (i: number, change: (p: TimerPool) => void, key?: string) =>
    ed.update((d) => change(d.timerPools![i]), key ? { coalesce: `pool.${i}.${key}` } : undefined);
  return (
    <div style={{ maxWidth: 760 }}>
      <Field label="このフェーズで使うタイマー" help="時間プールは同じプールを選んだフェーズで残り時間を共有します。残りが0のフェーズは飛ばします。">
        <Select value={ph.timerPoolId ?? ''} onChange={(v) => upd((p) => (p.timerPoolId = v || undefined))}
          options={[[ '', '通常のタイマー（上で指定）' ], ...pools.map((p): [string, string] => [p.id, `${p.name}（初期値 ${formatSeconds(p.initialSeconds)}）`])]} />
      </Field>
      <Field><Toggle label="準備を確認してからタイマーを開始" checked={ph.timerStartsAfterReady} onChange={(v) => upd((p) => (p.timerStartsAfterReady = v))} /></Field>
      {ph.timerStartsAfterReady && <Field label="確認する人"><Select value={ph.timerStartBy ?? 'all'} options={confirmBy} onChange={(v) => upd((p) => (p.timerStartBy = v))} /></Field>}
      {ph.advance !== 'timer' && <Field><Toggle label="時間切れでも自動で次へ進む" checked={ph.autoAdvanceOnTimeout} onChange={(v) => upd((p) => (p.autoAdvanceOnTimeout = v))} /></Field>}
      <div className="side-h mt">シナリオ全体の時間プール</div>
      <p className="small muted">台本に &lt;時間プール:調査時間+30&gt; と書くと、調査時間を30秒延長できます。</p>
      {pools.map((pool, i) => (
        <details key={pool.id} className="act-row mb">
          <summary>{pool.name}　{formatSeconds(pool.initialSeconds)}　{ph.timerPoolId === pool.id && '（このフェーズで使用中）'}</summary>
          <div className="act-fields">
            <div className="grid2">
              <Field label="名前"><TextInput value={pool.name} onChange={(v) => editPool(i, (p) => (p.name = v), 'name')} /></Field>
              <Field label="最初の秒数（0〜604800）"><NumInput value={pool.initialSeconds} min={0} max={604800} onChange={(v) => editPool(i, (p) => (p.initialSeconds = Math.max(0, Math.min(Math.round(v), 604800))), 'sec')} /></Field>
              <Field label="プレイヤーに残り時間を表示">
                <Select value={pool.display ?? 'always'} onChange={(v) => editPool(i, (p) => (p.display = v))} options={[[ 'always', '使用中は表示' ], [ 'present', '推理発表の印があるときだけ' ], [ 'hidden', '隠す' ]]} />
              </Field>
              <Field label="時間切れの音"><AssetSelect kind="audio" value={pool.expirySe} onChange={(v) => editPool(i, (p) => (p.expirySe = v))} /></Field>
            </div>
            <Field label="時間切れ時の処理"><ActionsEditor value={pool.expiryEffects} onChange={(v) => editPool(i, (p) => (p.expiryEffects = v))} /></Field>
            <button className="btn btn-sm" onClick={() => {
              if (confirm(`「${pool.name}」を削除しますか？ 使用中のフェーズは通常のタイマーに戻ります。`)) ed.update((d) => {
                d.timerPools!.splice(i, 1);
                for (const phase of d.phases) if (phase.timerPoolId === pool.id) delete phase.timerPoolId;
              });
            }}>このプールを削除</button>
          </div>
        </details>
      ))}
      <button className="btn btn-sm" onClick={() => ed.update((d) => {
        const id = newId('pool');
        (d.timerPools ??= []).push({ id, name: `時間プール${pools.length + 1}`, initialSeconds: ph.timer || 600 });
        d.phases.find((p) => p.id === ph.id)!.timerPoolId = id;
      })}>＋ 時間プールを作ってこのフェーズで使う</button>
    </div>
  );
}
