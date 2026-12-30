// サイトの中の通話。声は参加者のブラウザどうしで直接送り合い、サーバーはつなぐための合図だけを渡す。
// 部屋の全員と先につないでおき、「同じ所にいる人」にだけ声を送る。場所を移動しても、つなぎ直さずにすぐ切り替わる。
import { useSyncExternalStore } from 'react';
import type { CallV, PlayView } from '../../../shared/protocol';
import { toast } from '../ui/Toasts';
import { api } from './api';
import { Mic, type NoiseLevel } from './mic';

interface Signal {
  id: number;
  from: string;
  data: string;
}
export interface CallPayload {
  gone?: boolean;
  signals?: Signal[];
}
/** cid：つなぎ直すたびに変わる番号。古い接続の合図は捨てる */
interface Message {
  cid: string;
  offer?: string;
  answer?: string;
  ice?: RTCIceCandidateInit[];
  again?: boolean;
}

interface Peer {
  id: string;
  member: string;
  /** 同じ所にいる（声を送る・聞く） */
  here: boolean;
  /** つながっている */
  ok: boolean;
  cid: string;
  /** 最後につなぎ始めた時刻 */
  since: number;
  tries: number;
  micOff: boolean;
  audio: HTMLAudioElement;
  pc?: RTCPeerConnection;
  sender?: RTCRtpSender;
  sent?: MediaStreamTrack | null;
  channel?: RTCDataChannel;
  timer?: ReturnType<typeof setTimeout>;
  queue: Promise<unknown>;
}

const GATHER_MS = 800;
const CONNECT_MS = 15_000;

function stored(key: string, fallback: number, max: number) {
  const raw = localStorage.getItem(key);
  const v = Number(raw);
  return raw !== null && v >= 0 && v <= max ? v : fallback;
}

function micError(e: unknown) {
  switch ((e as DOMException).name) {
    case 'NotAllowedError':
      return 'マイクの使用が許可されていません。ブラウザのアドレスバーの近くから許可してください';
    case 'NotFoundError':
      return 'マイクが見つかりません';
    case 'NotReadableError':
      return 'マイクを使えません（ほかのアプリが使っているかもしれません）';
    default:
      return 'このブラウザではマイクを使えません';
  }
}

/** 接続先の候補がそろうまで少しだけ待つ。残りは見つかり次第送る */
function gathered(pc: RTCPeerConnection) {
  return new Promise<void>((done) => {
    if (pc.iceGatheringState === 'complete') return done();
    const timer = setTimeout(done, GATHER_MS);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState !== 'complete') return;
      clearTimeout(timer);
      done();
    });
  });
}

class Call {
  state: 'off' | 'joining' | 'on' = 'off';
  /** 自分で切り替えるマイクのオン・オフ */
  micOn = true;
  /** マイクの準備中（段階や機器を変えている間） */
  preparing = false;
  noise = stored('nz:noise', 2, 3) as NoiseLevel;
  volume = stored('nz:call', 1, 1);
  device = localStorage.getItem('nz:mic') ?? '';
  /** 通話ボタンを押した時だけ、接続前に確認する。 */
  confirming = false;
  private confirmed = false;
  readonly mic = new Mic();
  private view?: CallV;
  private code = '';
  private peer = '';
  private ice: RTCIceServer[] = [];
  private seen = 0;
  private ack = false;
  private peers = new Map<string, Peer>();
  private wake = () => {};
  private version = () => 0;
  private poked = 0;
  private revision = 0;
  private turn = 0;
  private listeners = new Set<() => void>();

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  snapshot = () => this.revision;
  private emit() {
    this.revision++;
    for (const fn of this.listeners) fn();
  }

  // ---------------------------------------------------------------- 部屋の画面とのつなぎ目
  /** 部屋の画面を開いている間だけ使える。閉じたら通話から抜ける */
  attach(code: string, wake: () => void, version: () => number) {
    Object.assign(this, { code, wake, version, asked: false });
    // タブを閉じた時も、ほかの人の一覧からすぐ消えるようにする
    const bye = () => {
      if (this.peer) navigator.sendBeacon(`/api/rooms/${code}/call`, new Blob([JSON.stringify({ op: 'leave', peer: this.peer })], { type: 'application/json' }));
    };
    window.addEventListener('pagehide', bye);
    window.addEventListener('pointerdown', this.playAll);
    return () => {
      window.removeEventListener('pagehide', bye);
      window.removeEventListener('pointerdown', this.playAll);
      this.leave();
      this.code = '';
      this.view = undefined;
    };
  }

