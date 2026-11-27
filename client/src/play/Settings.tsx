// 設定：PLに見せるのは音量（BGM・効果音）と全画面表示だけ
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { audio } from '../lib/audio';
import { cx } from '../lib/util';

export function SettingsBody() {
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
      {document.fullscreenEnabled && (
        <button className="btn btn-sm btn-block" onClick={toggleFullscreen}>
          {fullscreen ? '全画面表示をやめる' : '全画面表示'}
        </button>
      )}
    </>
  );
}

/** GMの画面の上のバーに置く「設定」ボタン */
export function SettingsMenu() {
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
          <SettingsBody />
        </div>
      )}
    </div>
  );
}
