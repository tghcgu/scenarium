// フェーズの編集
import { useState } from 'react';
import type { AdvanceMode, ExploreConfig, Phase, PhaseKind } from '../../../shared/scenario';
import { VotePhaseEditor } from './VoteEditor';
import { phaseScreen } from '../../../shared/board';
import { GameSettings } from './GameSettings';
import { DocumentSettings } from './DocumentSettings';
import { ADVANCE_LABEL, formatSeconds, newId, PHASE_KIND_LABEL, PHASE_KIND_TAG } from '../../../shared/scenario';
import { parseDuration } from '../../../shared/script';
import { cx } from '../lib/util';
import { RichText } from '../ui/RichText';
import { ActionsEditor, ConditionEditor, NextEditor } from './ActionsEditor';
import { useEd } from './context';
import { AssetSelect, Field, NumInput, Select, TextArea, TextInput, Toggle, CharSelect } from './fields';
import { ScreenEditor } from './ScreenEditor';
import { ScriptEditor } from './ScriptEditor';
import { PhaseEffects, PhaseTimers } from './PhaseEffects';

type Tab = 'content' | 'screen' | 'explore' | 'vote' | 'next' | 'actions' | 'discord' | 'guide' | 'effects' | 'timers';

function TimerInput({ value, onChange }: { value?: number; onChange: (v: number | undefined) => void }) {
  const [text, setText] = useState(value ? formatSeconds(value) : '');
  return (
    <input
      className="input"
      value={text}
      placeholder="なし（例 5:00 / 10分）"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        if (!text.trim()) return onChange(undefined);
        const s = parseDuration(text);
        if (s != null) {
          onChange(s || undefined);
          setText(s ? formatSeconds(s) : '');
        } else setText(value ? formatSeconds(value) : '');
      }}
    />
  );
}

function ExploreSettings({ phase, upd }: { phase: Phase; upd: (fn: (p: Phase) => void, key?: string) => void }) {
  const ed = useEd();
  const locs = ed.sc.locations ?? [];
  const ex: ExploreConfig = phase.explore ?? { locations: [], menu: false, showOthers: true };
  const set = (fn: (e: ExploreConfig) => void) =>
    upd((p) => {
      p.explore ??= { locations: [], menu: false, showOthers: true };
      fn(p.explore);
    });
  return (
    <div style={{ maxWidth: 720 }}>
      <div className="ed-lead">
        このフェーズでは、プレイヤーが場所（部屋）を行き来できます。場所の画面にあるボタンや透明パネルに「場所へ移動」を付けると、押した人の画面が切り替わり、Discordのボイスチャンネルも自動で移動します。
      </div>
      {!locs.length && (
        <div className="notice notice-warn mb">
          場所がまだありません。{' '}
          <button className="btn btn-sm" onClick={() => ed.select('locs')}>
            場所を作る
          </button>
        </div>
      )}
      <Field label="行ける場所（何もチェックしなければ、すべての場所）">
        <div className="row">
          {locs.map((l) => (
            <label key={l.id} className="check small">
              <input
                type="checkbox"
                checked={ex.locations.includes(l.id)}
                onChange={(e) => set((x) => (x.locations = e.target.checked ? [...x.locations, l.id] : x.locations.filter((id) => id !== l.id)))}
              />
              {l.name}
            </label>
          ))}
        </div>
      </Field>
      <Field label="始まった時に全員がいる場所">
        <Select
          value={ex.start ?? ''}
          onChange={(v) => set((x) => (x.start = v || undefined))}
          options={[['', '（前のまま。初めてなら最初の場所）'], ...locs.map((l) => [l.id, l.name] as [string, string])]}
        />
      </Field>
      <Toggle checked={ex.menu} onChange={(v) => set((x) => (x.menu = v))} label="移動メニューも出す（画面のボタンだけで移動させるならオフのまま）" />
      <br />
      <Toggle checked={ex.showOthers} onChange={(v) => set((x) => (x.showOthers = v))} label="誰がどの場所にいるかを見せる" />
      <div className="mt">
        <button className="btn btn-sm" onClick={() => ed.select('locs')}>
          場所と、その画面（ボタンの配置）を編集する →
        </button>
      </div>
    </div>
  );
}

