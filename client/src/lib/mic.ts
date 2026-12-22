// 自分の声の入口：マイク → ノイズキャンセル → 相手に送る音
import gateWorklet from '@sapphi-red/web-noise-suppressor/noiseGateWorklet.js?url&no-inline';
import gtcrnWorklet from '@sapphi-red/web-noise-suppressor/gtcrnWorklet.js?url&no-inline';
import gtcrnWasm from '@sapphi-red/web-noise-suppressor/gtcrn.wasm?url';
import rnnoiseWorklet from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url&no-inline';
import rnnoiseWasm from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url';
import rnnoiseSimdWasm from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url';

/** 0 = なし、1 = 弱（ブラウザの機能）、2 = 中（RNNoise）、3 = 強（GTCRN と、小さい音を切るゲート） */
export type NoiseLevel = 0 | 1 | 2 | 3;

interface Line {
  level: NoiseLevel;
  track: MediaStreamTrack;
  meter?: AnalyserNode;
  ctx?: AudioContext;
  close: () => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function capture(noiseSuppression: boolean, device: string): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'NotSupportedError');
  const audio: MediaTrackConstraints = { echoCancellation: true, autoGainControl: true, noiseSuppression, channelCount: { ideal: 1 } };
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: device ? { ...audio, deviceId: { exact: device } } : audio });
  } catch (e) {
    // 前に選んだマイクが外れている時は、いつものマイクを使う
    if (device && ['OverconstrainedError', 'NotFoundError'].includes((e as DOMException).name)) return capture(noiseSuppression, '');
    throw e;
  }
}

function connect(stream: MediaStream) {
  // 部品は48kHz用。マイクと合わせられないブラウザでは、そのブラウザの値を使う
  for (const options of [{ sampleRate: 48000 }, {}]) {
    const ctx = new AudioContext(options);
    try {
      const source = ctx.createMediaStreamSource(stream);
      void ctx.resume();
      return { ctx, source };
    } catch {
      void ctx.close();
    }
  }
  throw new Error('マイクの音を処理できません');
}

function analyser(ctx: AudioContext, from: AudioNode) {
  const a = ctx.createAnalyser();
  a.fftSize = 2048;
  from.connect(a);
  return a;
}

function wave(a: AnalyserNode) {
  const data = new Float32Array(a.fftSize);
  a.getFloatTimeDomainData(data);
  return data;
}

/** 部品が音を出し始めるまで待つ。音が入っているのに2秒出てこなければ、この端末では使えないとみなす */
async function started(ctx: AudioContext, source: AudioNode, output: AudioNode) {
  const [before, after] = [analyser(ctx, source), analyser(ctx, output)];
  try {
    for (let i = 0, heard = 0; i < 60 && heard < 40; i++) {
      await sleep(50);
      if (wave(after).some(Boolean)) return;
      if (ctx.state === 'running' && !wave(before).some(Boolean)) continue;
      heard++;
      if (heard === 40) throw new Error('ノイズキャンセルの部品が動きません');
    }
  } finally {
    source.disconnect(before);
    output.disconnect(after);
  }
}

async function suppress(ctx: AudioContext, source: AudioNode, level: NoiseLevel) {
  const lib = await import('@sapphi-red/web-noise-suppressor');
  // 「強」の部品は48kHzでだけ動く
  const strong = level === 3 && ctx.sampleRate === 48000;
  const [wasmBinary] = await Promise.all([
    strong ? lib.loadGtcrn({ url: gtcrnWasm }) : lib.loadRnnoise({ url: rnnoiseWasm, simdUrl: rnnoiseSimdWasm }),
    ctx.audioWorklet.addModule(strong ? gtcrnWorklet : rnnoiseWorklet),
    level === 3 && ctx.audioWorklet.addModule(gateWorklet),
  ]);
  // ここからは待たずに続けてつなぐ。音が来ない瞬間があると、ゲートの部品はそのまま止まってしまう
  const node = strong ? new lib.GtcrnWorkletNode(ctx, { wasmBinary, maxChannels: 1 }) : new lib.RnnoiseWorkletNode(ctx, { wasmBinary, maxChannels: 1 });
  // 左右2本で届くマイクは、先に1本にまとめる（部品は片方しか使わず、そのままでは声が半分の大きさになる）
  Object.assign(node, { channelCount: 1, channelCountMode: 'explicit' });
  source.connect(node);
  let last: AudioNode = node;
  if (level === 3) {
    last = new lib.NoiseGateWorkletNode(ctx, { openThreshold: -45, closeThreshold: -52, holdMs: 200, maxChannels: 1 });
    node.connect(last);
  }
  const out = ctx.createMediaStreamDestination();
  out.channelCount = 1;
  last.connect(out);
  const meter = analyser(ctx, last);
  await started(ctx, source, node);
  return { track: out.stream.getAudioTracks()[0], meter };
}

async function build(level: NoiseLevel, device: string): Promise<Line> {
  const stream = await capture(level === 1, device);
  const [raw] = stream.getAudioTracks();
  const line: Line = { level, track: raw, close: () => raw.stop() };
  try {
    const { ctx, source } = connect(stream);
    line.ctx = ctx;
    line.close = () => {
      raw.stop();
      void ctx.close();
    };
    if (level < 2) line.meter = analyser(ctx, source);
    else Object.assign(line, await suppress(ctx, source, level));
  } catch (e) {
    if (level < 2) return line; // 音の大きさを表示できないだけ
    console.warn('[mic]', e);
    line.close();
    return build(1, device);
  }
  // マイクが抜けた時は、加工した後の音も終わったことにする
  raw.addEventListener('ended', () => line.track !== raw && line.track.dispatchEvent(new Event('ended')));
  return line;
}

export class Mic {
  private line?: Line;
  private turn = 0;

  /** 相手に送る音 */
  get track() {
    return this.line?.track;
  }

  /** 実際に使っている段階（端末が対応していない時は、選んだ段階より弱い） */
  get level() {
    return this.line?.level;
  }

  /** 新しい音が出てから入れ替えるので、段階を変えても声が途切れない。途中でまた変えた時は false */
  async open(level: NoiseLevel, device: string, onLost: () => void) {
    const turn = ++this.turn;
    const line = await build(level, device);
    if (turn !== this.turn) {
      line.close();
      return false;
    }
    this.line?.close();
    this.line = line;
    line.track.addEventListener('ended', () => {
      if (this.line === line) onLost();
    });
    return true;
  }

  /** 電話の着信などでブラウザが音の処理を止めた後に、また動かす */
  resume() {
    this.line?.ctx?.resume().catch(() => {});
  }

  close() {
    this.turn++;
    this.line?.close();
    this.line = undefined;
  }

  /** 送っている音の大きさ（0〜1） */
  loudness() {
    if (!this.line?.meter) return 0;
    const data = wave(this.line.meter);
    const db = 10 * Math.log10(data.reduce((sum, v) => sum + v * v, 0) / data.length + 1e-9);
    return Math.max(0, Math.min(1, (db + 60) / 50));
  }
}

/** 使えるマイク（許可した後でないと名前は出ない） */
export async function microphones() {
  const list = (await navigator.mediaDevices?.enumerateDevices?.().catch(() => [])) ?? [];
  return list.filter((d) => d.kind === 'audioinput' && d.deviceId && !['default', 'communications'].includes(d.deviceId)).map((d) => ({ id: d.deviceId, name: d.label || 'マイク' }));
}
