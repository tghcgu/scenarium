// 基本設定・キャラクター・情報アイテム・素材・変数
import { useState } from 'react';
import { CutinDesigner, CutinPreview, presetLayers } from './CutinDesigner';
import { assetUsage } from '../../../shared/review';
import { phaseScreen } from '../../../shared/board';
import type { Character, CutinTemplate, Handout, Item, ItemKind, Location, Variable } from '../../../shared/scenario';
import { createLocation, defaultHud, ITEM_KIND_LABEL, locationVoiceGroups, newId } from '../../../shared/scenario';
import { ActionsEditor, ConditionEditor } from './ActionsEditor';
import { ScreenEditor } from './ScreenEditor';
import { CharacterOptions } from './CharacterOptions';
import { ProgramSettings } from './ProgramSettings';
import { MediaUpload } from './MediaUpload';
import { CardRules } from './CardRules';
import { copyText, cx } from '../lib/util';
import { RichText } from '../ui/RichText';
import { toast } from '../ui/Toasts';
import { useEd } from './context';
import { AssetSelect, CharSelect, ColorInput, Field, NumInput, Select, TextArea, TextInput, Toggle } from './fields';

function DocArea({ label, value, onChange, rows = 8, help }: { label: string; value?: string; onChange: (v: string) => void; rows?: number; help?: string }) {
  const ed = useEd();
  const [preview, setPreview] = useState(false);
  return (
    <div className="field">
      <div className="row">
        <span className="field-label">{label}</span>
        <span className="spacer" />
        <Toggle checked={preview} onChange={setPreview} label={<span className="small">プレビュー</span>} />
      </div>
      {preview ? (
        <div className="doc-box" style={{ minHeight: 60 }}>
          <RichText text={value || '（空）'} resolve={(r) => ed.assetUrl(r)} />
        </div>
      ) : (
        <TextArea rows={rows} value={value} onChange={onChange} />
      )}
      {help && <div className="field-help">{help}</div>}
    </div>
  );
}

const MARKUP_HELP = '## 見出し、- 箇条書き、**太字**、[赤]赤字[/赤]、｜漢字《かんじ》、![](素材名) が使えます';

