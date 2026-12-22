// プレイ画面の全体レイアウト
import { APP_MARK, APP_NAME } from '../../../shared/brand';
import './theme.css';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { PlayView, TimerV } from '../../../shared/protocol';
import { audio } from '../lib/audio';
import type { Act, ConnStatus, PopupFx, RoomHandle } from '../lib/room';
import { cx, fmtTime } from '../lib/util';
import { Modal } from '../ui/Modal';
import { RichText } from '../ui/RichText';
import { CallPrompt } from './CallUi';
import { GmPanel } from './GmPanel';
import { HudLayer, PANEL_TITLE, type PanelKind } from './Hud';
import { MultiView } from './MultiView';
import { Paused, SettingsBody, SettingsMenu } from './Settings';
import './play-tools.css';
import { CharactersPanel, DocsPanel, ItemModal, LogPanel } from './SidePanel';
import { charOf, Stage, useHold } from './Stage';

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

function TopBar({ view, act, now, status }: { view: PlayView; act: Act; now: () => number; status: ConnStatus }) {
  const ph = view.phase;
  const me = view.members.find((m) => m.id === view.me.memberId);
  const ch = charOf(view, view.me.charId);
  return (
    <header className="play-top">
      <a className="logo" href="/" style={{ fontSize: 16 }} title="トップへ">
        <span className="logo-mark" style={{ width: 28, height: 28, fontSize: 16 }}>
          {APP_MARK}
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
      <SettingsMenu view={view} act={act} />
      <span className={cx('dot', status === 'connected' && 'dot-on')} title={status === 'connected' ? '接続中' : '再接続中…'} />
    </header>
  );
}

function PhoneFrame({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const resize = new ResizeObserver(([e]) => setScale(Math.min(1, e.contentRect.width / 844, e.contentRect.height / 390)));
    resize.observe(ref.current!);
    return () => resize.disconnect();
  }, []);
  return <div className="test-phone" ref={ref}><div className="play-solo" style={{ transform: `scale(${scale})` }}>
    <div className="stage-wrap">{children}</div>
  </div></div>;
}

function TestBar({ room, multi, setMulti, phone, setPhone }: {
  room: RoomHandle; multi: boolean; setMulti: (v: boolean) => void; phone: boolean; setPhone: (v: boolean) => void;
}) {
  const { act, setViewAs } = room;
  const view = room.view!;
  const test = view.test!;
  const solo = view.room.solo;
  const [endings, setEndings] = useState(false);
  return (
    <div className="testbar" role="toolbar" aria-label={solo ? '1人用' : 'テストプレイ'}>
      <b>{solo ? '1人用' : 'テストプレイ'}</b>
      {!solo && test.options.length > 2 && <button className="btn btn-sm" onClick={() => {
        setViewAs(undefined);
        setPhone(false);
        setMulti(!multi);
      }}>{multi ? '1人ずつ見る' : '全員の画面を並べる'}</button>}
      {!multi && <select className="select select-sm" aria-label="視点" value={test.viewAs} onChange={(e) => setViewAs(e.target.value === test.options[0]?.memberId ? undefined : e.target.value)}>
        {test.options.map((o) => <option key={o.memberId} value={o.memberId}>{o.label}</option>)}
      </select>}
      {!solo && <>
        <select className="select select-sm" aria-label="GMの有無" value={view.room.mode} onChange={(e) => void act({ t: 'test.mode', mode: e.target.value === 'gm' ? 'gm' : 'gmless' })}>
          <option value="gm">GMあり</option><option value="gmless">GMレス</option>
        </select>
        <button className={cx('btn btn-sm', phone && 'btn-on')} aria-pressed={phone} onClick={() => {
          setMulti(false);
          if (!phone && multi) setViewAs(test.options[1]?.memberId);
          setPhone(!phone);
        }}>{phone ? '通常の大きさ' : 'スマホ 844 × 390'}</button>
      </>}
      {view.room.status === 'playing' && <>
        {!solo && [-60, 60].map((seconds) => <button key={seconds} className="btn btn-sm" disabled={view.timer.total == null}
          onClick={() => void act({ t: 'gm.timer', op: 'add', seconds })}>{seconds > 0 ? '＋' : '−'}1分</button>)}
        <button className="btn btn-sm" onClick={() => void act({ t: 'gm.next' })}>{view.phase?.gate ? '確認を終える' : '次のフェーズへ'} ▶</button>
      </>}
      {solo && <>
        <button className="btn btn-sm" onClick={() => setEndings(true)}>エンディング一覧</button>
        <span className="muted small">この端末に自動保存</span>
        {endings && <Modal open onClose={() => setEndings(false)} title="エンディング一覧" size="sm">
          {solo.endings.map((p) => <p key={p.id}>{p.reached ? '✓ ' + p.name : '未到達'}</p>)}
          {!solo.endings.length && <p>登録されたエンディングはありません。</p>}
        </Modal>}
      </>}
    </div>
  );
}

