// プレイ画面の全体レイアウト
import { useEffect, useState } from 'react';
import type { PlayView, TimerV } from '../../../shared/protocol';
import { audio } from '../lib/audio';
import type { Act, ConnStatus, PopupFx, RoomHandle } from '../lib/room';
import { cx, fmtTime } from '../lib/util';
import { Modal } from '../ui/Modal';
import { RichText } from '../ui/RichText';
import { GmPanel } from './GmPanel';
import { HudLayer, PANEL_TITLE, type PanelKind } from './Hud';
import { MultiView } from './MultiView';
import { SettingsBody, SettingsMenu } from './Settings';
import { CharactersPanel, DocsPanel, ItemModal, LogPanel } from './SidePanel';
import { charOf, Stage } from './Stage';

type Tab = 'docs' | 'chars' | 'log' | 'gm';

function Timer({ timer, now }: { timer: TimerV; now: () => number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const i = setInterval(() => tick((x) => x + 1), 250);
    return () => clearInterval(i);
  }, []);
  if (!timer.running && !timer.remaining) return null;
  const left = timer.running && timer.endsAt ? timer.endsAt - now() : (timer.remaining ?? 0);
  return (
    <span className={cx('timer', timer.running && left < 60000 && 'timer-low', !timer.running && 'timer-paused')} title="残り時間">
      {!timer.running && '停止中 '}
      {fmtTime(left)}
    </span>
  );
}

function TopBar({ view, now, status }: { view: PlayView; now: () => number; status: ConnStatus }) {
  const ph = view.phase;
  const me = view.members.find((m) => m.id === view.me.memberId);
  const ch = charOf(view, view.me.charId);
  return (
    <header className="play-top">
      <a className="logo" href="/" style={{ fontSize: 16 }} title="トップへ">
        <span className="logo-mark" style={{ width: 28, height: 28, fontSize: 16 }}>
          謎
        </span>
      </a>
      <span className="play-title ellipsis">{view.room.title}</span>
      <span className="phase-pill ellipsis">
        {view.room.status === 'lobby' ? 'ロビー' : view.room.status === 'ended' ? '終了' : ph ? ph.name : '―'}
      </span>
      <Timer timer={view.timer} now={now} />
      <span className="spacer" />
      <span className="me-chip">
        {me?.avatar ? <img className="avatar" src={me.avatar} alt="" /> : <span className="avatar">{view.me.name.slice(0, 1)}</span>}
        <span className="ellipsis" style={{ maxWidth: 180 }}>
          {view.me.name}
          {ch ? <span style={{ color: ch.color }}>（{ch.name}）</span> : null}
        </span>
        <span className="badge">{view.me.role === 'gm' ? 'GM' : view.me.role === 'spectator' ? '観戦' : 'プレイヤー'}</span>
      </span>
      <SettingsMenu />
      <span className={cx('dot', status === 'connected' && 'dot-on')} title={status === 'connected' ? '接続中' : '再接続中…'} />
    </header>
  );
}