function BodyEditor({ phase, upd }: { phase: Phase; upd: (fn: (p: Phase) => void, key?: string) => void }) {
  const ed = useEd();
  const [preview, setPreview] = useState(false);
  const help: Record<Exclude<PhaseKind, 'script'>, string> = {
    charSelect: 'キャラクター選択の画面に表示される説明',
    handout: 'HO読み込み画面の上に表示される説明（HOの本文はキャラクター設定で書きます）',
    board: '盤面の下に小さく表示される説明',
    explore: '探索の始めに画面の下に小さく表示される説明',
    vote: '（投票フェーズでは使いません）',
    free: '議論・待機の画面に表示される文章（ルール説明など）',
  };
  return (
    <div>
      <div className="row mb">
        <span className="small muted">{phase.kind !== 'script' && help[phase.kind]}</span>
        <span className="spacer" />
        <Toggle checked={preview} onChange={setPreview} label={<span className="small">プレビュー</span>} />
      </div>
      {preview ? (
        <div className="doc-box">
          <RichText text={phase.body} resolve={(r) => ed.assetUrl(r)} />
        </div>
      ) : (
        <TextArea rows={10} value={phase.body} onChange={(v) => upd((p) => (p.body = v), 'body')} placeholder="**太字** [赤]赤字[/赤] ｜漢字《かんじ》 ![](素材名) などが使えます" />
      )}
    </div>
  );
}