  /** 画面の状態を確認する時に、一緒に送る値 */
  query(): Record<string, string> {
    if (!this.peer) return {};
    return { call: this.peer, sig: String(this.seen), ...(this.ack && { ack: '1' }) };
  }

  get active() {
    return this.state === 'on';
  }

  /** つないでいる途中は、合図を早く受け取る */
  get connecting() {
    return this.active && [...this.peers.values()].some((p) => !p.ok && p.tries < 3);
  }

  update(view: PlayView) {
    const next = view.call;
    this.view = next;
    if (!next) this.confirming = this.confirmed = false;
    if (!this.active) return;
    if (!next) {
      toast('この部屋の通話はDiscordに切り替わりました');
      return this.leave();
    }
    const others = new Map(next.members.filter((m) => m.peer !== this.peer).map((m) => [m.peer, m]));
    for (const p of [...this.peers.values()]) if (!others.has(p.id)) this.drop(p);
    for (const m of others.values()) {
      const p = this.peers.get(m.peer) ?? this.meet(m.peer);
      p.member = m.id;
      p.here = m.here;
    }
    this.route();
  }

  receive(payload: CallPayload | undefined, sentFrom: string | null) {
    if (!payload || !sentFrom || sentFrom !== this.peer) return;
    if (payload.gone) {
      this.end();
      return toast('通話から抜けました（別の画面で通話に入ったか、つながりが切れました）');
    }
    this.ack = !!payload.signals?.length;
    for (const s of payload.signals ?? []) {
      this.seen = Math.max(this.seen, s.id);
      const p = this.peers.get(s.from) ?? this.meet(s.from, true);
      // 同じ相手の合図は、届いた順に1つずつ処理する
      p.queue = p.queue.then(() => this.handle(p, JSON.parse(s.data) as Message)).catch((e) => console.warn('[call]', e));
    }
  }

  /** 操作の結果を、ほかの人の画面にもすぐ出す（次の確認を待たない） */
  announce(version: number) {
    this.tell({ v: version });
  }

  private tell(data: object, to: Iterable<Peer> = this.peers.values()) {
    for (const p of to) if (p.channel?.readyState === 'open') p.channel.send(JSON.stringify(data));
  }

  // ---------------------------------------------------------------- 入る・抜ける
  requestJoin() {
    if (this.confirmed) return void this.join();
    this.confirming = true;
    this.emit();
  }

  skip() {
    this.confirming = false;
    this.emit();
  }

  async join() {
    if (this.state !== 'off' || !this.code) return;
    this.confirming = false;
    this.confirmed = true;
    const { code } = this;
    const turn = ++this.turn;
    this.state = 'joining';
    this.emit();
    await this.openMic();
    // マイクの許可を待っている間に、やめた・部屋を閉じた
    if (turn !== this.turn) return;
    try {
      const { peer, ice } = await api<{ peer: string; ice: RTCIceServer[] }>('POST', `/api/rooms/${code}/call`, { op: 'join' });
      if (turn !== this.turn) return void this.send({ op: 'leave', peer }, code);
      Object.assign(this, { state: 'on', peer, ice, seen: 0, ack: false });
      this.wake();
      this.emit();
    } catch (e) {
      if (turn !== this.turn) return;
      this.end();
      toast((e as Error).message, 'error');
    }
  }

  leave() {
    if (this.peer) void this.send({ op: 'leave', peer: this.peer });
    this.end();
  }

  private end() {
    this.turn++;
    for (const p of [...this.peers.values()]) this.drop(p);
    this.mic.close();
    this.peer = '';
    this.state = 'off';
    this.preparing = false;
    this.emit();
  }

  private send(body: object, code = this.code) {
    return api<{ ok: boolean }>('POST', `/api/rooms/${code}/call`, body).catch(() => ({ ok: false }));
  }