function BottomBar({ view, act, setViewAs, multi, setMulti }: { view: PlayView; act: Act; setViewAs: (id: string | undefined) => void; multi: boolean; setMulti: (v: boolean) => void }) {
  const r = view.ready;
  const s = view.script;
  const discordLinked = !!view.room.discord?.linked;
  return (
    <div className="play-bottom">
      {view.test && (
        <span className="testbar">
          テストプレイ
          {view.test.options.length > 1 && (
            <button
              className="btn btn-sm"
              onClick={() => {
                setViewAs(undefined);
                setMulti(!multi);
              }}
            >
              {multi ? '1人ずつ見る' : '全員の画面を並べる'}
            </button>
          )}
          {!multi && (
            <>
              視点：
              <select className="select select-sm" style={{ width: 'auto' }} value={view.test.viewAs} onChange={(e) => setViewAs(e.target.value === view.test!.options[0]?.memberId ? undefined : e.target.value)}>
                {view.test.options.map((o) => (
                  <option key={o.memberId} value={o.memberId}>
                    {o.label}
                  </option>
                ))}
              </select>
            </>
          )}
        </span>
      )}
      {discordLinked && view.room.discord?.mainVoiceUrl && view.me.role !== 'gm' && (
        <a className="btn btn-sm btn-ghost" href={view.room.discord.mainVoiceUrl} target="_blank" rel="noreferrer" title="Discordでボイスチャンネルを開きます。一度入れば、あとは画面の操作に合わせて自動で移動します">
          Discordのボイスに入る
        </a>
      )}
      <span className="spacer" />
      {r.enabled && (
        <>
          <span className="ready-count">
            準備完了 {r.count}/{r.total}
          </span>
          <button className={cx('btn btn-lg', r.mine ? 'btn-success' : '')} onClick={() => void act({ t: 'ready', value: !r.mine })}>
            {r.mine ? '準備完了を取り消す' : '準備完了'}
          </button>
        </>
      )}
      {view.canAdvance && (
        <button className="btn btn-lg btn-primary" onClick={() => void act({ t: 'advance', step: s && !s.done ? s.step : undefined })} title={s && !s.done ? 'スペースキーでも進めます' : undefined}>
          {view.advanceLabel ?? '次へ'} ▶
        </button>
      )}
    </div>
  );
}

function PopupModal({ popup, view, act, onClose }: { popup: PopupFx; view: PlayView; act: Act; onClose: () => void }) {
  const [detail, setDetail] = useState(false);
  const it = popup.item;
  if (detail && it) {
    const live = view.items.find((x) => x.id === it.id) ?? it;
    return <ItemModal item={live} view={view} act={act} onClose={onClose} />;
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={popup.title || it?.name || 'お知らせ'}
      size="sm"
      footer={
        <>
          {it && it.mine && (
            <button className="btn" onClick={() => setDetail(true)}>
              公開・見せる・渡す…
            </button>
          )}
          <button className="btn btn-primary" onClick={onClose} autoFocus>
            OK
          </button>
        </>
      }
    >
      {(popup.image || it?.image) && <img className="item-detail-img" src={popup.image ?? it?.image} alt="" />}
      {it && (
        <div className="mb">
          <div style={{ fontWeight: 800, marginBottom: 6 }}>{it.name}</div>
          <RichText text={it.text} />
        </div>
      )}
      {popup.text && <RichText text={popup.text} />}
    </Modal>
  );
}

