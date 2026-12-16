// 資料・キャラ・ログ（PLは画面のボタンから、GMは右の欄から開く）
import { useEffect, useRef, useState } from 'react';
import type { ItemV, PlayView } from '../../../shared/protocol';
import { ITEM_KIND_LABEL } from '../../../shared/scenario';
import type { Act } from '../lib/room';
import { cx, fmtClock } from '../lib/util';
import { Modal } from '../ui/Modal';
import { RichText } from '../ui/RichText';
import { Missions } from './Missions';
import { ProgramButtons } from './ProgramButtons';
import { charOf, memberName } from './Stage';

const KIND_TAG = { info: '情報', item: '物品', material: '資料' } as const;

export function ItemCard({ item, view, onOpen }: { item: ItemV; view: PlayView; onOpen: () => void }) {
  return (
    <button className="item-card" onClick={onOpen}>
      {item.image ? (
        <div className="item-card-img">
          <img src={item.image} alt="" />
        </div>
      ) : (
        <div className="item-card-noimg">{KIND_TAG[item.kind]}</div>
      )}
      <div className="item-card-body">
        <div className="item-card-name">{item.name}</div>
        <div className="item-card-meta">
          <span className="badge">{ITEM_KIND_LABEL[item.kind]}</span>
          {item.public && <span className="badge badge-green">公開</span>}
          {item.mine && !item.public && <span className="badge badge-accent">所持</span>}
          {!item.mine && !item.public && item.holder && view.me.gm && <span className="badge">{charOf(view, item.holder)?.name}</span>}
        </div>
      </div>
    </button>
  );
}

export function ItemModal({ item, view, act, onClose }: { item: ItemV; view: PlayView; act: Act; onClose: () => void }) {
  const [mode, setMode] = useState<'none' | 'share' | 'give'>('none');
  const [targets, setTargets] = useState<string[]>([]);
  const others = view.characters.filter((c) => c.playable && c.id !== view.me.charId);
  const canAct = item.mine && view.room.status === 'playing';
  const use = async (action: string) => {
    const result = await act({ t: 'item.use', item: item.id, action });
    if (result.ok) onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={
        <span className="row">
          <span className="kind-tag">{KIND_TAG[item.kind]}</span> {item.name}
          {item.public && <span className="badge badge-green">公開中</span>}
        </span>
      }
      footer={
        canAct ? (
          mode === 'none' ? (
            <>
              {item.revealable && !item.public && (
                <button
                  className="btn btn-primary"
                  onClick={async () => {
                    if (!confirm(`「${item.name}」を全員に公開します。よろしいですか？`)) return;
                    if ((await act({ t: 'item.reveal', item: item.id })).ok) onClose();
                  }}
                >
                  全員に公開
                </button>
              )}
              {item.showable !== false && !item.public && (
                <button className="btn" onClick={() => setMode('share')}>
                  見せる
                </button>
              )}
              {item.transferable && (
                <button className="btn" onClick={() => setMode('give')}>
                  渡す
                </button>
              )}
            </>
          ) : (
            <>
              <button className="btn" onClick={() => setMode('none')}>
                戻る
              </button>
              <button
                className="btn btn-primary"
                disabled={!targets.length}
                onClick={async () => {
                  const r =
                    mode === 'share'
                      ? await act({ t: 'item.share', item: item.id, to: targets })
                      : await act({ t: 'item.give', item: item.id, to: targets[0] });
                  if (r.ok) onClose();
                }}
              >
                {mode === 'share' ? '見せる' : '渡す'}
              </button>
            </>
          )
        ) : undefined
      }
    >
      {item.image && <div className="card-hotspots">
        <img src={item.image} alt={item.name} />
        {item.actions?.map(({ id, label, hotspot: h }) => h && (
          <button key={id} aria-label={label} className="btn" style={{
            left: `${h.x * 100}%`, top: `${h.y * 100}%`, width: `${h.width * 100}%`, height: `${h.height * 100}%`,
            zIndex: h.priority, opacity: h.presentationMode === 'invisible' ? 0 : 1,
          }} onClick={() => void use(id)}>
            {h.presentationMode === 'image' && h.image ? <img src={h.image} alt="" style={{ width: '100%', height: '100%' }} /> : label}
          </button>
        ))}
      </div>}
      <RichText text={item.text || '（本文なし）'} />
      <div className="row mt">
        {item.public && view.room.allowSpotlight && !view.room.watching && <button className="btn" onClick={async () => {
          if ((await act({t:'item.spotlight', item:item.id})).ok) onClose();
        }}>注目する</button>}
        {item.actions?.map((a) => !a.hotspot && <button key={a.id} className="btn btn-primary" onClick={() => void use(a.id)}>{a.label}</button>)}
      </div>
      {mode !== 'none' && (
        <div className="mt">
          <div className="field-label mb">{mode === 'share' ? '誰に見せますか？（複数可・自分は持ったまま）' : '誰に渡しますか？（手元からなくなります）'}</div>
          <div className="row">
            {others.map((c) => (
              <label key={c.id} className="check">
                <input
                  type={mode === 'share' ? 'checkbox' : 'radio'}
                  name="target"
                  checked={targets.includes(c.id)}
                  onChange={(e) => setTargets(mode === 'share' ? (e.target.checked ? [...targets, c.id] : targets.filter((x) => x !== c.id)) : [c.id])}
                />
                {c.name}
                {c.memberId ? `（${memberName(view, c.memberId)}）` : ''}
              </label>
            ))}
          </div>
        </div>
      )}
      {item.shared.length > 0 && item.mine && <div className="small muted mt">見せた相手：{item.shared.map((id) => charOf(view, id)?.name).join('、')}</div>}
    </Modal>
  );
}

