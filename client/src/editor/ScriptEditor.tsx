// 読み合わせ（ADV）台本のエディター
import { useMemo, useRef, useState } from 'react';
import type { Phase } from '../../../shared/scenario';
import { characterNames } from '../../../shared/scenario';
import { compileScript, NOTATION, type ScriptOp } from '../../../shared/script';
import { RichText } from '../ui/RichText';
import { useEd } from './context';

const STOP_LABEL = { blank: '何もない画面で止まる', full: '全画面の画像で止まる', center: '真ん中に文字', title: 'タイトル演出' } as const;

function opSummary(
  op: ScriptOp,
  lookup: { asset: (id: string | null) => string; item: (id: string) => string; char: (id: string) => string; phase: (id: string) => string; ho: (id: string) => string },
): string {
  switch (op.k) {
    case 'page':
      return '改ページ';
    case 'bg':
      return op.asset ? `背景 → ${lookup.asset(op.asset)}` : '背景を元に戻す';
    case 'bgm':
      return op.asset ? `BGM → ${lookup.asset(op.asset)}` : 'BGMを止める';
    case 'se':
      if (op.voice) return `ボイス ${lookup.asset(op.asset)}${op.voice === 'skip' ? '（途中で次へ）' : op.voice === 'keep' ? '（流し続ける）' : '（終わったら次へ）'}`;
      return `効果音 ${lookup.asset(op.asset)}${op.wait ? '（終わるまで待つ）' : ''}`;
    case 'sestop':
      return op.asset ? `効果音を止める ${lookup.asset(op.asset)}` : '効果音を全部止める';
    case 'show':
      return `立ち絵 ${lookup.char(op.char)}${op.pos === 'auto' ? '' : `（${{ left: '左', center: '中央', right: '右' }[op.pos]}）`}`;
    case 'hide':
      return op.char === '*' ? '立ち絵を全部消す' : `立ち絵を消す ${lookup.char(op.char)}`;
    case 'talk':
      return `${op.on ? '会話' : '会話終わり'} ${op.chars === '*' ? '全員' : op.chars.map((c) => lookup.char(c)).join('・')}`;
    case 'img':
      return `画像 ${lookup.asset(op.asset)}${op.x != null || op.y != null || op.scale != null ? `（x=${op.x ?? 50} y=${op.y ?? 40} 大きさ${op.scale ?? 40}）` : ''}`;
    case 'imgOff':
      return op.asset === '*' ? '画像を全部消す' : `画像を消す ${lookup.asset(op.asset)}`;
    case 'full':
      return op.asset ? `全画面 ${lookup.asset(op.asset)}` : '全画面を消す';
    case 'still':
      return op.asset ? `スチル ${lookup.asset(op.asset)}${op.fade ? '（ふわっ）' : ''}` : `スチルを消す${op.fade ? '（ふわっ）' : ''}`;
    case 'wait':
      return `${op.seconds}秒待つ`;
    case 'ctrl':
      return op.who === 'default' ? '進行担当を元に戻す' : `進行担当${op.temp ? '（この行だけ）' : ''} → ${lookup.char(op.who)}`;
    case 'cue':
      return `合図「${op.name}」`;
    case 'cutin':
      return `カットイン「${op.name}」${op.text ? ` ${op.text}` : ''}`;
    case 'reader':
      return op.who === 'default' ? '読み手を元に戻す' : op.who === 'anyone' ? '読み手 → 誰でも' : op.who === 'gm' ? '読み手 → GM' : `読み手 → ${lookup.char(op.who.replace(/^char:/, ''))}`;
    case 'stop':
      return STOP_LABEL[op.mode] + (op.text ? `「${op.text}」` : '');
    case 'jmpIfNot':
      return 'もし…';
    case 'jmp':
      return '（ジャンプ）';
    case 'choice':
      return `選択肢：${op.options.map((o) => o.label).join(' / ')}`;
    case 'act': {
      const a = op.action;
      switch (a.do) {
        case 'give':
          return `配布 ${lookup.item(a.item)} → ${a.to === 'public' ? '全員' : lookup.char(a.to)}`;
        case 'reveal':
          return `公開 ${lookup.item(a.item)}`;
        case 'take':
          return `回収 ${lookup.item(a.item)}`;
        case 'set':
          return `変数 ← ${String(a.value)}`;
        case 'add':
          return `加算 ${a.value}`;
        case 'show':
          return `ポップアップ「${a.text ?? ''}」`;
        case 'goto':
          return `フェーズ移動 → ${lookup.phase(a.phase)}`;
        case 'timer':
          return `タイマー ${a.op} ${a.seconds ?? ''}`;
        case 'discord':
          return `Discord ${a.voice ?? ''} ${a.mute ?? ''} ${a.message ?? ''}`;
        case 'handout':
          return `HO配布 ${lookup.ho(a.handout)} → ${a.to === 'all' ? '全員' : !a.to || a.to === 'owner' ? '持ち主' : lookup.char(a.to)}`;
        case 'move':
          return `移動 → ${a.location}`;
        case 'bgm':
          return a.asset ? `BGM → ${lookup.asset(a.asset)}` : 'BGMを止める';
        default:
          return a.do;
      }
    }
    default:
      return '';
  }
}