  // ---------------------------------------------------------------- 自分の声
  private async openMic() {
    this.preparing = true;
    this.emit();
    try {
      if (!(await this.mic.open(this.noise, this.device, () => void this.openMic()))) return;
    } catch (e) {
      this.mic.close();
      toast(`${micError(e)}。今は聞くだけで入っています`, 'error');
    }
    this.preparing = false;
    this.route();
    this.tellMic();
    this.emit();
  }

  private tellMic(to?: Peer[]) {
    this.tell({ mic: this.micOn && !!this.mic.track }, to);
  }

  toggleMic() {
    if (!this.active || this.preparing) return;
    if (!this.mic.track) {
      this.micOn = true;
      return void this.openMic();
    }
    this.micOn = !this.micOn;
    this.route();
    this.tellMic();
    this.emit();
  }

  setNoise(level: NoiseLevel) {
    this.noise = level;
    localStorage.setItem('nz:noise', String(level));
    if (this.active) void this.openMic();
    else this.emit();
  }

  setDevice(id: string) {
    this.device = id;
    localStorage.setItem('nz:mic', id);
    if (this.active) void this.openMic();
    else this.emit();
  }

  setVolume(v: number) {
    this.volume = v;
    localStorage.setItem('nz:call', String(v));
    for (const p of this.peers.values()) p.audio.volume = v;
    this.emit();
  }

  /** 同じ所にいる人（つながっているか・話しているか） */
  people() {
    return [...this.peers.values()].filter((p) => p.here).map((p) => ({
      member: p.member,
      ok: p.ok,
      micOff: p.micOff,
      talking: !p.micOff && p.pc?.getReceivers()[0]?.getSynchronizationSources?.().some((s) => (s.audioLevel ?? 0) > 0.02) === true,
    }));
  }

  // ---------------------------------------------------------------- 相手との接続
  private meet(id: string, early = false): Peer {
    const audio = new Audio();
    audio.autoplay = true;
    audio.muted = true;
    audio.volume = this.volume;
    const p: Peer = { id, member: '', here: false, ok: false, cid: '', since: 0, tries: 0, micOff: false, audio, queue: Promise.resolve() };
    this.peers.set(id, p);
    // 後から入った人がつなぎに行く。来なければ、もう一度頼む
    if (this.caller(p)) this.dial(p);
    else if (!early) this.retryLater(p, CONNECT_MS);
    return p;
  }

  private caller(p: Peer) {
    return this.peer > p.id;
  }

  private drop(p: Peer) {
    clearTimeout(p.timer);
    p.pc?.close();
    p.audio.srcObject = null;
    this.peers.delete(p.id);
  }

  private signal(p: Peer, message: Message) {
    return this.send({ op: 'signal', peer: this.peer, to: p.id, data: JSON.stringify(message) });
  }

  private open(p: Peer, cid: string) {
    p.pc?.close();
    const pc = new RTCPeerConnection({ iceServers: this.ice, bundlePolicy: 'max-bundle' });
    Object.assign(p, { pc, cid, since: Date.now(), ok: false, sender: undefined, sent: null });
    const current = () => p.pc === pc && this.peers.get(p.id) === p;
    pc.ontrack = ({ track }) => {
      p.audio.srcObject = new MediaStream([track]);
      this.play(p);
    };
    pc.onconnectionstatechange = () => {
      if (!current()) return;
      const state = pc.connectionState;
      const ok = state === 'connected';
      if (ok !== p.ok) {
        p.ok = ok;
        this.emit();
      }
      if (ok) {
        clearTimeout(p.timer);
        p.tries = 0;
      } else if (state === 'failed') this.retryLater(p, 0);
      else if (state === 'disconnected') this.retryLater(p, 5000);
    };
    // 画面の更新とマイクの状態を、サーバーを通さずに知らせる
    const channel = pc.createDataChannel('state', { negotiated: true, id: 0 });
    p.channel = channel;
    channel.onopen = () => this.tellMic([p]);
    channel.onmessage = ({ data }) => {
      if (!current()) return;
      const m = JSON.parse(String(data)) as { v?: number; mic?: boolean };
      if (typeof m.mic === 'boolean') {
        p.micOff = !m.mic;
        this.emit();
      }
      if (typeof m.v === 'number' && m.v > this.version() && Date.now() - this.poked > 200) {
        this.poked = Date.now();
        this.wake();
      }
    };
    this.retryLater(p, CONNECT_MS);
    return pc;
  }