export function PlayScreen({ room }: { room: RoomHandle }) {
  const { act, now, popups, dismissPopup, status, cutins, dismissCutin } = room;
  const view = room.view!;
  const control = view.me.control;
  const [tab, setTab] = useState<Tab>(control ? 'gm' : 'docs');
  const [openItem, setOpenItem] = useState<string | null>(null);
  const [seenItems, setSeenItems] = useState(view.items.length);

  useEffect(() => {
    audio.setBgm(view.bgm?.url ?? null);
  }, [view.bgm?.url]);
  useEffect(() => {
    const unlock = () => audio.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      audio.setBgm(null);
    };
  }, []);
  useEffect(() => {
    document.title = `${view.room.title} | 謎卓`;
  }, [view.room.title]);
  useEffect(() => {
    if (tab === 'docs') setSeenItems(view.items.length);
  }, [tab, view.items.length]);
  useEffect(() => {
    if (!control && tab === 'gm') setTab('docs');
  }, [control, tab]);

  const newItems = tab !== 'docs' && view.items.length > seenItems;
  const inviteUrl = `${location.origin}/r/${view.room.code}`;
  const item = openItem ? (view.items.find((i) => i.id === openItem) ?? view.gm?.items.find((i) => i.id === openItem)) : undefined;
  const popup = popups[0];

  const [panel, setPanel] = useState<PanelKind | null>(null);
  useEffect(() => {
    if (panel === 'docs') setSeenItems(view.items.length);
  }, [panel, view.items.length]);
  const panelNewItems = panel !== 'docs' && view.items.length > seenItems;
  // GMと、テストプレイ中の作者（キャラの視点に切り替えていても）は右の進行パネルつき
  const gmLayout = view.me.gm || !!view.test;
  // テストプレイ：全員の画面を並べる（最初から並べておく）
  const [multiOn, setMultiOn] = useState(true);
  const multi = !!view.test && view.test.options.length > 2 && multiOn;
  const hud = (
    <HudLayer
      view={view}
      act={act}
      now={now}
      badges={{ docs: gmLayout ? false : panelNewItems }}
      onPanel={setPanel}
      onOpenItem={setOpenItem}
    />
  );
  const modals = (
    <>
      {panel && (
        <Modal open onClose={() => setPanel(null)} title={PANEL_TITLE[panel]} size={panel === 'settings' ? 'sm' : 'md'}>
          <div className="panel-modal">
            {panel === 'docs' && <DocsPanel view={view} onOpenItem={setOpenItem} />}
            {panel === 'chars' && <CharactersPanel view={view} act={act} />}
            {panel === 'settings' && <SettingsBody />}
            {panel === 'gm' && control && <GmPanel view={view} act={act} inviteUrl={inviteUrl} />}
          </div>
        </Modal>
      )}
      {item && <ItemModal item={item} view={view} act={act} onClose={() => setOpenItem(null)} />}
      {popup && !item && <PopupModal key={popup.id} popup={popup} view={view} act={act} onClose={() => dismissPopup(popup.id)} />}
      {status === 'disconnected' && <div className="connection-bar">接続が切れました。再接続しています…</div>}
    </>
  );

  // PL（GMレスは全員PL）：画面だけ。資料・キャラ・設定などは、作者が画面に置いたボタンから開く
  if (!gmLayout)
    return (
      <div className="play-solo">
        <div className="stage-wrap">
          <Stage view={view} act={act} now={now} inviteUrl={inviteUrl} onOpenItem={setOpenItem} overlay={hud} cutins={cutins} onCutinDone={dismissCutin} />
        </div>
        {modals}
      </div>
    );

  // GM：画面＋右の進行パネル
  const tabs: [Tab, string, boolean?][] = [
    ['docs', '資料', newItems],
    ['chars', 'キャラ'],
    ['log', 'ログ'],
  ];
  if (control) tabs.unshift(['gm', view.me.gm ? 'GM' : '進行']);

  return (
    <div className="play">
      <TopBar view={view} now={now} status={status} />
      <div className="play-main">
        <div className="play-center">
          {multi ? (
            <MultiView code={view.room.code} options={view.test!.options.slice(1)} />
          ) : (
            <div className="stage-wrap">
              <Stage view={view} act={act} now={now} inviteUrl={inviteUrl} onOpenItem={setOpenItem} overlay={hud} cutins={cutins} onCutinDone={dismissCutin} />
            </div>
          )}
          <BottomBar view={view} act={act} setViewAs={room.setViewAs} multi={multi} setMulti={setMultiOn} />
        </div>
        <aside className="side">
          <div className="tabs">
            {tabs.map(([id, label, badge]) => (
              <button key={id} className={cx('tab', tab === id && 'tab-active')} onClick={() => setTab(id)}>
                {label}
                {badge && <span className="tab-dot" />}
              </button>
            ))}
          </div>
          <div className="side-body">
            {tab === 'gm' && control && <GmPanel view={view} act={act} inviteUrl={inviteUrl} />}
            {tab === 'docs' && <DocsPanel view={view} onOpenItem={setOpenItem} />}
            {tab === 'chars' && <CharactersPanel view={view} act={act} />}
            {tab === 'log' && <LogPanel view={view} />}
          </div>
        </aside>
      </div>
      {modals}
    </div>
  );
}
