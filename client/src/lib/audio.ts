// BGM・効果音。ブラウザは最初にクリックされるまで音を出せないので、それまでは待つ。
// 音量はBGMと効果音で別々（0で無音）。この端末に覚えておく
type Listener = () => void;

interface SeHandle {
  a: HTMLAudioElement;
  key: string;
  /** 鳴り終わるまで「次へ」を押せない */
  block: boolean;
  /** この行が過ぎたら止める（台本のボイス） */
  step?: number;
  finish: (ended: boolean) => void;
}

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
  private ses = new Set<SeHandle>();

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

  /** 効果音を鳴らす。鳴らせた時は true（まだクリックされていない・音量0の時は鳴らさない） */
  se(url: string, opts: { key?: string; block?: boolean; step?: number; onEnd?: () => void } = {}): boolean {
    if (!this.unlocked || this.seVolume <= 0) return false;
    const a = new Audio(url);
    a.volume = this.seVolume;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const h: SeHandle = {
      a,
      key: opts.key ?? url,
      block: !!opts.block,
      step: opts.step,
      finish: (ended) => {
        if (!this.ses.has(h)) return;
        this.ses.delete(h);
        if (timer) clearTimeout(timer);
        if (h.block) this.emit();
        if (ended) opts.onEnd?.();
      },
    };
    a.addEventListener('ended', () => h.finish(true));
    a.addEventListener('error', () => h.finish(false));
    this.ses.add(h);
    if (h.block) {
      // 読み込めないまま止まっても、ずっと進めなくならないように
      timer = setTimeout(() => h.finish(false), 120000);
      this.emit();
    }
    a.play().catch(() => h.finish(false));
    return true;
  }

  /** 効果音を止める（key: 素材ID。null = 全部） */
  stopSe(key: string | null) {
    for (const h of [...this.ses]) {
      if (key != null && h.key !== key) continue;
      h.a.pause();
      h.finish(false);
    }
  }

  /** 台本の行が進んだ：その行だけのボイスを止める */
  stepChanged(step: number | undefined) {
    for (const h of [...this.ses]) {
      if (h.step == null || h.step === step) continue;
      h.a.pause();
      h.finish(false);
    }
  }

  /** 鳴り終わるまで「次へ」を押せない音が鳴っている */
  get blocked() {
    for (const h of this.ses) if (h.block) return true;
    return false;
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
