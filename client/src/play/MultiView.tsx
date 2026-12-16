// テストプレイ：全員の画面を1つの画面に並べる。それぞれの画面で、そのキャラとして操作できる
import { useState } from 'react';
import { useRoom } from '../lib/room';
import { RichText } from '../ui/RichText';
import { Modal } from '../ui/Modal';
import { HudLayer, PANEL_TITLE, type PanelKind } from './Hud';
import { SettingsBody } from './Settings';
import { CharactersPanel, DocsPanel, ItemModal } from './SidePanel';
import { charOf, Stage } from './Stage';

function Pane({ code, memberId, label }: { code: string; memberId: string; label: string }) {
  const room = useRoom(code, true, { as: memberId, pane: true });
  const { view, act, now, popups, dismissPopup, cutins, dismissCutin } = room;
  const [panel, setPanel] = useState<PanelKind | null>(null);
  const [openItem, setOpenItem] = useState<string | null>(null);
  if (!view)
    return (
      <div className="multi-pane">
        <div className="multi-label">{label}</div>
        <div className="multi-loading">読み込み中…</div>
      </div>
    );
  const ch = charOf(view, view.me.charId);
  const item = openItem ? view.items.find((i) => i.id === openItem) : undefined;
  const popup = popups[0];
  return (
    <div className="multi-pane">
      <div className="multi-label">
        <b style={{ color: ch?.color }}>{label}</b>
        {view.location && <span className="muted">{view.location.name}</span>}
        {view.script?.myTurn && <span className="badge badge-accent">あなたの番</span>}
        {view.ready.enabled && view.ready.mine && <span className="badge badge-green">準備完了</span>}
      </div>
      <div className="stage-wrap multi-stage">
        <Stage
          view={view}
          act={act}
          now={now}
          inviteUrl=""
          onOpenItem={setOpenItem}
          overlay={<HudLayer view={view} act={act} now={now} badges={{}} onPanel={setPanel} onOpenItem={setOpenItem} />}
          cutins={cutins}
          onCutinDone={dismissCutin}
        />
      </div>
      {/* ポップアップは、その人の画面の中に小さく出す */}
      {popup && (
        <div className="multi-popup" onClick={() => dismissPopup(popup.id)} title="クリックで閉じる">
          <b>{popup.title || popup.item?.name || 'お知らせ'}</b>
          {popup.text && <RichText text={popup.text} />}
          {popup.item?.text && !popup.text && <RichText text={popup.item.text} />}
        </div>
      )}
      {panel && (
        <Modal open onClose={() => setPanel(null)} title={`${label}：${PANEL_TITLE[panel]}`} size={panel === 'settings' ? 'sm' : 'md'}>
          <div className="panel-modal">
            {panel === 'docs' && <DocsPanel view={view} onOpenItem={setOpenItem} />}
            {panel === 'chars' && <CharactersPanel view={view} act={act} />}
            {panel === 'settings' && <SettingsBody view={view} act={act} />}
          </div>
        </Modal>
      )}
      {item && <ItemModal item={item} view={view} act={act} onClose={() => setOpenItem(null)} />}
    </div>
  );
}

/** 全員の画面（テストプレイの仮の参加者ぶん） */
export function MultiView({ code, options }: { code: string; options: { memberId: string; label: string }[] }) {
  const cols = options.length <= 1 ? 1 : options.length <= 4 ? 2 : 3;
  return (
    <div className="multi-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <Pane key={o.memberId} code={code} memberId={o.memberId} label={o.label} />
      ))}
    </div>
  );
}
