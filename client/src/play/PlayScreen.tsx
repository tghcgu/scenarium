// プレイ画面の全体レイアウト
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { PlayView, TimerV } from '../../../shared/protocol';
import { PHASE_KIND_ICON } from '../../../shared/scenario';
import { type AppConfig, api } from '../lib/api';
import { audio } from '../lib/audio';
import type { Act, ConnStatus, PopupFx, RoomHandle } from '../lib/room';
import { cx, fmtTime } from '../lib/util';
import { Modal } from '../ui/Modal';
import { RichText } from '../ui/RichText';
import { GmPanel } from './GmPanel';
import { CharactersPanel, ChatPanel, DocsPanel, ItemModal, LogPanel, NotesPanel } from './SidePanel';
import { charOf, Stage } from './Stage';

type Tab = 'docs' | 'chars' | 'chat' | 'log' | 'notes' | 'gm';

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
      {!timer.running && '⏸ '}
      {fmtTime(left)}
    </span>
  );
}

function AudioControl() {
  const state = useSyncExternalStore(
    (f) => audio.subscribe(f),
    () => `${audio.muted}|${audio.volume}|${audio.unlocked}`,
  );
  void state;
  return (
    <span className="row row-nowrap" style={{ gap: 4 }}>
      <button className="icon-btn" title={audio.muted ? '音を出す' : 'ミュート'} onClick={() => audio.toggleMute()}>
        {audio.muted ? '🔇' : '🔊'}
      </button>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={audio.volume}
        onChange={(e) => audio.setVolume(Number(e.target.value))}
        style={{ width: 70, accentColor: 'var(--accent)' }}
        title="音量"
      />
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
        <span className="logo-mark" style={{ width: 28, height: 28, fontSize: 15 }}>
          🔎
        </span>
      </a>
      <span className="play-title ellipsis">{view.room.title}</span>
      <span className="phase-pill ellipsis">
        {view.room.status === 'lobby' ? '🚪 ロビー' : view.room.status === 'ended' ? '🏁 終了' : ph ? `${PHASE_KIND_ICON[ph.kind]} ${ph.name}` : '―'}
      </span>
      <Timer timer={view.timer} now={now} />
      <span className="spacer" />
      <span className="me-chip">
        {me?.avatar ? <img className="avatar" src={me.avatar} alt="" /> : <span className="avatar">{view.me.name.slice(0, 1)}</span>}
        <span className="ellipsis" style={{ maxWidth: 180 }}>
          {view.me.name}
          {ch ? <span style={{ color: ch.color }}>（{ch.name}）</span> : null}
        </span>
        <span className="badge">{view.me.role === 'gm' ? 'GM' : view.me.role === 'spectator' ? '観戦' : view.me.host ? '進行役' : 'プレイヤー'}</span>
      </span>
      <AudioControl />
      <span className={cx('dot', status === 'connected' && 'dot-on')} title={status === 'connected' ? '接続中' : '再接続中…'} />
    </header>
  );
}

