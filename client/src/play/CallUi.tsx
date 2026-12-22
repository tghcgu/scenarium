// サイトの中の通話の操作：入る前の確認、マイクのボタン、設定、進行役の操作
import './call.css';
import { useEffect, useState } from 'react';
import type { PlayView } from '../../../shared/protocol';
import { call, useCall } from '../lib/call';
import { microphones, type NoiseLevel } from '../lib/mic';
import type { Act } from '../lib/room';
import { cx } from '../lib/util';
import { Modal } from '../ui/Modal';
import { toast } from '../ui/Toasts';
import { charOf } from './Stage';

type Controls = { view: PlayView; act: Act };

const NOISE: { name: string; help: string }[] = [
  { name: 'なし', help: 'マイクの音をそのまま送ります。' },
  { name: '弱', help: '換気扇のように続く音を小さくします。' },
  { name: '中', help: 'キーボードやマウスの音も小さくします（おすすめ）。' },
  { name: '強', help: '声のほかはほぼ聞こえなくします。声が少しこもります。' },
];

/** 画面のボタンに出す文字。通話に入った後は、マイクの状態になる */
export function callLabel(view: PlayView, idle = '通話に入る') {
  if (call.state === 'joining') return '接続中…';
  if (!call.active) return idle;
  if (view.call?.muted) return 'ミュート中';
  if (call.preparing) return 'マイク準備中…';
  if (!call.mic.track) return 'マイクなし';
  return call.micOn ? 'マイク：オン' : 'マイク：オフ';
}

/** 声が相手に届く状態 */
export function speakable(view: PlayView) {
  return call.active && call.micOn && !!call.mic.track && !view.call?.muted;
}

export function pressCall(view: PlayView) {
  if (!call.active) return void call.join();
  if (view.call?.muted) return toast('進行役がミュートにしています');
  call.toggleMic();
}

/** 部屋に入った時に1回だけ聞く（ブラウザは、押されるまで声を出せないため） */
export function CallPrompt({ view }: { view: PlayView }) {
  useCall();
  if (call.asked || call.state !== 'off' || !view.call || view.room.status === 'ended') return null;
  return (
    <Modal open onClose={() => call.skip()} title="通話" size="sm" footer={<>
      <button className="btn" onClick={() => call.skip()}>あとで</button>
      <button className="btn btn-primary" onClick={() => void call.join()}>通話に入る</button>
    </>}>
      <p>この部屋では、この画面のまま話せます。場所や会話が分かれている間は、同じ所にいる人とだけ話せます。</p>
      <p className="small muted">声は参加者のブラウザどうしを直接つないで送ります。そのため、相手にIPアドレスが伝わることがあります。</p>
    </Modal>
  );
}

export function CallButton({ view }: { view: PlayView }) {
  useCall();
  return (
    <button className={cx('btn btn-sm', speakable(view) && 'btn-on')} disabled={call.state === 'joining'} onClick={() => pressCall(view)}>
      {callLabel(view)}
    </button>
  );
}

function nameOf(view: PlayView, id: string) {
  const m = view.members.find((x) => x.id === id);
  return charOf(view, m?.charId)?.name ?? m?.name ?? '';
}

/** 声の大きさや、話している人の表示を動かす */
function useTick(on: boolean, ms: number) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const i = setInterval(() => tick((n) => n + 1), ms);
    return () => clearInterval(i);
  }, [on, ms]);
}

