// BGM・効果音。ブラウザは最初にクリックされるまで音を出せないので、それまでは待つ。
// 音量はBGMと効果音で別々（0で無音）。この端末に覚えておく
import type { AudioSettings } from '../../../shared/scenario';

type Listener = () => void;

interface SeHandle {
  a: HTMLAudioElement;
  settings: AudioSettings;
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
  private bgmSettings: AudioSettings = {};
  private fading = new Map<HTMLAudioElement, ReturnType<typeof setInterval>>();
  private paused = false;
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
  private apply(a = this.bgm, settings = this.bgmSettings) {
    const volume = (a === this.bgm ? this.bgmVolume * 0.7 : this.seVolume) * ((settings.volume ?? 100) / 100);
    const fadeIn = settings.fadeIn ? a.currentTime / settings.fadeIn : 1;
    const fadeOut = !a.loop && settings.fadeOut && Number.isFinite(a.duration) ? (a.duration - a.currentTime) / settings.fadeOut : 1;
    a.volume = volume * Math.max(0, Math.min(1, fadeIn, fadeOut));
  }

  private prepare(a: HTMLAudioElement, settings: AudioSettings) {
    this.apply(a, settings);
    if (!settings.fadeIn && !settings.fadeOut) return;
    a.ontimeupdate = () => this.apply(a, settings);
  }

  private stop(a: HTMLAudioElement, seconds = 0) {
    a.ontimeupdate = null;
    const finish = () => {
      clearInterval(this.fading.get(a));
      this.fading.delete(a);
      a.pause();
      a.removeAttribute('src');
    };
    if (a.paused || seconds <= 0 || this.paused) return finish();
    const start = Date.now();
    const from = a.volume;
    this.fading.set(a, setInterval(() => {
      const left = 1 - (Date.now() - start) / (seconds * 1000);
      if (left <= 0) finish();
      else a.volume = from * left;
    }, 35));
  }

  unlock() {
    if (this.unlocked) return;
    this.unlocked = true;
    if (this.currentUrl && !this.paused) this.bgm.play().catch(() => {});
    this.emit();
  }

  setBgm(url: string | null, settings: AudioSettings = {}) {
    if (url === this.currentUrl) return;
    this.stop(this.bgm, this.bgmSettings.fadeOut);
    this.bgm = new Audio();
    this.bgmSettings = settings;
    this.currentUrl = url;
    if (!url) return;
    this.bgm.loop = settings.loop ?? true;
    this.prepare(this.bgm, settings);
    this.bgm.src = url;
    if (this.unlocked && !this.paused) this.bgm.play().catch(() => {});
  }

  pauseAll(paused: boolean) {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) for (const a of this.fading.keys()) this.stop(a);
    if (paused) this.bgm.pause();
    else if (this.unlocked && this.currentUrl) this.bgm.play().catch(() => {});
    for (const h of this.ses) {
      if (paused) h.a.pause();
      else h.a.play().catch(() => h.finish(false));
    }
  }

  /** 効果音を鳴らす。鳴らせた時は true（まだクリックされていない・音量0の時は鳴らさない） */
  se(url: string, opts: { key?: string; block?: boolean; step?: number; onEnd?: () => void; settings?: AudioSettings } = {}): boolean {
    if (!this.unlocked || this.seVolume <= 0) return false;
    const a = new Audio(url);
    const settings = opts.settings ?? {};
    a.loop = !!settings.loop && !opts.block && opts.step == null;
    if (a.loop) this.stopSe(opts.key ?? url);
    this.prepare(a, settings);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const h: SeHandle = {
      a,
      settings,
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
    if (!this.paused) a.play().catch(() => h.finish(false));
    return true;
  }

  /** 効果音を止める（key: 素材ID。null = 全部） */
  stopSe(key: string | null) {
    for (const h of [...this.ses]) {
      if (key != null && h.key !== key) continue;
      h.finish(false);
      this.stop(h.a, h.settings.fadeOut);
    }
  }

  /** 台本の行が進んだ：その行だけのボイスを止める */
  stepChanged(step: number | undefined) {
    for (const h of [...this.ses]) {
      if (h.step == null || h.step === step) continue;
      h.finish(false);
      this.stop(h.a, h.settings.fadeOut);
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
    for (const h of this.ses) this.apply(h.a, h.settings);
    this.emit();
  }
}

export const audio = new AudioManager();