export function ScriptEditor({ phase, phaseIndex }: { phase: Phase; phaseIndex: number }) {
  const ed = useEd();
  const { sc } = ed;
  const taRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const [cursorLine, setCursorLine] = useState(1);
  const src = phase.body ?? '';
  const prog = useMemo(() => compileScript(src, sc, phase), [src, sc, phase]);
  const paragraph = sc.look.textUnit === 'paragraph';
  const lineCount = src.split('\n').length;
  const errLines = new Set(prog.errors.map((e) => e.line));

  const setSrc = (v: string) => ed.update((d) => (d.phases[phaseIndex].body = v), { coalesce: `script.${phase.id}` });

  const insert = (snippet: string, block = true) => {
    const ta = taRef.current;
    if (!ta) return;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    let text = snippet;
    if (block) {
      const before = src.slice(0, start);
      if (before && !before.endsWith('\n')) text = `\n${text}`;
      if (!src.slice(end).startsWith('\n')) text = `${text}\n`;
    }
    const next = src.slice(0, start) + text + src.slice(end);
    setSrc(next);
    requestAnimationFrame(() => {
      ta.focus();
      const pos = start + text.length - (block ? 1 : 0);
      ta.setSelectionRange(pos, pos);
    });
  };

  const wrapSel = (open: string, close: string) => {
    const ta = taRef.current;
    if (!ta) return;
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    const sel = src.slice(s, e) || '文字';
    setSrc(src.slice(0, s) + open + sel + close + src.slice(e));
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(s + open.length, s + open.length + sel.length);
    });
  };

  const updateCursor = () => {
    const ta = taRef.current;
    if (!ta) return;
    setCursorLine(src.slice(0, ta.selectionStart).split('\n').length);
  };

  const lookup = {
    asset: (id: string | null) => (id ? (sc.assets.find((a) => a.id === id)?.name ?? id) : 'なし'),
    item: (id: string) => sc.items.find((i) => i.id === id)?.name ?? id,
    char: (id: string) => sc.characters.find((c) => c.id === id)?.name ?? id,
    phase: (id: string) => sc.phases.find((p) => p.id === id)?.name ?? id,
    ho: (id: string) => (sc.handouts ?? []).find((h) => h.id === id)?.name ?? id,
  };
  const groups = [...new Set(NOTATION.map((n) => n.group))];
  const shortName = (name: string) => {
    const c = sc.characters.find((x) => x.name === name);
    if (!c) return name;
    return c.aliases?.[0] || characterNames(c).find((n) => n !== c.name && n.length <= 6) || name;
  };

  return (
    <div className="script-ed">
      <div>
        <div className="script-toolbar">
          <button className="btn btn-sm" onClick={() => wrapSel('**', '**')}>
            <b>太字</b>
          </button>
          <button className="btn btn-sm" onClick={() => wrapSel('[赤]', '[/赤]')}>
            <span className="rt-red">赤字</span>
          </button>
          <button className="btn btn-sm" onClick={() => wrapSel('[大]', '[/大]')}>
            大
          </button>
          <button className="btn btn-sm" onClick={() => wrapSel('｜', '《よみ》')}>
            ルビ
          </button>
          <span className="spacer" />
          <span className="small faint">{cursorLine}行目</span>
          <button className="btn btn-sm" onClick={() => ed.test(phase.id, cursorLine)}>
            ▶ カーソルの行からテスト
          </button>
          <button className="btn btn-sm btn-primary" onClick={() => ed.test(phase.id)}>
            ▶ このフェーズからテスト
          </button>
        </div>
        <div className="code-wrap">
          <div className="code-gutter" ref={gutterRef}>
            {Array.from({ length: lineCount }, (_, i) => (
              <div key={i} className={errLines.has(i + 1) ? 'err' : undefined}>
                {i + 1}
              </div>
            ))}
          </div>
          <textarea
            ref={taRef}
            className="code-area"
            spellCheck={false}
            value={src}
            onChange={(e) => {
              setSrc(e.target.value);
              updateCursor();
            }}
            onClick={updateCursor}
            onKeyUp={updateCursor}
            onScroll={(e) => {
              if (gutterRef.current) gutterRef.current.scrollTop = (e.target as HTMLTextAreaElement).scrollTop;
            }}
            placeholder={
              paragraph
                ? '地の文はそのまま書きます。\n\n蒼司「キャラ名に続けて「」でセリフ」\n\n空行で区切ったまとまりが、1回の「次へ」です。\n<背景:教室>'
                : 'ナレーション「ここに台本を書きます」\n蒼司「キャラ名に続けて「」でセリフ」\n@背景 教室'
            }
          />
        </div>
        {prog.errors.length > 0 && (
          <div className="err-list">
            {prog.errors.slice(0, 12).map((e, i) => (
              <div key={i}>
                {e.line}行目：{e.message}
              </div>
            ))}
          </div>
        )}
        <div className="side-h mt">
          プレビュー（「次へ」{prog.ops.filter((o) => o.k === 'say' || o.k === 'narr' || o.k === 'stop').length}回）
          <span className="faint small">　{paragraph ? '空行で区切ったまとまりごとに進みます' : '1行ごとに進みます'}（「見た目」で変えられます）</span>
        </div>
        <div className="preview-list">
          {prog.ops.map((op, i) => (
            <div key={i} className="pv-line">
              <span className="pv-ln">{op.line}</span>
              {op.k === 'say' ? (
                <span>
                  <span className="pv-name" style={{ color: sc.characters.find((c) => c.id === op.char)?.color ?? 'var(--muted)' }}>
                    {op.name}
                    {!op.char && <span className="faint">（NPC）</span>}
                  </span>{' '}
                  <RichText inline text={op.text} resolve={(r) => ed.assetUrl(r)} />
                </span>
              ) : op.k === 'narr' ? (
                <span className="muted">
                  <RichText inline text={op.text} resolve={(r) => ed.assetUrl(r)} />
                </span>
              ) : op.k === 'heading' ? (
                <b>■ {op.text}</b>
              ) : op.k === 'stop' ? (
                <span className="pv-cmd">
                  <b>{STOP_LABEL[op.mode]}</b>
                  {op.text ? `「${op.text}」` : ''}
                </span>
              ) : (
                <span className="pv-cmd">{opSummary(op, lookup)}</span>
              )}
            </div>
          ))}
          {prog.ops.length === 0 && <div className="empty">台本を書くと、ここにプレビューが出ます</div>}
        </div>
      </div>

      <div className="palette">
        <div className="palette-group">キャラのセリフを挿入</div>
        <div className="chips">
          {sc.characters.map((c) => (
            <button key={c.id} className="chip" style={{ borderColor: c.color }} onClick={() => insert(`${shortName(c.name)}「」`)}>
              {shortName(c.name)}
            </button>
          ))}
          <button className="chip" onClick={() => insert('ナレーション「」')}>
            ナレーション
          </button>
        </div>
        {sc.assets.some((a) => a.kind === 'image') && (
          <>
            <div className="palette-group">背景（画像の名前だけを &lt;&gt; で囲むと、画面に画像を置けます）</div>
            <div className="chips">
              {sc.assets
                .filter((a) => a.kind === 'image')
                .map((a) => (
                  <button key={a.id} className="chip" onClick={() => insert(`<背景:${a.name}>`)}>
                    {a.name}
                  </button>
                ))}
            </div>
          </>
        )}
        {sc.assets.some((a) => a.kind === 'audio') && (
          <>
            <div className="palette-group">音</div>
            <div className="chips">
              {sc.assets
                .filter((a) => a.kind === 'audio')
                .map((a) => (
                  <span key={a.id} className="row row-nowrap" style={{ gap: 2 }}>
                    <button className="chip" onClick={() => insert(`<BGM:${a.name}>`)}>
                      BGM:{a.name}
                    </button>
                    <button className="chip" onClick={() => insert(`<SE:${a.name}>`)}>
                      SE
                    </button>
                  </span>
                ))}
            </div>
          </>
        )}
        {(sc.locations ?? []).length > 0 && (
          <>
            <div className="palette-group">場所へ移動</div>
            <div className="chips">
              {(sc.locations ?? []).map((l) => (
                <button key={l.id} className="chip" onClick={() => insert(`@移動 ${l.name}`)}>
                  {l.name}
                </button>
              ))}
            </div>
          </>
        )}
        {sc.items.length > 0 && (
          <>
            <div className="palette-group">配布</div>
            <div className="chips">
              {sc.items.map((it) => (
                <button key={it.id} className="chip" onClick={() => insert(`<情報・アイテム配布:${it.name}>`)}>
                  {it.name}
                </button>
              ))}
            </div>
          </>
        )}
        {(sc.handouts ?? []).length > 0 && (
          <>
            <div className="palette-group">HO配布</div>
            <div className="chips">
              {(sc.handouts ?? []).map((h) => (
                <button key={h.id} className="chip" onClick={() => insert(`<HO配布:${h.name}>`)}>
                  {h.name}
                </button>
              ))}
            </div>
          </>
        )}
        {(sc.cutins ?? []).length > 0 && (
          <>
            <div className="palette-group">カットイン</div>
            <div className="chips">
              {(sc.cutins ?? []).map((c) => (
                <button key={c.id} className="chip" onClick={() => insert(`<カットイン:${c.name}>`, false)}>
                  {c.name}
                </button>
              ))}
            </div>
          </>
        )}
        {(phase.triggers ?? []).length > 0 && (
          <>
            <div className="palette-group">合図（このフェーズの「時間・合図で動く処理」）</div>
            <div className="chips">
              {(phase.triggers ?? []).map((t) => (
                <button key={t.id} className="chip" onClick={() => insert(`<CUE:${t.name}>`, false)}>
                  {t.name}
                </button>
              ))}
            </div>
          </>
        )}
        {sc.variables.length > 0 && (
          <>
            <div className="palette-group">変数</div>
            <div className="chips">
              {sc.variables.map((v) => (
                <button key={v.id} className="chip" onClick={() => insert(`{${v.name}}`, false)}>
                  {`{${v.name}}`}
                </button>
              ))}
            </div>
          </>
        )}
        {groups.map((g) => (
          <div key={g}>
            <div className="palette-group">{g}</div>
            {NOTATION.filter((n) => n.group === g).map((n) => (
              <div key={n.label} className="palette-item" title={n.help}>
                <span className="grow small">{n.label}</span>
                <code>{n.snippet.split('\n')[0]}</code>
                <button className="btn btn-sm" onClick={() => insert(n.snippet, !n.snippet.startsWith('**') && !n.snippet.startsWith('[') && !n.snippet.startsWith('｜') && !n.snippet.startsWith('{'))}>
                  入れる
                </button>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