function BottomBar({ view, act, now }: { view: PlayView; act: Act; now: () => number }) {
  const r = view.ready;
  const s = view.script;
  const hold = useHold(view, now) && view.me.role !== 'gm' && !!s && !s.done;
  const discordLinked = !!view.room.discord?.linked;
  return (
    <div className="play-bottom">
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
        <button className="btn btn-lg btn-primary" disabled={hold} onClick={() => void act({ t: 'advance', step: s && !s.done ? s.step : undefined })} title={s && !s.done ? 'スペースキーでも進めます' : undefined}>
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
    audio.setBgm(view.bgm?.url ?? null, view.bgm?.settings);
  }, [view.bgm?.url]);
  useEffect(() => {
    const unlock = () => audio.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      audio.setBgm(null);
      audio.stopSe(null);
    };
  }, []);
  useEffect(() => {
    document.title = `${view.room.title} | ${APP_NAME}`;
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
  const review = !view.test && (view.room.watching || (view.room.status === 'ended' && view.room.revealAll));
  const gmLayout = view.me.gm || !!view.test || !!review;
  // テストプレイ：全員の画面を並べる（最初から並べておく）
  const [multiOn, setMultiOn] = useState(true);
  const [phone, setPhone] = useState(false);
  const multi = !view.room.solo && !!view.test && view.test.options.length > 2 && multiOn;
  if (view.room.pause) return <Paused view={view} act={act} />;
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
      <CallPrompt view={view} />
      {panel && (
        <Modal open onClose={() => setPanel(null)} title={PANEL_TITLE[panel]} size={panel === 'settings' ? 'sm' : 'md'}>
          <div className="panel-modal">
            {panel === 'docs' && <DocsPanel view={view} onOpenItem={setOpenItem} />}
            {panel === 'chars' && <CharactersPanel view={view} act={act} />}
            {panel === 'settings' && <SettingsBody view={view} act={act} />}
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
        {view.room.status === 'playing' && !view.hud.some((e) => e.sys === 'settings') && (
          <button className="btn btn-sm settings-backup" onClick={() => setPanel('settings')}>設定</button>
        )}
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
      <div>
        <TopBar view={view} act={act} now={now} status={status} />
        {review && <div className="testbar">
          {view.room.watching ? '観戦専用' : '感想戦'}
          <select className="select select-sm" aria-label="視点" value={view.room.perspective ?? ''} onChange={(e) => room.setViewAs(e.target.value || undefined)}>
            <option value="">{view.room.watching ? 'GMの視点' : '自分の視点'}</option>
            {view.members.filter((m) => m.role === 'player').map((m) => <option key={m.id} value={m.id}>{charOf(view, m.charId)?.name ?? m.name}</option>)}
          </select>
        </div>}
        {view.test && <TestBar room={room} multi={multi} setMulti={setMultiOn} phone={phone} setPhone={setPhone} />}
      </div>
      <div className="play-main">
        <div className="play-center">
          {multi ? (
            <MultiView code={view.room.code} options={view.test!.options.slice(1)} />
          ) : phone ? (
            <PhoneFrame>
              <Stage view={view} act={act} now={now} inviteUrl={inviteUrl} onOpenItem={setOpenItem} overlay={hud} cutins={cutins} onCutinDone={dismissCutin} />
            </PhoneFrame>
          ) : (
            <div className="stage-wrap">
              <Stage view={view} act={act} now={now} inviteUrl={inviteUrl} onOpenItem={setOpenItem} overlay={hud} cutins={cutins} onCutinDone={dismissCutin} />
            </div>
          )}
          <BottomBar view={view} act={act} now={now} />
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