export function PhaseEditor({ phaseId }: { phaseId: string }) {
  const ed = useEd();
  const idx = ed.sc.phases.findIndex((p) => p.id === phaseId);
  const phase = ed.sc.phases[idx];
  const [tab, setTab] = useState<Tab>('content');
  if (!phase) return <div className="ed-page empty">フェーズが見つかりません</div>;

  const upd = (fn: (p: Phase) => void, key?: string) => ed.update((d) => fn(d.phases[idx]), key ? { coalesce: `phase.${phase.id}.${key}` } : undefined);
  const { board, screen } = phaseScreen(ed.sc,phase);

  const tabs: [Tab, string][] = [
    ['content', phase.kind === 'script' ? '台本' : '本文'],
    phase.kind === 'explore'
      ? ['explore', '場所']
      : ['screen', `画面${screen?.elements.length ? `（${screen.elements.length}）` : ''}`],
  ];
  if (phase.kind === 'vote') tabs.push(['vote', '投票']);
  tabs.push(['effects', '演出'], ['timers', '時間'], ['next', '次へ・分岐'], ['actions', '処理'], ['discord', 'Discord'], ['guide', '進行ガイド']);


  return (
    <div className={cx('ed-page', (tab === 'screen' || tab === 'content') && 'ed-page-wide')}>
      <div className="phase-head">
        <span className="ed-h1" style={{ margin: 0 }}>
          <span className="kind-tag kind-tag-lg">{PHASE_KIND_TAG[phase.kind]}</span> {idx + 1}.
        </span>
        <input className="input" style={{ maxWidth: 320, fontWeight: 800, fontSize: 16 }} value={phase.name} onChange={(e) => upd((p) => (p.name = e.target.value), 'name')} />
        <span className="spacer" />
        <button className="btn btn-sm btn-primary" onClick={() => ed.test(phase.id)}>
          ▶ このフェーズからテスト
        </button>
      </div>

      <div className="grid3">
        <Field label="種類">
          <Select
            value={phase.kind}
            onChange={(kind) =>
              upd((p) => {
                p.kind = kind;
                if (kind === 'vote' && !p.vote) p.vote = { question: '犯人は誰？', options: 'characters', tie: 'gm', showVoters: true };
                if (kind === 'board') p.screen ??= { elements: [] };
              })
            }
            options={(Object.keys(PHASE_KIND_LABEL) as PhaseKind[]).map((k) => [k, PHASE_KIND_LABEL[k]])}
          />
        </Field>
        <Field label="進め方" help={phase.advance === 'gm' ? 'GMレスの卓では「全員の準備完了」になります' : undefined}>
          <Select value={phase.advance} onChange={(v: AdvanceMode) => upd((p) => (p.advance = v))} options={(Object.keys(ADVANCE_LABEL) as AdvanceMode[]).map((k) => [k, ADVANCE_LABEL[k]])} />
        </Field>
        <Field label="タイマー（「時間」で詳細設定）">
          {phase.timerPoolId ? <button className="btn" onClick={() => setTab('timers')}>共有中　{ed.sc.timerPools?.find((p) => p.id === phase.timerPoolId)?.name ?? 'プールが見つかりません'}</button>
            : <TimerInput key={phase.id} value={phase.timer} onChange={(v) => upd((p) => (p.timer = v))} />}
        </Field>
      </div>
      <div className="grid3">
        <Field label="BGM（このフェーズに入った時）">
          <select
            className="select"
            value={phase.bgm === undefined ? '__keep' : phase.bgm === null ? '__stop' : phase.bgm}
            onChange={(e) => upd((p) => (p.bgm = e.target.value === '__keep' ? undefined : e.target.value === '__stop' ? null : e.target.value))}
          >
            <option value="__keep">そのまま</option>
            <option value="__stop">止める</option>
            {ed.sc.assets
              .filter((a) => a.kind === 'audio')
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
        </Field>
        {phase.kind === 'script' ? (
          <Field label="地の文・NPCのセリフを読む人（台本の @読み手 で場面ごとに変えられます）">
            <div className="row row-nowrap">
              <Select
                value={phase.narrator === 'host' ? 'anyone' : (phase.narrator ?? 'gm')}
                onChange={(v) => upd((p) => (p.narrator = v))}
                options={[
                  ['gm', 'GM（GMレスなら誰でも）'],
                  ['anyone', '誰でも'],
                  ['char', 'キャラを決める'],
                ]}
              />
              {phase.narrator === 'char' && (
                <CharSelect value={phase.narratorChar} onChange={(v) => upd((p) => (p.narratorChar = v || undefined))} placeholder="（キャラを選ぶ）" />
              )}
            </div>
          </Field>
        ) : (
          <div />
        )}
        <Field label="エンディング">
          <Toggle checked={phase.isEnding} onChange={(v) => upd((p) => (p.isEnding = v || undefined))} label="このフェーズはエンディング" />
          {phase.isEnding && (
            <TextInput value={phase.endingName} onChange={(v) => upd((p) => (p.endingName = v || undefined), 'endingName')} placeholder="エンドカードに出す名前（例：真相）" />
          )}
        </Field>
      </div>

      <div className="tabs phase-tabs">
        {tabs.map(([id, label]) => (
          <button key={id} className={cx('tab', tab === id && 'tab-active')} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'content' && (phase.kind === 'script' ? <ScriptEditor phase={phase} phaseIndex={idx} /> : <BodyEditor phase={phase} upd={upd} />)}
      {tab === 'content' && phase.kind === 'free' && <GameSettings phase={phase} upd={upd}/>}
      {tab === 'content' && phase.kind === 'handout' && <DocumentSettings phase={phase} upd={upd}/>}
      {tab === 'screen' && <>
        {phase.kind === 'board' && <div className="screen-toolbar small">
          <label className="row">自由盤面セット
            <select className="select select-sm" style={{ width: 'auto', maxWidth: 240 }} value={board?.id ?? ''} onChange={e => {
              const id = e.target.value;
              upd(p => { p.boardSetId = id || undefined; });
            }}>
              <option value="">このフェーズだけ</option>
              {ed.sc.boardSets?.map(s => <option key={s.id} value={s.id}>{s.name || '名前なし'}</option>)}
            </select>
          </label>
          <button className="btn btn-sm" onClick={() => ed.update(d => {
            const copy = structuredClone(screen ?? { elements: [] });
            delete copy.background;
            const sets = d.boardSets ??= [];
            const id = newId('board');
            sets.push({ id, name: '盤面セット ' + (sets.length + 1), screen: copy });
            d.phases[idx].boardSetId = id;
          })}>＋ 今の盤面からセットを作る</button>
          {board && <>
            <label className="row">セット名
              <TextInput value={board.name} onChange={v => ed.update(d => {
                d.boardSets!.find(s => s.id === board.id)!.name = v;
              }, { coalesce: 'board.name.' + board.id })} />
            </label>
            <span className="muted">同じセットを使う全フェーズに反映されます。背景はフェーズごとに設定できます。</span>
          </>}
        </div>}
        <ScreenEditor
          key={board?.id ?? ''}
          allowCardLayout={phase.kind === 'board'}
          screen={screen}
          mutate={d => board ? d.boardSets!.find(s => s.id === board.id)!.screen : (d.phases[idx].screen ??= { elements: [] })}
          onBackground={board ? v => upd(p => { (p.screen ??= { elements: [] }).background = v; }) : undefined}
          note={phase.kind !== 'board' ? 'ここに置いた要素は、テキストウィンドウや窓の後ろ（背景の上）に表示されます。' : undefined}
        />
      </>}
      {tab === 'explore' && <ExploreSettings phase={phase} upd={upd} />}
      {tab === 'effects' && <PhaseEffects phase={phase} upd={upd} />}
      {tab === 'timers' && <PhaseTimers phase={phase} upd={upd} />}
      {tab === 'vote' && <VotePhaseEditor phase={phase} upd={upd} />}
      {tab === 'next' && (
        <div style={{ maxWidth: 640 }}>
          <div className="ed-lead">このフェーズが終わった後、どこへ進むか。</div>
          <NextEditor value={phase.next} onChange={(n) => upd((p) => (p.next = n))} />
        </div>
      )}
      {tab === 'actions' && (
        <div style={{ maxWidth: 720 }}>
          <div className="side-h">フェーズが始まった時の処理</div>
          <ActionsEditor value={phase.onEnter} onChange={(v) => upd((p) => (p.onEnter = v))} emptyText="例：調査ポイントを配る（変数を変える → 調査ポイント = 3 → 全員）、アイテムを配る" />
          <div className="side-h mt">フェーズが終わる時の処理</div>
          <ActionsEditor value={phase.onExit} onChange={(v) => upd((p) => (p.onExit = v))} />
          <div className="side-h mt">時間・合図で動く処理</div>
          <div className="small faint mb">
            「残り5分になったらお知らせ」「始まって3分で効果音」のような処理です。フェーズに入るたびに1回ずつ動きます。
            台本に &lt;CUE:名前&gt; と書くと、その行で動かせます。GMは進行パネルから手で動かせます。
          </div>
          {(phase.triggers ?? []).map((tr, i) => (
            <div key={tr.id} className="act-row mb">
              <div className="act-row-head">
                <input className="input input-sm grow" value={tr.name} placeholder="名前（台本の <CUE:名前> で使います）" onChange={(e) => upd((p) => (p.triggers![i].name = e.target.value), `tr.${tr.id}.name`)} />
                <button className="icon-btn" title="削除" onClick={() => upd((p) => (p.triggers = p.triggers!.filter((_, j) => j !== i)))}>
                  ✕
                </button>
              </div>
              <div className="act-fields">
                <div className="grid2">
                  <Select
                    value={tr.when}
                    onChange={(v) => upd((p) => (p.triggers![i].when = v))}
                    options={[
                      ['elapsed', 'フェーズが始まってから'],
                      ['remaining', 'タイマーの残りが'],
                      ['cue', '台本の合図・GMの操作だけ'],
                    ]}
                  />
                  {tr.when !== 'cue' && (
                    <span className="row row-nowrap">
                      <NumInput value={tr.seconds ?? 0} min={0} onChange={(v) => upd((p) => (p.triggers![i].seconds = Math.max(0, v)), `tr.${tr.id}.sec`)} />
                      <span className="small">秒{tr.when === 'elapsed' ? 'たったら' : 'になったら'}</span>
                    </span>
                  )}
                </div>
                <div className="mini-label">条件（任意）</div>
                <ConditionEditor allowNone value={tr.cond} onChange={(c) => upd((p) => (p.triggers![i].cond = c))} />
                <div className="mini-label">動かす処理</div>
                <ActionsEditor value={tr.actions} onChange={(v) => upd((p) => (p.triggers![i].actions = v))} />
              </div>
            </div>
          ))}
          <button
            className="btn btn-sm"
            onClick={() =>
              upd((p) => (p.triggers = [...(p.triggers ?? []), { id: newId('tr'), name: `処理${(p.triggers?.length ?? 0) + 1}`, when: 'remaining', seconds: 300, actions: [{ do: 'show', to: 'all', title: 'お知らせ', text: '残り5分です' }] }]))
            }
          >
            ＋ 時間・合図で動く処理を追加
          </button>
        </div>
      )}
      {tab === 'discord' && (
        <div style={{ maxWidth: 640 }}>
          <div className="ed-lead">Discordから作られた卓で、このフェーズに入った時に自動で行う操作です。</div>
          <Field label="ボイスチャンネル">
            <Select
              value={phase.discord?.voice ?? 'keep'}
              onChange={(v) => upd((p) => (p.discord = { voice: v, mute: p.discord?.mute ?? 'keep', message: p.discord?.message }))}
              options={[
                ['keep', 'そのまま'],
                ['main', '全員を全体ボイスに集める'],
                ['private', '全員をキャラ別の個室ボイスに移動'],
              ]}
            />
          </Field>
          <Field label="ミュート">
            <Select
              value={phase.discord?.mute ?? 'keep'}
              onChange={(v) => upd((p) => (p.discord = { voice: p.discord?.voice ?? 'keep', mute: v, message: p.discord?.message }))}
              options={[
                ['keep', 'そのまま'],
                ['all', 'プレイヤー全員をミュート'],
                ['none', 'ミュートを解除'],
              ]}
            />
          </Field>
          <Field label="進行チャンネルに投稿するメッセージ（任意）">
            <TextArea
              rows={3}
              value={phase.discord?.message}
              onChange={(v) => upd((p) => (p.discord = { voice: p.discord?.voice ?? 'keep', mute: p.discord?.mute ?? 'keep', message: v || undefined }), 'dmsg')}
            />
          </Field>
        </div>
      )}
      {tab === 'guide' && (
        <div style={{ maxWidth: 720 }}>
          <div className="ed-lead">GMだけに見える、このフェーズの進め方のメモです。</div>
          <TextArea rows={10} value={phase.guide} onChange={(v) => upd((p) => (p.guide = v || undefined), 'guide')} placeholder="例：全員がHOを読み終えたら次へ。〇〇の質問には△△と答える。" />
          <div className="ed-lead mt">GMレスのとき、全員の資料と設定画面に表示する進行ガイドです。</div>
          <TextArea rows={6} value={phase.gmlessGuide} onChange={(v) => upd((p) => (p.gmlessGuide = v || undefined), 'gmlessGuide')} placeholder="例：全員が資料を読み終えたら、準備完了を押してください。" />
        </div>
      )}
      <hr />
      <div className="row">
        <span className="small faint">背景・素材は「素材」から追加できます。</span>
      </div>
    </div>
  );
}
