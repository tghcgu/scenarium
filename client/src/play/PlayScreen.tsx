// プレイ画面の全体レイアウト
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PlayView, TimerV } from '../../../shared/protocol';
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
      {!timer.running && '停止中 '}
      {fmtTime(left)}
    </span>
  );
}

/** 設定：PLに見せるのは音量（BGM・効果音）と全画面表示だけ */
function SettingsMenu() {
  const [open, setOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(!!document.fullscreenElement);
  const ref = useRef<HTMLDivElement>(null);
  useSyncExternalStore(
    (f) => audio.subscribe(f),
    () => `${audio.bgmVolume}|${audio.seVolume}`,
  );
  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => {});
  };
  const slider = (label: string, value: number, set: (v: number) => void) => (
    <label className="settings-row">
      <span>{label}</span>
      <input type="range" min={0} max={1} step={0.05} value={value} onChange={(e) => set(Number(e.target.value))} />
      <span className="settings-val">{value > 0 ? Math.round(value * 100) : 'なし'}</span>
    </label>
  );
  return (
    <div className="settings" ref={ref}>
      <button className={cx('btn btn-sm btn-ghost', open && 'btn-on')} onClick={() => setOpen(!open)}>
        設定
      </button>
      {open && (
        <div className="settings-pop">
          {slider('BGM', audio.bgmVolume, (v) => audio.setBgmVolume(v))}
          {slider('効果音', audio.seVolume, (v) => audio.setSeVolume(v))}
          {document.fullscreenEnabled && (
            <button className="btn btn-sm btn-block" onClick={toggleFullscreen}>
              {fullscreen ? '全画面表示をやめる' : '全画面表示'}
            </button>
          )}
        </div>
      )}
    </div>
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
        <span className="badge">{view.me.role === 'gm' ? 'GM' : view.me.role === 'spectator' ? '観戦' : view.me.host ? '進行役' : 'プレイヤー'}</span>
      </span>
      <SettingsMenu />
      <span className={cx('dot', status === 'connected' && 'dot-on')} title={status === 'connected' ? '接続中' : '再接続中…'} />
    </header>
  );
}

function BottomBar({ view, act, setViewAs }: { view: PlayView; act: Act; setViewAs: (id: string | undefined) => void }) {
  const r = view.ready;
  const s = view.script;
  const discordLinked = !!view.room.discord?.linked;
  return (
    <div className="play-bottom">
      {view.test && (
        <span className="testbar">
          テストプレイ　視点：
          <select className="select select-sm" style={{ width: 'auto' }} value={view.test.viewAs} onChange={(e) => setViewAs(e.target.value === view.test!.options[0]?.memberId ? undefined : e.target.value)}>
            {view.test.options.map((o) => (
              <option key={o.memberId} value={o.memberId}>
                {o.label}
              </option>
            ))}
          </select>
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
  const lastChat = view.chat.findLast((c) => c.kind !== 'system');
  const [seenChat, setSeenChat] = useState(lastChat?.id);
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
    if (tab === 'chat') setSeenChat(lastChat?.id);
    if (tab === 'docs') setSeenItems(view.items.length);
  }, [tab, lastChat?.id, view.items.length]);
  useEffect(() => {
    if (!control && tab === 'gm') setTab('docs');
  }, [control, tab]);

  const unreadChat = tab !== 'chat' && lastChat && lastChat.id !== seenChat && lastChat.from !== view.me.memberId;
  const newItems = tab !== 'docs' && view.items.length > seenItems;
  const inviteUrl = `${location.origin}/r/${view.room.code}`;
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
          <BottomBar view={view} act={act} setViewAs={room.setViewAs} />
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
      {status === 'disconnected' && <div className="connection-bar">接続が切れました。再接続しています…</div>}
    </div>
  );
}