export function CallSettings({ view }: { view: PlayView }) {
  useCall();
  useTick(call.active, 150);
  const [mics, setMics] = useState<{ id: string; name: string }[]>([]);
  const ready = !!call.mic.track;
  useEffect(() => {
    if (!ready) return;
    const read = () => void microphones().then(setMics);
    read();
    navigator.mediaDevices?.addEventListener?.('devicechange', read);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', read);
  }, [ready]);
  if (!view.call) return null;
  const people = call.people();
  const weaker = call.active && ready && !call.preparing && call.mic.level !== call.noise;
  return (
    <div className="call-box">
      <div className="field-label mb">通話</div>
      {call.active && (
        <label className="settings-row">
          <span>声の音量</span>
          <input type="range" min={0} max={1} step={0.05} value={call.volume} onChange={(e) => call.setVolume(Number(e.target.value))} />
          <span className="settings-val">{call.volume > 0 ? Math.round(call.volume * 100) : 'なし'}</span>
        </label>
      )}
      <div className="small">自分の声のノイズキャンセル</div>
      <div className="call-levels" role="group" aria-label="自分の声のノイズキャンセル">
        {NOISE.map((n, i) => (
          <button key={n.name} className={cx('btn btn-sm', call.noise === i && 'btn-on')} aria-pressed={call.noise === i} onClick={() => call.setNoise(i as NoiseLevel)}>
            {n.name}
          </button>
        ))}
      </div>
      <div className="field-help">{weaker ? `この端末では「${NOISE[call.noise].name}」を使えないため、「${NOISE[call.mic.level!].name}」で送っています。` : NOISE[call.noise].help}</div>
      {call.active && ready && (
        <div className="call-meter" title="自分の声の大きさ">
          <span style={{ width: `${speakable(view) ? call.mic.loudness() * 100 : 0}%` }} />
        </div>
      )}
      {mics.length > 1 && (
        <select className="select select-sm mb" aria-label="マイク" value={mics.some((m) => m.id === call.device) ? call.device : ''} onChange={(e) => call.setDevice(e.target.value)}>
          <option value="">いつものマイク</option>
          {mics.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      )}
      {call.active && (
        <div className="mb">
          <div className="small muted">いま話せる人（{view.call.name}）</div>
          {people.map((p) => (
            <div key={p.member} className="call-person">
              <span className={cx('dot', p.talking && 'dot-on')} />
              <span className="grow ellipsis">{nameOf(view, p.member)}</span>
              <span className="small faint">{!p.ok ? '接続中…' : p.talking ? '話しています' : p.micOff ? 'マイクオフ' : ''}</span>
            </div>
          ))}
          {!people.length && <div className="small faint">{view.call.kind === 'private' ? '個室です。ほかの人には聞こえません。' : 'まだ誰もいません。'}</div>}
        </div>
      )}
      <div className="row">
        <CallButton view={view} />
        {call.active && <button className="btn btn-sm btn-ghost" onClick={() => call.leave()}>通話から抜ける</button>}
      </div>
    </div>
  );
}

/** 通話をどこでするか */
export function CallPlace({ view, act }: Controls) {
  const change = async (op: 'site' | 'discord') => {
    if (op === 'discord' && !confirm('このサイトの通話を終えて、Discordで話すようにします。よろしいですか？')) return;
    const r = await act({ t: 'gm.call', op });
    if (r.ok) toast(String(r.data), 'success');
  };
  return (
    <div className="row mb" role="group" aria-label="通話する所">
      <button className={cx('btn btn-sm', view.call && 'btn-on')} aria-pressed={!!view.call} onClick={() => view.call || void change('site')}>このサイトで話す</button>
      <button className={cx('btn btn-sm', !view.call && 'btn-on')} aria-pressed={!view.call} onClick={() => view.call && void change('discord')}>Discordで話す</button>
    </div>
  );
}

/** 進行役：誰がどこで話しているかを見て、集めたり分けたりする */
export function CallControl({ view, act }: Controls) {
  useCall();
  const gm = view.gm?.call;
  const muted = gm ? gm.muted : view.call?.muted;
  const joined = new Set(view.call?.members.map((m) => m.id));
  const run = async (op: 'main' | 'private' | 'auto' | 'mute' | 'unmute') => {
    const r = await act({ t: 'gm.call', op });
    if (r.ok) toast(String(r.data), 'success');
  };
  return (
    <>
      <CallPlace view={view} act={act} />
      {view.call && (
        <>
          <div className="row mb"><CallButton view={view} /></div>
          {gm && (
            <div className="mb">
              {gm.groups.map((g) => (
                <div key={g.key} className="call-group">
                  <button className={cx('btn btn-sm', g.members.includes(view.me.memberId) && 'btn-on')} title="この人たちと話す・聞く" onClick={() => void act({ t: 'call.listen', to: g.key })}>
                    {g.name}
                  </button>
                  <span>
                    {g.members.map((id, i) => <span key={id} className={joined.has(id) ? undefined : 'faint'}>{i > 0 && '、'}{nameOf(view, id)}</span>)}
                  </span>
                </div>
              ))}
              <div className="field-help mt-sm">薄い名前の人は、まだ通話に入っていません。{gm.groups.length > 1 && '左のボタンを押すと、そこの人たちと話せます。'}</div>
              {gm.at && <button className="btn btn-sm mt-sm" onClick={() => void act({ t: 'call.listen', to: null })}>自分の画面に合わせる</button>}
            </div>
          )}
          {view.room.status === 'playing' && (
            <div className="row">
              <button className="btn btn-sm" onClick={() => void run('main')}>全員を全体へ</button>
              <button className="btn btn-sm" onClick={() => void run('private')}>キャラ別の個室へ</button>
              <button className="btn btn-sm" title="場所や会話ごとの、もとの分け方に戻します" onClick={() => void run('auto')}>もとの分け方へ</button>
              <button className="btn btn-sm" onClick={() => void run(muted ? 'unmute' : 'mute')}>{muted ? 'ミュート解除' : '全員ミュート'}</button>
            </div>
          )}
        </>
      )}
    </>
  );
}
