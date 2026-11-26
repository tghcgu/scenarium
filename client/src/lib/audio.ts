// BGM・効果音。ブラウザは最初にクリックされるまで音を出せないので、それまでは待つ。
type Listener = () => void;

class AudioManager {
  private bgm = new Audio();
  private currentUrl: string | null = null;
  unlocked = false;
  volume = Number(localStorage.getItem('nz:volume') ?? '0.6');
  muted = localStorage.getItem('nz:muted') === '1';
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
    this.bgm.volume = this.muted ? 0 : this.volume * 0.7;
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
    if (!this.unlocked || this.muted) return;
    const a = new Audio(url);
    a.volume = this.volume;
    a.play().catch(() => {});
  }

  setVolume(v: number) {
    this.volume = v;
    localStorage.setItem('nz:volume', String(v));
    this.apply();
    this.emit();
  }
  toggleMute() {
    this.muted = !this.muted;
    localStorage.setItem('nz:muted', this.muted ? '1' : '0');
    this.apply();
    this.emit();
  }
}

export const audio = new AudioManager();
