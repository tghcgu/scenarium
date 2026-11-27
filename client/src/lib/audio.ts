// BGM・効果音。ブラウザは最初にクリックされるまで音を出せないので、それまでは待つ。
// 音量はBGMと効果音で別々（0で無音）。この端末に覚えておく
type Listener = () => void;

function stored(key: string, fallback: number) {
  const v = Number(localStorage.getItem(key));
  return localStorage.getItem(key) != null && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;
}
// 以前の「音量・ミュート」の設定を引き継ぐ
const legacy = localStorage.getItem('nz:muted') === '1' ? 0 : stored('nz:volume', 0.6);

class AudioManager {
  private bgm = new Audio();
  private currentUrl: string | null = null;
  unlocked = false;
  bgmVolume = stored('nz:bgm', legacy);
  seVolume = stored('nz:se', legacy);
  private listeners = new Set<Listener>();

  constructor() {
    this.bgm.loop = true;
    this.apply();
  }

  subscribe(fn: Listener) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  private emit() {
    for (const l of this.listeners) l();
  }
  private apply() {
    this.bgm.volume = this.bgmVolume * 0.7;
  }

  unlock() {
    if (this.unlocked) return;
    this.unlocked = true;
    if (this.currentUrl) this.bgm.play().catch(() => {});
    this.emit();
  }

  setBgm(url: string | null) {
    if (url === this.currentUrl) return;
    this.currentUrl = url;
    if (!url) {
      this.bgm.pause();
      this.bgm.removeAttribute('src');
      return;
    }
    this.bgm.src = url;
    if (this.unlocked) this.bgm.play().catch(() => {});
  }

  se(url: string) {
    if (!this.unlocked || this.seVolume <= 0) return;
    const a = new Audio(url);
    a.volume = this.seVolume;
    a.play().catch(() => {});
  }

  setBgmVolume(v: number) {
    this.bgmVolume = v;
    localStorage.setItem('nz:bgm', String(v));
    this.apply();
    this.emit();
  }
  setSeVolume(v: number) {
    this.seVolume = v;
    localStorage.setItem('nz:se', String(v));
    this.emit();
  }
}

export const audio = new AudioManager();