  /** 決まった時間でつながらなければ、つなぎ直す。だんだん間をあける */
  private retryLater(p: Peer, ms: number) {
    clearTimeout(p.timer);
    p.timer = setTimeout(() => {
      if (this.peers.get(p.id) !== p || p.ok) return;
      p.tries++;
      this.emit();
      if (this.caller(p)) this.dial(p);
      else {
        void this.signal(p, { cid: p.cid, again: true });
        this.retryLater(p, CONNECT_MS);
      }
    }, ms + Math.min(p.tries * 3000, 30_000));
  }

  private dial(p: Peer) {
    // つなぐ途中で相手が抜けると、使い終わった接続の操作が失敗する
    this.offer(p).catch((e) => console.warn('[call]', e));
  }

  private async offer(p: Peer) {
    const cid = Math.random().toString(36).slice(2, 10);
    const pc = this.open(p, cid);
    p.sender = pc.addTransceiver('audio', { direction: 'sendrecv' }).sender;
    this.route([p]);
    await pc.setLocalDescription(await pc.createOffer());
    await this.describe(p, pc, 'offer');
  }

  /** 自分の接続先を相手に送る */
  private async describe(p: Peer, pc: RTCPeerConnection, kind: 'offer' | 'answer') {
    const { cid } = p;
    let late: RTCIceCandidateInit[] | undefined;
    pc.onicecandidate = ({ candidate }) => {
      if (!candidate || !late) return;
      if (!late.push(candidate.toJSON()) || late.length > 1) return;
      setTimeout(() => {
        const ice = late!.splice(0);
        if (p.pc === pc) void this.signal(p, { cid, ice });
      }, 300);
    };
    await gathered(pc);
    if (p.pc !== pc || pc.signalingState === 'closed') return;
    late = [];
    await this.signal(p, { cid, [kind]: pc.localDescription!.sdp });
  }

  private async handle(p: Peer, m: Message) {
    if (this.peers.get(p.id) !== p) return;
    if (m.offer) {
      const pc = this.open(p, m.cid);
      await pc.setRemoteDescription({ type: 'offer', sdp: m.offer });
      const [audio] = pc.getTransceivers();
      audio.direction = 'sendrecv';
      p.sender = audio.sender;
      this.route([p]);
      await pc.setLocalDescription(await pc.createAnswer());
      void this.describe(p, pc, 'answer');
    } else if (m.again) {
      // つなぎ直したばかりなら、その合図がまだ届いていないだけ
      if (this.caller(p) && Date.now() - p.since > 3000) await this.offer(p);
    } else if (m.cid === p.cid && p.pc) {
      if (m.answer && p.pc.signalingState === 'have-local-offer') await p.pc.setRemoteDescription({ type: 'answer', sdp: m.answer });
      for (const c of m.ice ?? []) await p.pc.addIceCandidate(c).catch(() => {});
    }
  }

  // ---------------------------------------------------------------- 誰に送り、誰を聞くか
  private route(list: Iterable<Peer> = this.peers.values()) {
    const track = (this.micOn && !this.view?.muted && this.mic.track) || null;
    for (const p of list) {
      p.audio.muted = !p.here;
      const next = p.here ? track : null;
      if (!p.sender || p.sent === next) continue;
      p.sent = next;
      p.sender.replaceTrack(next).catch(() => (p.sent = undefined));
    }
  }

  private play(p: Peer) {
    // クリックするまで音を出せないブラウザでは、次に画面を押した時に鳴らす
    p.audio.play().catch(() => {});
  }
  private playAll = () => {
    this.mic.resume();
    for (const p of this.peers.values()) if (p.audio.srcObject && p.audio.paused) this.play(p);
  };
}

export const call = new Call();

export function useCall() {
  useSyncExternalStore(call.subscribe, call.snapshot);
  return call;
}