function BottomBar({ view, act }: { view: PlayView; act: Act }) {
  const r = view.ready;
  const s = view.script;
  const discordLinked = !!view.room.discord?.linked;
  return (
    <div className="play-bottom">
      {view.test && (
        <span className="testbar">
          🧪 テストプレイ　視点：
          <select className="select select-sm" style={{ width: 'auto' }} value={view.test.viewAs} onChange={(e) => void act({ t: 'test.viewAs', memberId: e.target.value })}>
            {view.test.options.map((o) => (
              <option key={o.memberId} value={o.memberId}>
                {o.label}
              </option>
            ))}
          </select>
        </span>
      )}
      {discordLinked && view.me.role === 'player' && view.room.status === 'playing' && (
        <span className="row" style={{ gap: 4 }}>
          <button className="btn btn-sm btn-ghost" title="Discordの全体ボイスチャンネルへ移動" onClick={() => void act({ t: 'voice', target: 'main' })}>
            🔊 全体へ
          </button>
          {view.room.discord?.channels && view.me.charId && (
            <button className="btn btn-sm btn-ghost" title="自分のキャラの個室ボイスへ移動" onClick={() => void act({ t: 'voice', target: 'private' })}>
              🔒 個室へ
            </button>
          )}
        </span>
      )}
      <span className="spacer" />
      {r.enabled && (
        <>
          <span className="ready-count">
            準備完了 {r.count}/{r.total}
          </span>
          <button className={cx('btn btn-lg', r.mine ? 'btn-success' : '')} onClick={() => void act({ t: 'ready', value: !r.mine })}>
            {r.mine ? '✔ 準備完了（取り消す）' : '準備完了'}
          </button>
        </>
      )}
      {view.canAdvance && (
        <button className="btn btn-lg btn-primary" onClick={() => void act({ t: 'advance' })} title={s && !s.done ? 'スペースキーでも進めます' : undefined}>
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
  const { act, now, popups, dismissPopup, status } = room;
  const view = room.view!;
  const control = view.me.control;
  const [tab, setTab] = useState<Tab>(control ? 'gm' : 'docs');
  const [openItem, setOpenItem] = useState<string | null>(null);
  const [publicUrl, setPublicUrl] = useState(location.origin);
  const lastChat = view.chat.findLast((c) => c.kind !== 'system');
  const [seenChat, setSeenChat] = useState(lastChat?.id);
  const [seenItems, setSeenItems] = useState(view.items.length);

  useEffect(() => {
    api<AppConfig>('GET', '/api/config')
      .then((c) => setPublicUrl(c.publicUrl))
      .catch(() => {});
  }, []);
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
    if (tab === 'chat') setSeenChat(lastChat?.id);
    if (tab === 'docs') setSeenItems(view.items.length);
  }, [tab, lastChat?.id, view.items.length]);
  useEffect(() => {
    if (!control && tab === 'gm') setTab('docs');
  }, [control, tab]);

  const unreadChat = tab !== 'chat' && lastChat && lastChat.id !== seenChat && lastChat.from !== view.me.memberId;
  const newItems = tab !== 'docs' && view.items.length > seenItems;
  const inviteUrl = `${publicUrl}/r/${view.room.code}`;
  const item = openItem ? (view.items.find((i) => i.id === openItem) ?? view.gm?.items.find((i) => i.id === openItem)) : undefined;
  const popup = popups[0];

  const tabs: [Tab, string, boolean?][] = [
    ['docs', '資料', newItems],
    ['chars', 'キャラ'],
    ['chat', 'チャット', !!unreadChat],
    ['log', 'ログ'],
    ['notes', 'メモ'],
  ];
  if (control) tabs.unshift(['gm', view.me.gm ? 'GM' : '進行']);

  return (
    <div className="play">
      <TopBar view={view} now={now} status={status} />
      <div className="play-main">
        <div className="play-center">
          <div className="stage-wrap">
            <Stage view={view} act={act} now={now} inviteUrl={inviteUrl} onOpenItem={setOpenItem} />
          </div>
          <BottomBar view={view} act={act} />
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
          <div className="side-body" style={tab === 'chat' ? { display: 'flex', flexDirection: 'column' } : undefined}>
            {tab === 'gm' && control && <GmPanel view={view} act={act} inviteUrl={inviteUrl} />}
            {tab === 'docs' && <DocsPanel view={view} onOpenItem={setOpenItem} />}
            {tab === 'chars' && <CharactersPanel view={view} act={act} />}
            {tab === 'chat' && <ChatPanel view={view} act={act} />}
            {tab === 'log' && <LogPanel view={view} />}
            {tab === 'notes' && <NotesPanel view={view} act={act} />}
          </div>
        </aside>
      </div>
      {item && <ItemModal item={item} view={view} act={act} onClose={() => setOpenItem(null)} />}
      {popup && !item && <PopupModal key={popup.id} popup={popup} view={view} act={act} onClose={() => dismissPopup(popup.id)} />}
      {status === 'disconnected' && <div className="connection-bar">⚠ 接続が切れました。再接続しています…</div>}
    </div>
  );
}
