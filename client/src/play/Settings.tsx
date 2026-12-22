// 設定と緊急停止。通常のタイマー操作と区別する。
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PlayView } from '../../../shared/protocol';
import type { Act } from '../lib/room';
import { audio } from '../lib/audio';
import { cx } from '../lib/util';
import { RichText } from '../ui/RichText';
import { CallButton, CallSettings } from './CallUi';

type Controls = { view: PlayView; act: Act };

export function PauseControls({ view, act }: Controls) {
  const { room, me } = view;
  if (room.status !== 'playing' || !(view.test || me.gm || (room.mode === 'gmless' && me.role === 'player'))) return null;
  const canSuspend = !room.test && (me.gm || me.host);
  if (room.pause) {
    const kind = room.pause.kind;
    if (kind === 'suspend' && !canSuspend) return null;
    return <button className="btn btn-primary" onClick={() => void act({ t: 'pause', kind, resume: true })}>
      {kind === 'suspend' ? '卓を再開する' : '緊急停止を解除する'}
    </button>;
  }
  return (
    <div className="row mt">
      <button className="btn btn-sm btn-danger" onClick={() => void act({ t: 'pause', kind: 'emergency', resume: false })}>緊急停止</button>
      {canSuspend && <button className="btn btn-sm" onClick={() => {
        if (confirm('全員の画面とタイマーを止めます。同じリンクからゲーム開始後30日まで再開できます。卓を中断しますか？'))
          void act({ t: 'pause', kind: 'suspend', resume: false });
      }}>卓を中断する</button>}
    </div>
  );
}

export function Paused({ view, act }: Controls) {
  const p = view.room.pause!;
  return (
    <div className="join-page">
      <div className="card join-card" role="status">
        <span className="badge">{view.room.title} ／ {view.phase?.name}</span>
        <h2>{p.kind === 'suspend' ? 'この卓は中断中です' : '緊急停止中です'}</h2>
        <p>{new Date(p.at).toLocaleString('ja-JP')}　{p.by} が停止しました。</p>
        <p>全員の画面とタイマーを止めています。</p>
        {p.kind === 'suspend' && p.expiresAt && <p>同じリンクから、{new Date(p.expiresAt).toLocaleString('ja-JP')} までに{view.room.mode === 'gm' ? 'GM' : 'ホスト'}が再開できます。</p>}
        {view.call && <div className="call-row"><CallButton view={view} /></div>}
        <PauseControls view={view} act={act} />
        <a href="/" className="btn btn-ghost">トップへ</a>
      </div>
    </div>
  );
}

export function SettingsBody({ view, act }: Controls) {
  const [fullscreen, setFullscreen] = useState(!!document.fullscreenElement);
  useSyncExternalStore(
    (f) => audio.subscribe(f),
    () => `${audio.bgmVolume}|${audio.seVolume}`,
  );
  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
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
    <>
      {slider('BGM', audio.bgmVolume, (v) => audio.setBgmVolume(v))}
      {slider('効果音', audio.seVolume, (v) => audio.setSeVolume(v))}
      <CallSettings view={view} />
      {document.fullscreenEnabled && (
        <button className="btn btn-sm btn-block" onClick={toggleFullscreen}>
          {fullscreen ? '全画面表示をやめる' : '全画面表示'}
        </button>
      )}
      {view.room.guide && <details className="mt"><summary>進行ガイド</summary><RichText text={view.room.guide} /></details>}
      <PauseControls view={view} act={act} />
    </>
  );
}

/** GMの画面の上のバーに置く「設定」ボタン */
export function SettingsMenu({ view, act }: Controls) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  return (
    <div className="settings" ref={ref}>
      <button className={cx('btn btn-sm btn-ghost', open && 'btn-on')} onClick={() => setOpen(!open)}>
        設定
      </button>
      {open && (
        <div className="settings-pop">
          <SettingsBody view={view} act={act} />
        </div>
      )}
    </div>
  );
}