// ---------------------------------------------------------------- 基本設定
export function MetaEditor() {
  const ed = useEd();
  const { meta, look } = ed.sc;
  const m = (fn: (d: typeof meta) => void, key?: string) => ed.update((d) => fn(d.meta), key ? { coalesce: `meta.${key}` } : undefined);
  const l = (fn: (d: typeof look) => void, key?: string) => ed.update((d) => fn(d.look), key ? { coalesce: `look.${key}` } : undefined);
  return (
    <div className="ed-page">
      <div className="ed-h1">シナリオの設定</div>
      <div className="ed-lead">シナリオの名前や人数、タイトル画面の見た目を決めます。</div>
      <div className="card mb">
        <div className="grid3">
          <Field label="シナリオ名" className="grow">
            <TextInput value={meta.title} onChange={(v) => m((d) => (d.title = v), 'title')} />
          </Field>
          <Field label="略称" help="エンドカードのファイル名などに使います">
            <TextInput value={meta.shortTitle} onChange={(v) => m((d) => (d.shortTitle = v || undefined), 'short')} />
          </Field>
          <Field label="ハッシュタグ" help="エンドカードに表示されます">
            <TextInput value={meta.hashtag} onChange={(v) => m((d) => (d.hashtag = v || undefined), 'hash')} placeholder="#マダミス" />
          </Field>
        </div>
        <DocArea label="あらすじ・紹介文（ネタバレなし）" rows={4} value={meta.description} onChange={(v) => m((d) => (d.description = v || undefined), 'desc')} />
        <div className="grid3">
          <Field label="作者">
            <TextInput value={meta.author} onChange={(v) => m((d) => (d.author = v || undefined), 'author')} />
          </Field>
          <Field label="プレイ人数">
            <span className="row row-nowrap">
              <NumInput value={meta.playersMin} min={1} max={50} onChange={(v) => m((d) => (d.playersMin = Math.max(1, Math.round(v))), 'pmin')} />〜
              <NumInput value={meta.playersMax} min={1} max={50} onChange={(v) => m((d) => (d.playersMax = Math.max(1, Math.round(v))), 'pmax')} />人
            </span>
          </Field>
          <Field label="目安の時間（分）">
            <NumInput value={meta.durationMin} min={0} onChange={(v) => m((d) => (d.durationMin = v || undefined), 'dur')} />
          </Field>
        </div>
        <Field label="GM">
          <Select
            value={meta.gmMode}
            onChange={(v) => m((d) => (d.gmMode = v))}
            options={[
              ['both', 'GMあり・GMレス どちらでも遊べる'],
              ['gm', 'GMが必要'],
              ['gmless', 'GMレス向け'],
            ]}
          />
        </Field>
        <Toggle checked={!!meta.endRevealAll} onChange={(v) => m((d) => (d.endRevealAll = v || undefined))} label="ゲーム終了後に全員のHO・手がかり・読み合わせを公開する" />
        <Toggle checked={!!meta.allowSpotlight} onChange={v => m(d => { d.allowSpotlight = v || undefined; })} label="全体に公開したカードに「注目する」を表示する" />
      </div>
      <div className="card">
        <div className="side-h">見た目と音</div>
        <div className="grid2">
          <Field label="タイトル画面の背景" help="ロビー（開始前）とエンドカードの背景">
            <AssetSelect kind="image" value={look.titleBg} onChange={(v) => l((d) => (d.titleBg = v))} />
          </Field>
          <Field label="一覧に出す表紙画像" help="空ならタイトル画面の背景">
            <AssetSelect kind="image" value={meta.cover} onChange={(v) => m((d) => (d.cover = v))} />
          </Field>
          <Field label="タイトル画面のBGM">
            <AssetSelect kind="audio" value={look.titleBgm} onChange={(v) => l((d) => (d.titleBgm = v))} />
          </Field>
          <Field label="タイトルロゴ" help="ロビーと台本の「&lt;タイトル演出&gt;」で、タイトル文字の代わりに出します。">
            <AssetSelect kind="image" value={look.titleLogo} onChange={(v) => l((d) => (d.titleLogo = v))} />
          </Field>
          <Field label="ロゴの動き">
            <Select value={look.logoMotion ?? 'none'} onChange={(v) => l((d) => (d.logoMotion = v))}
              options={[[ 'none', 'なし' ], [ 'fade', 'ふわっと出る' ], [ 'slide', '横から流れる' ], [ 'zoom', '大きくなる' ], [ 'shine', '光が走る' ], [ 'reveal', '左から順に見える' ]]} />
          </Field>
          <Field label="ロビーのタイトルとボタンの位置">
            <Select value={look.lobbyPosition ?? 'center'} onChange={(v) => l((d) => (d.lobbyPosition = v))} options={[[ 'top', '上' ], [ 'center', '中央' ], [ 'bottom', '下' ]]} />
          </Field>
          <Field label="テーマ色">
            <ColorInput value={look.accent} onChange={(v) => l((d) => (d.accent = v), 'accent')} />
          </Field>
          <Field label="UIテーマ">
            <Select value={look.theme ?? 'ink'} onChange={v => l(d => { d.theme = v; })} options={[
              ['ink','墨と真鍮'], ['paper','古い便箋'], ['ocean','夜の海'], ['rose','ワインレッド'], ['forest','深い森'], ['mono','モノクロ'],
            ]}/>
          </Field>
          <Field label="「次へ」の画像">
            <AssetSelect kind="image" value={look.nextImage} onChange={v => l(d => { d.nextImage = v; })}/>
          </Field>
          <Field label="文字">
            <Select value={look.font ?? 'gothic'} onChange={(v) => l((d) => (d.font = v))} options={[['gothic', 'ゴシック'], ['mincho', '明朝']]} />
          </Field>
          <Field label="テキストウィンドウ">
            <Select
              value={look.textWindow ?? 'dark'}
              onChange={(v) => l((d) => (d.textWindow = v))}
              options={[
                ['dark', '暗い'],
                ['light', '明るい'],
                ['glass', 'すりガラス'],
              ]}
            />
          </Field>
        </div>
      </div>
      <div className="card mt">
        <div className="side-h">エンドカード</div>
        <div className="grid2">
          <Field label="画像の形">
            <Select value={look.endCard?.shape ?? ''} onChange={v => l(d => { d.endCard = v ? {...d.endCard, shape:v} : undefined; })} options={[
              ['','標準'],['wide','横長 16:9'],['portrait','縦長 9:16'],['square','正方形 1:1'],['photo','写真 3:2'],
            ]}/>
          </Field>
          {look.endCard && <Field label="背景"><AssetSelect kind="image" value={look.endCard.background} onChange={v => l(d => { d.endCard!.background = v; })}/></Field>}
        </div>
        {look.endCard && <div className="row">
          <Toggle label="配役" checked={look.endCard.showCast !== false} onChange={v => l(d => { d.endCard!.showCast = v; })}/>
          <Toggle label="エンディング" checked={look.endCard.showEnding !== false} onChange={v => l(d => { d.endCard!.showEnding = v; })}/>
          <Toggle label="日付" checked={look.endCard.showDate !== false} onChange={v => l(d => { d.endCard!.showDate = v; })}/>
        </div>}
      </div>
      <div className="card mt">
        <div className="side-h">読み合わせ（台本）の進み方</div>
        <div className="grid2">
          <Field label="「次へ」1回で進む量" help="空行まで：空行で区切ったまとまりを1回で出します。1行ごと：以前の書き方です">
            <Select
              value={look.textUnit ?? 'line'}
              onChange={(v) => l((d) => (d.textUnit = v))}
              options={[
                ['paragraph', '空行まで（段落ごと）'],
                ['line', '1行ごと'],
              ]}
            />
          </Field>
          <Field label="文字の出る速さ">
            <Select
              value={String(look.textSpeed ?? 28)}
              onChange={(v) => l((d) => (d.textSpeed = Number(v) === 28 ? undefined : Number(v)))}
              options={[
                ['45', 'ゆっくり'],
                ['28', 'ふつう'],
                ['14', '速い'],
                ['0', '一度に全部'],
              ]}
            />
          </Field>
          <Field label="立ち絵" help="セリフを言ったキャラの立ち絵を自動で出し、出た順に左から並べます">
            <Toggle checked={!!look.autoSprite} onChange={(v) => l((d) => (d.autoSprite = v || undefined))} label="話したキャラの立ち絵を自動で出す" />
          </Field>
          {look.autoSprite && (
            <Field label="同時に出す立ち絵の数" help="これより多くなると、しばらく話していないキャラから消えます">
              <NumInput value={look.maxSprites ?? 4} min={1} max={8} onChange={(v) => l((d) => (d.maxSprites = Math.min(8, Math.max(1, Math.round(v)))), 'maxsp')} />
            </Field>
          )}
        </div>
      </div>
      <ProgramSettings />
    </div>
  );
}