// ---------------------------------------------------------------- 資料
export function DocsPanel({ view, onOpenItem }: { view: PlayView; onOpenItem: (id: string) => void }) {
  const mineHo = view.handouts.find((h) => h.charId === view.me.charId);
  const otherHo = view.handouts.filter((h) => h.charId !== view.me.charId);
  const [tab, setTab] = useState('');
  const tabs = [...new Set(view.items.map((i) => i.tab).filter((t): t is string => !!t))];
  const items = tabs.includes(tab) ? view.items.filter((i) => i.tab === tab) : view.items;
  const mine = items.filter((i) => i.mine);
  const shared = items.filter((i) => !i.mine && !i.public && view.me.charId && i.shared.includes(view.me.charId));
  const pub = items.filter((i) => i.public && !i.mine);
  const gmOthers = view.me.gm || view.room.watching || view.room.revealAll ? items.filter((i) => !i.mine && !i.public && !(view.me.charId && i.shared.includes(view.me.charId))) : [];
  const me = charOf(view, view.me.charId);
  return (
    <div>
      <ProgramButtons programs={view.room.programs} place="docs" />
      {view.room.guide && <details className="doc-box mb" open><summary>進行ガイド</summary><RichText text={view.room.guide} /></details>}
      {view.review && <div className="side-section">
        <div className="side-h">読み合わせの振り返り</div>
        {view.review.map((r) => <details key={r.id} className="doc-box"><summary>{r.name}</summary>
          {r.lines.map((line, i) => <RichText key={i} text={line} />)}
        </details>)}
      </div>}
      {me && (
        <div className="side-section">
          <div className="side-h">あなたのキャラクター</div>
          <div className="char-row mine">
            <div className="char-thumb">{(me.face || me.portrait) && <img src={me.face ?? me.portrait} alt="" />}</div>
            <div className="grow">
              <div className="char-name" style={{ color: me.color }}>
                {me.name}
              </div>
              {view.me.vars.map((v) => (
                <div key={v.name} className="small">
                  {me.tokenImage && typeof v.value === 'number' && <img className="character-token" src={me.tokenImage} alt="" />}
                  {v.name}：<b>{typeof v.value === 'boolean' ? (v.value ? 'はい' : 'いいえ') : String(v.value)}</b>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {mineHo && (
        <div className="side-section">
          <details className="doc-box" open>
            <summary>HO（ハンドアウト）</summary>
            <RichText text={mineHo.handout || '（なし）'} />
          </details>
          {mineHo.goals && (
            <details className="doc-box" open>
              <summary>目標</summary>
              <RichText text={mineHo.goals} />
            </details>
          )}
          <Missions handout={mineHo} />
        </div>
      )}
      {view.hos.length > 0 && (
        <div className="side-section">
          <div className="side-h">配られたHO（{view.hos.filter((h) => h.given).length}）</div>
          {view.hos.map((h) => (
            <details key={h.id} className="doc-box">
              <summary>
                {h.name}
                {h.charId && view.me.gm && <span className="faint small">　{charOf(view, h.charId)?.name}</span>}
                {!h.given && <span className="faint small">　（まだ配っていない）</span>}
              </summary>
              {h.background && <img src={h.background} alt="" />}
              {h.text && <RichText text={h.text} />}
              {h.pdf && <a className="btn btn-sm" target="_blank" rel="noopener noreferrer" href={h.pdf}>PDFを開く</a>}
            </details>
          ))}
        </div>
      )}
      {!view.me.charId && view.me.vars.length > 0 && (
        <div className="side-section small">
          {view.me.vars.map((v) => (
            <div key={v.name}>
              {v.name}：<b>{String(v.value)}</b>
            </div>
          ))}
        </div>
      )}
      {tabs.length > 0 && <div className="row mb">
        {['', ...tabs].map((t) => <button className={cx('btn btn-sm', t === tab && 'btn-primary')} key={t} onClick={() => setTab(t)}>{t || 'すべて'}</button>)}
      </div>}
      <div className="side-section">
        <div className="side-h">持っている情報・アイテム（{mine.length}）</div>
        {mine.length ? (
          <div className="item-list">
            {mine.map((it) => (
              <ItemCard key={it.id} item={it} view={view} onOpen={() => onOpenItem(it.id)} />
            ))}
          </div>
        ) : (
          <div className="empty">まだありません</div>
        )}
      </div>
      {shared.length > 0 && (
        <div className="side-section">
          <div className="side-h">見せてもらった情報</div>
          <div className="item-list">
            {shared.map((it) => (
              <ItemCard key={it.id} item={it} view={view} onOpen={() => onOpenItem(it.id)} />
            ))}
          </div>
        </div>
      )}
      <div className="side-section">
        <div className="side-h">公開された情報・資料（{pub.length}）</div>
        {pub.length ? (
          <div className="item-list">
            {pub.map((it) => (
              <ItemCard key={it.id} item={it} view={view} onOpen={() => onOpenItem(it.id)} />
            ))}
          </div>
        ) : (
          <div className="empty">まだありません</div>
        )}
      </div>
      {gmOthers.length > 0 && (
        <div className="side-section">
          <div className="side-h">そのほかの情報</div>
          <div className="item-list">
            {gmOthers.map((it) => (
              <ItemCard key={it.id} item={it} view={view} onOpen={() => onOpenItem(it.id)} />
            ))}
          </div>
        </div>
      )}
      {otherHo.length > 0 && (
        <div className="side-section">
          <div className="side-h">{view.me.gm ? '全員のHO（GMだけに見えています）' : '全員のHO（感想戦）'}</div>
          {otherHo.map((h) => (
            <details key={h.charId} className="doc-box">
              <summary>{charOf(view, h.charId)?.name}</summary>
              <RichText text={h.handout} />
              <Missions handout={h} />
              {h.goals && (
                <>
                  <div className="side-h mt">目標</div>
                  <RichText text={h.goals} />
                </>
              )}
            </details>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- キャラ
export function CharactersPanel({ view, act }: { view: PlayView; act: Act }) {
  const canChoose = view.me.role === 'player' && (view.room.status === 'lobby' || view.phase?.kind === 'charSelect');
  if (!view.characters.length) return <div className="empty">このシナリオにはキャラクターがいません</div>;
  return (
    <div className="char-list">
      {view.characters.filter((c) => c.showInCast !== false || (c.playable && canChoose)).map((c) => {
        const mine = view.me.charId === c.id;
        const member = c.memberId ? view.members.find((m) => m.id === c.memberId) : undefined;
        return (
          <div key={c.id} className={cx('char-row', mine && 'mine')}>
            <div className="char-thumb">{(c.face || c.portrait) && <img src={c.face ?? c.portrait} alt="" />}</div>
            <div className="grow">
              <div className="row">
                <span className="char-name" style={{ color: c.color }}>
                  {c.name}
                </span>
                {!c.playable && <span className="badge">NPC</span>}
                {mine && <span className="badge badge-yellow">あなた</span>}
              </div>
              {c.kana && <div className="char-kana">{c.kana}</div>}
              {c.playable && (
                <div className="small muted">
                  {member ? (
                    <>
                      <span className={cx('dot', member.online && 'dot-on')} /> {member.name}
                    </>
                  ) : (
                    '担当者なし'
                  )}
                </div>
              )}
              {c.profile && (
                <div className="small mt" style={{ marginTop: 6 }}>
                  <RichText text={c.profile} />
                </div>
              )}
              {canChoose && c.playable && (
                <div className="mt" style={{ marginTop: 6 }}>
                  {mine ? (
                    <button className="btn btn-sm" onClick={() => void act({ t: 'chooseChar', charId: null })}>
                      選択をやめる
                    </button>
                  ) : !member ? (
                    <button className="btn btn-sm btn-primary" onClick={() => void act({ t: 'chooseChar', charId: c.id })}>
                      このキャラにする
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- チャット
export function LogPanel({ view }: { view: PlayView }) {
  const logRef = useRef<HTMLDivElement>(null);
  const last = view.log[view.log.length - 1]?.id;
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [last]);
  return (
    <div ref={logRef}>
      {view.log.length === 0 && <div className="empty">まだ記録はありません</div>}
      {view.log.map((l) => (
        <div key={l.id} className="log-entry">
          <span className="msg-time">{fmtClock(l.ts)}</span>
          <span>{l.text}</span>
        </div>
      ))}
    </div>
  );
}