// ---------------------------------------------------------------- キャラクター
export function CharactersEditor() {
  const ed = useEd();
  const chars = ed.sc.characters;
  const [selId, setSelId] = useState<string | undefined>(chars[0]?.id);
  const idx = chars.findIndex((c) => c.id === selId);
  const c = chars[idx];
  const u = (fn: (d: Character) => void, key?: string) => ed.update((d) => fn(d.characters[idx]), key ? { coalesce: `char.${c?.id}.${key}` } : undefined);
  const add = () => {
    const nc: Character = { id: newId('c'), name: `キャラクター${chars.length + 1}`, playable: true, color: '#9ec5fe' };
    ed.update((d) => d.characters.push(nc));
    setSelId(nc.id);
  };
  return (
    <div className="ed-page">
      <div className="ed-h1">キャラクター</div>
      <div className="ed-lead">プレイヤーが演じるキャラ（PC）と、登場人物（NPC）。HOと目標は、そのキャラを担当する人だけが読めます。</div>
      <div className="ed-split">
        <div className="list-panel">
          {chars.map((x) => (
            <button key={x.id} className={cx('list-item', x.id === selId && 'active')} onClick={() => setSelId(x.id)}>
              <span className="list-swatch" style={{ background: x.color ?? '#888' }} />
              <span className="grow ellipsis">{x.name}</span>
              {!x.playable && <span className="badge">NPC</span>}
            </button>
          ))}
          <button className="btn btn-sm btn-block mt" onClick={add}>
            ＋ キャラクターを追加
          </button>
        </div>
        {!c ? (
          <div className="empty">左の「＋」から追加してください</div>
        ) : (
          <div className="card">
            <div className="grid3">
              <Field label="名前">
                <TextInput value={c.name} onChange={(v) => u((d) => (d.name = v), 'name')} />
              </Field>
              <Field label="よみがな">
                <TextInput value={c.kana} onChange={(v) => u((d) => (d.kana = v || undefined), 'kana')} />
              </Field>
              <Field label="台本での呼び名（カンマ区切り）" help="姓・名は自動で使えます">
                <TextInput value={(c.aliases ?? []).join(', ')} onChange={(v) => u((d) => (d.aliases = v.split(/[,、，]/).map((s) => s.trim()).filter(Boolean)), 'alias')} />
              </Field>
            </div>
            <div className="grid3">
              <Field label="立ち絵・アイコン">
                <AssetSelect kind="image" value={c.portrait} onChange={(v) => u((d) => (d.portrait = v))} />
              </Field>
              <Field label="顔の画像（小さく出す時）" help="空なら立ち絵">
                <AssetSelect kind="image" value={c.face} onChange={(v) => u((d) => (d.face = v))} />
              </Field>
              <Field label="名前の色">
                <ColorInput value={c.color} onChange={(v) => u((d) => (d.color = v), 'color')} />
              </Field>
              <Field label="種類">
                <Toggle checked={c.playable} onChange={(v) => u((d) => (d.playable = v))} label="プレイヤーが演じる（PC）" />
              </Field>
            </div>
            {!c.playable && (
              <Field label="このNPCのセリフを読むPL" help="台本の @読み手 が優先です">
                <CharSelect value={c.reader ?? ''} onChange={(v) => u((d) => (d.reader = v || undefined))} playableOnly placeholder="（地の文と同じ人）" />
                {c.reader && <Toggle label="GMがいるときはGMを優先する" checked={c.gmPriority !== false} onChange={(v) => u((d) => (d.gmPriority = v))} />}
              </Field>
            )}
            <CharacterOptions key={c.id} c={c} update={u} />
            <Field label="表情差分（台本の「キャラ名（表情）「セリフ」」や「@立ち絵 名前 表情」で使います）">
              <div className="act-list">
                {(c.sprites ?? []).map((sp, i) => (
                  <div key={i} className="row row-nowrap">
                    <input className="input" style={{ width: 120 }} value={sp.name} placeholder="笑顔" onChange={(e) => u((d) => (d.sprites![i].name = e.target.value), `sp${i}`)} />
                    <AssetSelect className="grow" kind="image" value={sp.asset} onChange={(v) => u((d) => (d.sprites![i].asset = v ?? ''))} />
                    <button className="icon-btn" onClick={() => u((d) => (d.sprites = d.sprites!.filter((_, j) => j !== i)))}>
                      ✕
                    </button>
                  </div>
                ))}
                <button className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => u((d) => (d.sprites = [...(d.sprites ?? []), { name: '', asset: '' }]))}>
                  ＋ 表情を追加
                </button>
              </div>
            </Field>
            <DocArea label="公開プロフィール（全員が読めます）" rows={3} value={c.profile} onChange={(v) => u((d) => (d.profile = v || undefined), 'profile')} />
            {c.playable && (
              <>
                <DocArea label="HO（ハンドアウト）― 本人だけが読めます" rows={14} value={c.handout} onChange={(v) => u((d) => (d.handout = v || undefined), 'ho')} help={MARKUP_HELP} />
                <DocArea label="目標 ― 本人だけが読めます" rows={4} value={c.goals} onChange={(v) => u((d) => (d.goals = v || undefined), 'goals')} />
              </>
            )}
            <hr />
            <button
              className="btn btn-sm btn-danger"
              onClick={() => {
                if (!confirm(`「${c.name}」を削除しますか？`)) return;
                ed.update((d) => d.characters.splice(idx, 1));
                setSelId(chars[idx === 0 ? 1 : idx - 1]?.id);
              }}
            >
              このキャラクターを削除
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 情報・アイテム
export function ItemsEditor() {
  const ed = useEd();
  const items = ed.sc.items;
  const [selId, setSelId] = useState<string | undefined>(items[0]?.id);
  const [filter, setFilter] = useState<'all' | ItemKind>('all');
  const idx = items.findIndex((i) => i.id === selId);
  const it = items[idx];
  const u = (fn: (d: Item) => void, key?: string) => ed.update((d) => fn(d.items[idx]), key ? { coalesce: `item.${it?.id}.${key}` } : undefined);
  const add = (kind: ItemKind) => {
    const ni: Item = { id: newId('i'), name: `新しい${ITEM_KIND_LABEL[kind]}`, kind, text: '' };
    ed.update((d) => d.items.push(ni));
    setSelId(ni.id);
  };
  const usedIn = (id: string) =>
    ed.sc.phases.filter((p) => p.documents?.pages.some(page => page.kind !== 'handout' && page.ref === id)
      || (phaseScreen(ed.sc,p).screen?.elements ?? []).some((e) => e.gives?.includes(id) || e.item === id) || (p.body ?? '').includes(ed.sc.items.find((x) => x.id === id)?.name ?? '\u0000')).map((p) => p.name);
  return (
    <div className="ed-page">
      <div className="ed-h1">情報・アイテム</div>
      <div className="ed-lead">調査で見つかる手がかり、アイテム、配る資料。画面のボタンや台本の @配布 で渡します。</div>
      <div className="ed-split">
        <div className="list-panel">
          <select className="select select-sm mb" value={filter} onChange={(e) => setFilter(e.target.value as 'all' | ItemKind)}>
            <option value="all">すべて（{items.length}）</option>
            {(Object.keys(ITEM_KIND_LABEL) as ItemKind[]).map((k) => (
              <option key={k} value={k}>
                {ITEM_KIND_LABEL[k]}（{items.filter((i) => i.kind === k).length}）
              </option>
            ))}
          </select>
          {items
            .filter((x) => filter === 'all' || x.kind === filter)
            .map((x) => (
              <button key={x.id} className={cx('list-item', x.id === selId && 'active')} onClick={() => setSelId(x.id)}>
                <span className="grow ellipsis">{x.name}</span>
                <span className="badge">{ITEM_KIND_LABEL[x.kind]}</span>
              </button>
            ))}
          <div className="row mt">
            {(Object.keys(ITEM_KIND_LABEL) as ItemKind[]).map((k) => (
              <button key={k} className="btn btn-sm" onClick={() => add(k)}>
                ＋{ITEM_KIND_LABEL[k]}
              </button>
            ))}
          </div>
        </div>
        {!it ? (
          <div className="empty">左の「＋」から追加してください</div>
        ) : (
          <div className="card">
            <div className="grid3">
              <Field label="名前">
                <TextInput value={it.name} onChange={(v) => u((d) => (d.name = v), 'name')} />
              </Field>
              <Field label="種類">
                <Select value={it.kind} onChange={(v) => u((d) => (d.kind = v))} options={(Object.keys(ITEM_KIND_LABEL) as ItemKind[]).map((k) => [k, ITEM_KIND_LABEL[k]])} />
              </Field>
              <Field label="最初の持ち主">
                <CharSelect
                  value={it.initial ?? ''}
                  onChange={(v) => u((d) => (d.initial = v || undefined))}
                  extra={[
                    ['', '誰も持っていない'],
                    ['public', '最初から全員に公開'],
                  ]}
                  playableOnly
                />
              </Field>
            </div>
            <Field label="画像">
              <AssetSelect kind="image" value={it.image} onChange={(v) => u((d) => (d.image = v))} />
            </Field>
            <DocArea label="本文" rows={8} value={it.text} onChange={(v) => u((d) => (d.text = v), 'text')} help={MARKUP_HELP} />
            <div className="row">
              <Toggle checked={it.revealable !== false} onChange={(v) => u((d) => (d.revealable = v ? undefined : false))} label="持ち主が全体に公開できる" />
              <Toggle checked={it.transferable !== false} onChange={(v) => u((d) => (d.transferable = v ? undefined : false))} label="持ち主が他の人に渡せる" />
              <Toggle checked={it.showable !== false} onChange={(v) => u((d) => (d.showable = v))} label="持ち主が特定の人に見せられる" />
            </div>
            <CardRules item={it} update={u} />
            <div className="small faint mt">使っている場所：{usedIn(it.id).join('、') || 'なし'}</div>
            <hr />
            <button
              className="btn btn-sm btn-danger"
              onClick={() => {
                if (!confirm(`「${it.name}」を削除しますか？`)) return;
                ed.update((d) => d.items.splice(idx, 1));
                setSelId(items[idx === 0 ? 1 : idx - 1]?.id);
              }}
            >
              削除
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 素材
export function AssetsEditor() {
  const ed = useEd();
  const [busy, setBusy] = useState(false);
  const assets = ed.sc.assets;
  const usage = assetUsage(ed.sc);
  const unused = assets.filter(a => a.kind === 'image' && !usage.get(a.id)?.length);
  const [marked,setMarked] = useState<string[] | null>(null);
  const doUpload = async (files: File[]) => {
    setBusy(true);
    try {
      const added = await ed.upload(files);
      if (added.length) toast(`${added.length}件アップロードしました`, 'success');
    } finally { setBusy(false); }
  };
  return (
    <div className="ed-page">
      <div className="ed-h1">素材</div>
      <div className="ed-lead">画像・音声・動画・PDFを登録します。台本の「&lt;背景:名前&gt;」などには、ここで付けた名前を使います。</div>
      <MediaUpload busy={busy} onUpload={doUpload}/>
      {unused.length > 0 && <div className="mt mb">
        {marked === null ? <button className="btn btn-sm" onClick={() => setMarked(unused.map(a => a.id))}>未使用の画像を確認（{unused.length}）</button> : <>
          <div className="small muted">現在の作品でID・名前・ファイル名が見つからない画像です。保存履歴や他の卓で使っている場合もあります。</div>
          <div className="row mb">{unused.map(a => <label className="check" key={a.id}>
            <input type="checkbox" checked={marked.includes(a.id)} onChange={e => setMarked(e.target.checked ? [...marked,a.id] : marked.filter(id => id !== a.id))}/>
            <img alt="" src={ed.assetUrl(a.id)} width="48"/>{a.name}
          </label>)}</div>
          <button className="btn btn-sm" disabled={busy || !marked.length} onClick={async () => {
            if (!confirm('選択した画像を削除します。保存履歴からも戻せません。よろしいですか？')) return;
            setBusy(true);
            try { for (const a of unused) if (marked.includes(a.id)) await ed.removeAsset(a.id); }
            catch(e) { toast((e as Error).message,'error'); }
            finally { setBusy(false); setMarked(null); }
          }}>選択した画像を削除</button> <button className="btn btn-sm" onClick={() => setMarked(null)}>閉じる</button>
        </>}
      </div>}
      {assets.length === 0 ? (
        <div className="empty">まだ素材がありません</div>
      ) : (
        <div className="asset-grid">
          {assets.map((a, i) => (
            <div key={a.id} className="asset-card">
              <div className="asset-thumb">
                {a.kind === 'image' && <img src={ed.assetUrl(a.id)} alt="" />}
                {a.kind === 'video' && <video src={ed.assetUrl(a.id)} controls preload="metadata" style={{ width: '100%', height: '100%' }} />}
                {a.kind === 'audio' && <span className="muted small">音声</span>}
                {a.kind === 'pdf' && <a href={ed.assetUrl(a.id)} target="_blank" rel="noopener noreferrer">PDFを開く</a>}
              </div>
              <div className="asset-body">
                <div className="small muted ellipsis" title={usage.get(a.id)?.join('、')}>参照候補　{usage.get(a.id)?.join('、') || 'なし'}</div>
                <input className="input input-sm" value={a.name} onChange={(e) => ed.update((d) => (d.assets[i].name = e.target.value), { coalesce: `asset.${a.id}` })} />
                {a.kind === 'audio' && <audio src={ed.assetUrl(a.id)} controls style={{ width: '100%', height: 30 }} />}
                {(a.kind === 'audio' || a.kind === 'video') && (
                  <details className="small">
                    <summary>再生設定</summary>
                    <Field label="音量（%）">
                      <NumInput min={0} max={100} value={a.volume ?? 100} onChange={(v) => ed.update((d) => (d.assets[i].volume = Math.max(0, Math.min(v, 100))))} />
                    </Field>
                    {a.kind === 'video' ? (
                      <Toggle label="スキップを許可" checked={a.allowSkip} onChange={(v) => ed.update((d) => (d.assets[i].allowSkip = v))} />
                    ) : (
                      <>
                        <Field label="繰り返し" help="ボイス・終了を待つ音は1回だけ再生します">
                          <Select value={a.loop == null ? 'default' : a.loop ? 'yes' : 'no'} onChange={(v) => ed.update((d) => (d.assets[i].loop = v === 'default' ? undefined : v === 'yes'))} options={[[ 'default', 'BGMのみ' ], [ 'yes', 'する' ], [ 'no', 'しない' ]]} />
                        </Field>
                        {(['fadeIn', 'fadeOut'] as const).map((key) => (
                          <Field key={key} label={key === 'fadeIn' ? 'フェードイン（秒）' : 'フェードアウト（秒）'}>
                            <NumInput min={0} max={60} step={0.1} value={a[key] ?? 0} onChange={(v) => ed.update((d) => (d.assets[i][key] = Math.max(0, Math.min(60, v))))} />
                          </Field>
                        ))}
                      </>
                    )}
                  </details>
                )}
                <div className="row">
                  {a.kind !== 'pdf' && <button className="btn btn-sm" onClick={async () => (await copyText(`<${a.kind === 'image' ? '背景' : a.kind === 'video' ? '動画' : 'BGM'}:${a.name}>`)) && toast('台本用の記法をコピーしました')}>
                    記法をコピー
                  </button>}
                  <span className="spacer" />
                  <button
                    className="icon-btn"
                    title="削除"
                    onClick={async () => {
                      if (!confirm(`素材「${a.name}」を削除しますか？（使っている場所では表示されなくなります）`)) return;
                      try {
                        await ed.removeAsset(a.id);
                      } catch (e) {
                        toast((e as Error).message, 'error');
                      }
                    }}
                  >
                    削除
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 変数
export function VariablesEditor() {
  const ed = useEd();
  const vars = ed.sc.variables;
  const u = (i: number, fn: (v: Variable) => void, key?: string) => ed.update((d) => fn(d.variables[i]), key ? { coalesce: `var.${vars[i].id}.${key}` } : undefined);
  return (
    <div className="ed-page">
      <div className="ed-h1">変数・フラグ</div>
      <div className="ed-lead">
        ゲーム中に変わる値。フラグ（オン/オフ）、数（調査ポイントなど）、文字。「キャラごと」にすると一人ひとり別の値を持ちます。台本では <code>{'{変数名}'}</code> で値を表示、<code>@もし 変数名 &gt;= 2</code> で分岐できます。
      </div>
      <div className="card">
        <table className="var-table">
          <thead>
            <tr>
              <th>名前</th>
              <th>種類</th>
              <th>最初の値</th>
              <th>キャラごと</th>
              <th>プレイヤーに見せる</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {vars.map((v, i) => (
              <tr key={v.id}>
                <td>
                  <input className="input input-sm" value={v.name} onChange={(e) => u(i, (x) => (x.name = e.target.value), 'name')} />
                </td>
                <td>
                  <Select
                    className="select-sm"
                    value={v.type}
                    onChange={(t) =>
                      u(i, (x) => {
                        x.type = t;
                        x.initial = t === 'flag' ? false : t === 'number' ? 0 : '';
                      })
                    }
                    options={[
                      ['flag', 'フラグ'],
                      ['number', '数'],
                      ['text', '文字'],
                    ]}
                  />
                </td>
                <td>
                  {v.type === 'flag' ? (
                    <input type="checkbox" checked={!!v.initial} onChange={(e) => u(i, (x) => (x.initial = e.target.checked))} />
                  ) : v.type === 'number' ? (
                    <input className="input input-sm" type="number" style={{ width: 90 }} value={Number(v.initial)} onChange={(e) => u(i, (x) => (x.initial = Number(e.target.value)), 'init')} />
                  ) : (
                    <input className="input input-sm" value={String(v.initial)} onChange={(e) => u(i, (x) => (x.initial = e.target.value), 'init')} />
                  )}
                </td>
                <td>
                  <input type="checkbox" checked={!!v.perCharacter} onChange={(e) => u(i, (x) => (x.perCharacter = e.target.checked || undefined))} />
                </td>
                <td>
                  <input type="checkbox" checked={!!v.visible} onChange={(e) => u(i, (x) => (x.visible = e.target.checked || undefined))} />
                </td>
                <td>
                  <button className="icon-btn" title="削除" onClick={() => confirm(`変数「${v.name}」を削除しますか？`) && ed.update((d) => d.variables.splice(i, 1))}>
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row mt">
          <button className="btn btn-sm" onClick={() => ed.update((d) => d.variables.push({ id: newId('v'), name: `フラグ${vars.length + 1}`, type: 'flag', initial: false }))}>
            ＋ フラグ
          </button>
          <button className="btn btn-sm" onClick={() => ed.update((d) => d.variables.push({ id: newId('v'), name: `数${vars.length + 1}`, type: 'number', initial: 0 }))}>
            ＋ 数
          </button>
          <button
            className="btn btn-sm"
            onClick={() => ed.update((d) => d.variables.push({ id: newId('v'), name: '調査ポイント', type: 'number', initial: 2, perCharacter: true, visible: true }))}
          >
            ＋ 調査ポイント（キャラごと）
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 場所
export function LocationsEditor() {
  const ed = useEd();
  const locs = ed.sc.locations ?? [];
  const [selId, setSelId] = useState<string | undefined>(locs[0]?.id);
  const idx = locs.findIndex((l) => l.id === selId);
  const loc = locs[idx];
  const u = (fn: (l: Location) => void, key?: string) =>
    ed.update(
      (d) => {
        d.locations ??= [];
        fn(d.locations[idx]);
      },
      key ? { coalesce: `loc.${loc?.id}.${key}` } : undefined,
    );
  const add = () => {
    const l = createLocation(`場所${locs.length + 1}`);
    ed.update((d) => {
      (d.locations ??= []).push(l);
    });
    setSelId(l.id);
  };
  // ボイスのまとまり：同じ名前の場所は1つのボイスチャンネルを使う
  const voiceGroups = locationVoiceGroups(locs);
  const groupNames = [...new Set(locs.filter((l) => l.voice !== false && l.voiceGroup?.trim()).map((l) => l.voiceGroup!.trim()))];
  const voiceMates = loc ? (voiceGroups.find((g) => g.locationIds.includes(loc.id))?.locationIds ?? []).filter((id) => id !== loc.id) : [];
  return (
    <div className="ed-page ed-page-wide">
      <div className="ed-h1">場所</div>
      <div className="ed-lead">
        探索フェーズで行き来できる部屋です。場所ごとに背景とボタンを置けます。ボタンや透明パネルに「場所へ移動」を付けると、押した人の画面が切り替わり、Discordのボイスチャンネルも自動で移動します。
      </div>
      <div className="ed-split">
        <div className="list-panel">
          {locs.map((l) => (
            <button key={l.id} className={cx('list-item', l.id === selId && 'active')} onClick={() => setSelId(l.id)}>
              <span className="grow ellipsis">{l.name}</span>
              {l.voice !== false && l.voiceGroup?.trim() && <span className="badge" title="ボイスのまとまり">{l.voiceGroup.trim()}</span>}
              {l.hidden && <span className="badge">隠し</span>}
            </button>
          ))}
          <button className="btn btn-sm btn-block mt" onClick={add}>
            ＋ 場所を追加
          </button>
        </div>
        {!loc ? (
          <div className="empty">左の「＋ 場所を追加」から作ってください。探索フェーズで使えるようになります。</div>
        ) : (
          <div>
            <div className="card mb">
              <div className="grid3">
                <Field label="名前">
                  <TextInput value={loc.name} onChange={(v) => u((l) => (l.name = v), 'name')} />
                </Field>
                <Field label="Discord">
                  <Toggle checked={loc.voice !== false} onChange={(v) => u((l) => (l.voice = v ? undefined : false))} label="この場所のボイスチャンネルを作る" />
                </Field>
                <Field label="移動メニュー">
                  <Toggle checked={loc.hidden} onChange={(v) => u((l) => (l.hidden = v || undefined))} label="メニューに出さない（ボタンでだけ行ける）" />
                </Field>
              </div>
              {loc.voice !== false && (
                <Field
                  label="ボイスをまとめる（任意）"
                  help="同じ名前を付けた場所は、1つのボイスチャンネルを使います。その中で移動してもDiscordの入退室の音が鳴りません。同じボイスにいる人どうしは、別の場所にいても声が聞こえます。"
                >
                  <div className="row">
                    <TextInput className="grow" value={loc.voiceGroup} placeholder="例：1階" maxLength={50} onChange={(v) => u((l) => (l.voiceGroup = v || undefined), 'voiceGroup')} />
                    {groupNames.filter((g) => g !== loc.voiceGroup?.trim()).map((g) => (
                      <button key={g} className="btn btn-sm" onClick={() => u((l) => (l.voiceGroup = g))}>
                        {g}
                      </button>
                    ))}
                    {loc.voiceGroup && (
                      <button className="btn btn-sm btn-ghost" onClick={() => u((l) => (l.voiceGroup = undefined))}>
                        まとめない
                      </button>
                    )}
                  </div>
                  {voiceMates.length > 0 && (
                    <div className="small muted mt">同じボイス：{voiceMates.map((id) => locs.find((l) => l.id === id)?.name).join('、')}</div>
                  )}
                </Field>
              )}
              <Field label="定員（0は制限なし）">
                <NumInput min={0} value={loc.capacity ?? 0} onChange={(n) => u((l) => (l.capacity = Math.max(0, Math.round(n)) || undefined))} />
              </Field>
              <Field label="入れるキャラクター（未選択なら全員）">
                <div className="row">
                  {ed.sc.characters.filter((c) => c.playable).map((c) => (
                    <Toggle key={c.id} label={c.name} checked={loc.allowedCharacterIds?.includes(c.id)}
                      onChange={(on) => u((l) => { l.allowedCharacterIds = on ? [...(l.allowedCharacterIds ?? []), c.id] : l.allowedCharacterIds?.filter((id) => id !== c.id); })} />
                  ))}
                </div>
              </Field>
              <Field label="ここから探索を始めるキャラクター" help="キャラクターごとに1か所。フェーズの開始場所より優先します。">
                <div className="row">
                  {ed.sc.characters.filter((c) => c.playable).map((c) => (
                    <Toggle key={c.id} label={c.name} checked={loc.initialCharacterIds?.includes(c.id)} onChange={(on) => ed.update((d) => {
                      for (const other of d.locations ?? []) if (other.initialCharacterIds) other.initialCharacterIds = other.initialCharacterIds.filter((id) => id !== c.id);
                      if (on) (d.locations![idx].initialCharacterIds ??= []).push(c.id);
                    })} />
                  ))}
                </div>
              </Field>
              <DocArea label="入った時に出す説明（任意）" rows={2} value={loc.description} onChange={(v) => u((l) => (l.description = v || undefined), 'desc')} />
              <div className="grid2">
                <div>
                  <div className="mini-label mb">移動できる条件</div>
                  <ConditionEditor allowNone value={loc.showIf} onChange={(c) => u((l) => (l.showIf = c))} />
                </div>
                <div>
                  <div className="mini-label mb">入った時の処理（入った人ごと）</div>
                  <ActionsEditor value={loc.onEnter} onChange={(v) => u((l) => (l.onEnter = v))} emptyText="例：初めて入った時にポップアップを出す" />
                </div>
              </div>
              <div className="row mt">
                <button
                  className="btn btn-sm btn-danger"
                  onClick={() => {
                    if (!confirm(`場所「${loc.name}」を削除しますか？`)) return;
                    ed.update((d) => d.locations?.splice(idx, 1));
                    setSelId(locs[idx === 0 ? 1 : idx - 1]?.id);
                  }}
                >
                  この場所を削除
                </button>
              </div>
            </div>
            <div className="side-h">この場所の画面（背景とボタンの配置）</div>
            <ScreenEditor
              key={loc.id}
              screen={loc.screen}
              mutate={(d) => {
                d.locations ??= [];
                return (d.locations[idx].screen ??= { elements: [] });
              }}
              note="ほかの場所へ行くボタンは、上の「＋ 場所へ移動するボタン」で置けます。"
            />
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 共通ボタン
export function HudEditor() {
  const { sc, update } = useEd();
  const custom = !!sc.hud;
  return (
    <div className="ed-page ed-page-wide">
      <div className="ed-h1">共通ボタン</div>
      <p className="small muted mb">
        すべての画面の上に出るボタンです。資料・キャラ・設定・準備完了・次へ などを、好きな位置・大きさ・色で置けます。いらないボタンは消せます。PLの画面には、ここに置いたボタンとフェーズ・場所の画面だけが出ます（右側の欄はありません）。
      </p>
      <ScreenEditor
        screen={sc.hud ?? defaultHud()}
        mutate={(d) => (d.hud ??= defaultHud())}
        hud
        note="「＋ システムボタン」で追加し、右の「ボタンの役目」で種類を選びます。「チュートリアル」を置くと遊び方を図で確認できます。準備完了・次へ・タイマーなどは、使える時だけ表示されます。"
      />
      {custom && (
        <button
          className="btn btn-sm mt"
          onClick={() => {
            if (confirm('共通ボタンを最初の配置に戻しますか？')) update((d) => (d.hud = undefined));
          }}
        >
          最初の配置に戻す
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- HO（あとから配る物）
export function HandoutsEditor() {
  const ed = useEd();
  const list = ed.sc.handouts ?? [];
  const [selId, setSelId] = useState<string | undefined>(list[0]?.id);
  const idx = list.findIndex((h) => h.id === selId);
  const h = list[idx];
  const u = (fn: (d: Handout) => void, key?: string) => ed.update((d) => fn(d.handouts![idx]), key ? { coalesce: `ho.${h?.id}.${key}` } : undefined);
  const add = () => {
    const nh: Handout = { id: newId('ho'), name: `HO${list.length + 1}`, text: '' };
    ed.update((d) => (d.handouts = [...(d.handouts ?? []), nh]));
    setSelId(nh.id);
  };
  return (
    <div className="ed-page">
      <div className="ed-h1">HO（あとから配る）</div>
      <div className="ed-lead">
        第2章のHOや追加の秘密など、ゲームの途中で配るHOです。キャラの最初のHOは「キャラクター」で書きます。台本の &lt;HO配布:名前&gt;、処理の「HOを配る」、GMの進行パネルから配れます。
      </div>
      <div className="ed-split">
        <div className="list-panel">
          {list.map((x) => (
            <button key={x.id} className={cx('list-item', x.id === selId && 'active')} onClick={() => setSelId(x.id)}>
              <span className="grow ellipsis">{x.name}</span>
              {x.atStart && <span className="badge">最初から</span>}
            </button>
          ))}
          <button className="btn btn-sm btn-block mt" onClick={add}>
            ＋ HOを追加
          </button>
        </div>
        {!h ? (
          <div className="empty">左の「＋」から追加してください</div>
        ) : (
          <div className="card">
            <div className="grid2">
              <Field label="名前" help="台本の <HO配布:名前> で使います">
                <TextInput value={h.name} onChange={(v) => u((d) => (d.name = v), 'name')} />
              </Field>
              <Field label="持ち主" help="配る相手を決めない時は、この人に配ります（空 = 全員）">
                <CharSelect value={h.char ?? ''} onChange={(v) => u((d) => (d.char = v || undefined))} playableOnly placeholder="（持ち主なし＝全員）" />
              </Field>
            </div>
            <Toggle checked={!!h.atStart} onChange={(v) => u((d) => (d.atStart = v || undefined))} label="ゲーム開始時に配る" />
            <div className="grid2 mt">
              <Field label="添付PDF"><AssetSelect kind="pdf" value={h.pdf} onChange={v => u(d => { d.pdf = v; })}/></Field>
              <Field label="見出し画像"><AssetSelect kind="image" value={h.background} onChange={v => u(d => { d.background = v; })}/></Field>
            </div>
            <DocArea
              label="本文"
              rows={14}
              value={h.text}
              onChange={(v) => u((d) => (d.text = v), 'text')}
              help={`${MARKUP_HELP}。■見出し、□小見出し、[[if:pc:キャラ名]]…[[/if]] も使えます`}
            />
            <hr />
            <button
              className="btn btn-sm btn-danger"
              onClick={() => {
                if (!confirm(`「${h.name}」を削除しますか？`)) return;
                ed.update((d) => d.handouts!.splice(idx, 1));
                setSelId(list[idx === 0 ? 1 : idx - 1]?.id);
              }}
            >
              削除
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- カットインの型
const CUTIN_STYLE: [CutinTemplate['style'], string][] = [
  ['band', '帯（横）'],
  ['slash', '帯（ななめ）'],
  ['card', 'カード'],
  ['center', '文字だけ（真ん中）'],
  ['layers', '部品を重ねる'],
];

export function CutinsEditor() {
  const ed = useEd();
  const list = ed.sc.cutins ?? [];
  const [selId, setSelId] = useState<string | undefined>(list[0]?.id);
  const idx = list.findIndex((c) => c.id === selId);
  const c = list[idx];
  const u = (fn: (d: CutinTemplate) => void, key?: string) => ed.update((d) => fn(d.cutins![idx]), key ? { coalesce: `ci.${c?.id}.${key}` } : undefined);
  const add = () => {
    const nc: CutinTemplate = { id: newId('ci'), name: `カットイン${list.length + 1}`, style: 'band', text: '{セリフ}' };
    ed.update((d) => (d.cutins = [...(d.cutins ?? []), nc]));
    setSelId(nc.id);
  };
  return (
    <div className="ed-page">
      <div className="ed-h1">カットイン</div>
      <div className="ed-lead">決めゼリフや章タイトルなどを、画面に大きく出す型です。台本の &lt;カットイン:名前&gt; や、処理の「カットインを出す」で使います。</div>
      <div className="ed-split">
        <div className="list-panel">
          {list.map((x) => (
            <button key={x.id} className={cx('list-item', x.id === selId && 'active')} onClick={() => setSelId(x.id)}>
              <span className="grow ellipsis">{x.name}</span>
              <span className="badge">{CUTIN_STYLE.find(([k]) => k === x.style)?.[1]}</span>
            </button>
          ))}
          <button className="btn btn-sm btn-block mt" onClick={add}>
            ＋ 型を追加
          </button>
        </div>
        {!c ? (
          <div className="empty">左の「＋」から追加してください</div>
        ) : (
          <div className="card">
            <div className="grid2">
              <Field label="名前" help="台本の <カットイン:名前> で使います">
                <TextInput value={c.name} onChange={(v) => u((d) => (d.name = v), 'name')} />
              </Field>
              <Field label="形">
                <Select value={c.style} onChange={v => u(d => {
                  d.style = v;
                  if (v==='layers') d.layers ??= presetLayers('line');
                })} options={CUTIN_STYLE} />
              </Field>
            </div>
            <CutinPreview key={'preview-'+c.id} c={c}/>
            {c.style==='layers' ? <CutinDesigner key={'layers-'+c.id} c={c} update={u}/> : <Field label="出す文字" help="{セリフ}（その行のセリフ）、{キャラ名}（話している人）、{文字}（<カットイン:名前|文字> の文字）、{フェーズ名}、{結果} が使えます">
              <TextInput value={c.text} onChange={(v) => u((d) => (d.text = v || undefined), 'text')} />
            </Field>}
            <div className="grid2">
              <Field label={c.style==='layers' ? '標準画像':'画像'}>
                <AssetSelect kind="image" value={c.image} onChange={(v) => u((d) => (d.image = v))} noneLabel="（画像なし）" />
              </Field>
              <Field label="効果音">
                <AssetSelect kind="audio" value={c.se} onChange={(v) => u((d) => (d.se = v))} noneLabel="（なし）" />
              </Field>
              {c.style!=='layers' && <Field label="帯の色">
                <ColorInput value={c.color} onChange={(v) => u((d) => (d.color = v), 'color')} allowEmpty />
              </Field>}
              {c.style!=='layers' && <Field label="文字の色">
                <ColorInput value={c.fg} onChange={(v) => u((d) => (d.fg = v), 'fg')} allowEmpty />
              </Field>}
              <Field label="出しておく秒数">
                <NumInput value={c.seconds ?? 2} min={0.3} max={30} step={0.1} onChange={(v) => u((d) => (d.seconds = v === 2 ? undefined : Math.min(30, Math.max(0.3, v))), 'sec')} />
              </Field>
            </div>
            <hr />
            <button
              className="btn btn-sm btn-danger"
              onClick={() => {
                if (!confirm(`「${c.name}」を削除しますか？`)) return;
                ed.update((d) => d.cutins!.splice(idx, 1));
                setSelId(list[idx === 0 ? 1 : idx - 1]?.id);
              }}
            >
              削除
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
