// 部屋との同期（約1.5秒ごとに変化を確認するポーリング）
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Ack, ClientAction, FxEvent, ItemV, PlayView } from '../../../shared/protocol';
import { toast } from '../ui/Toasts';
import { loginUrl } from './api';
import { audio } from './audio';
import { call, type CallPayload } from './call';
import type { SoloSession } from './solo';

export interface PopupFx {
  id: number;
  title?: string;
  text?: string;
  image?: string;
  item?: ItemV;
}

export type CutinFx = Omit<Extract<FxEvent, { kind:'cutin' }>, 'kind'> & { id: number };

export type ConnStatus = 'connecting' | 'connected' | 'disconnected' | 'kicked' | 'notMember' | 'notFound';

interface Payload {
  changed: boolean;
  version: number;
  view?: PlayView;
  fx?: { seq: number; fx: FxEvent }[];
  fxSeq?: number;
  call?: CallPayload;
}

const POLL_MS = 1500;
const HIDDEN_POLL_MS = 5000;
/** 通話の相手とつないでいる間 */
const CONNECT_POLL_MS = 500;
const FULL_REFRESH_MS = 20000;
let popupSeq = 0;
let cutinSeq = 0;

/** opts.as：その参加者の視点で見る（テストプレイで並べた画面）。pane：並べた画面ではお知らせ・効果音を出さない（重なるので） */
export function useRoom(code: string, enabled: boolean, opts: { as?: string; pane?: boolean; watch?: string; solo?: SoloSession } = {}) {
  const pane = !!opts.pane;
  const { watch, solo } = opts;
  // 通話は、参加者として開いた画面でだけ使う
  const live = !pane && watch === undefined && !solo;
  const [view, setView] = useState<PlayView | null>(null);
  const [status, setStatus] = useState<ConnStatus>('connecting');
  const [popups, setPopups] = useState<PopupFx[]>([]);
  const [cutins, setCutins] = useState<CutinFx[]>([]);
  const viewRef = useRef<PlayView | null>(null);
  // 退出させられた・部屋がなくなった時は、マイクも止める
  useEffect(() => {
    if (live && ['kicked', 'notMember', 'notFound'].includes(status)) call.leave();
  }, [live, status]);
  const actRef = useRef<((a: ClientAction, o?: { silent?: boolean }) => Promise<Ack>) | null>(null);
  const [viewAs, setViewAsState] = useState<string | undefined>(solo?.as);
  const s = useRef({ version: -1, lastFx: -1, offset: 0, wasMember: false, viewAs: opts.as ?? solo?.as, busy: false, fullAt: 0, again: false, wake: () => {} });

  const handleFx = useCallback((f: FxEvent) => {
    if (f.kind === 'popup') setPopups((p) => [...p, { id: ++popupSeq, title: f.title, text: f.text, image: f.image, item: f.item }]);
    else if (f.kind === 'toast') {
      if (!pane) toast(f.text, f.level);
    } else if (f.kind === 'se') {
      if (pane) return;
      const step = f.step;
      const cursor = f.cursor;
      if (f.voice && f.voice !== 'keep' && cursor && cursor !== viewRef.current?.script?.cursor) return;
      audio.se(f.url, {
        key: f.key,
        settings: f.voice ? { ...f.settings, loop: false } : f.settings,
        block: !!f.wait || f.voice === 'block',
        step: f.voice === 'block' || f.voice === 'skip' ? step : undefined,
        // ボイスが終わったら次へ（同時に何人が送っても、サーバーは1回だけ進める）
        onEnd:
          f.voice === 'block' && step != null
            ? () => {
                const sc = viewRef.current?.script;
                if (sc && sc.step === step && (!cursor || sc.cursor === cursor) && sc.canAdvance && !sc.done && !sc.choice)
                  void actRef.current?.({ t: 'advance', step, cursor }, { silent: true });
              }
            : undefined,
      });
    } else if (f.kind === 'sestop') {
      if (!pane) audio.stopSe(f.key);
    } else if (f.kind === 'cutin') {
      const { kind: _k, ...rest } = f;
      setCutins((c) => [...c.slice(-2), { id: ++cutinSeq, ...rest }]);
    } else if (f.kind === 'kicked') setStatus('kicked');
  }, [pane]);

  const apply = useCallback(
    (p: Payload) => {
      const st = s.current;
      if (!p.changed || p.version < st.version) return;
      st.version = p.version;
      if (p.view) {
        st.offset = p.view.serverTime - Date.now();
        st.wasMember = true;
        const changedLine = viewRef.current?.script?.cursor !== p.view.script?.cursor;
        viewRef.current = p.view;
        if (!pane) {
          audio.stepChanged(changedLine || p.view.room.status !== 'playing' ? undefined : p.view.script?.step);
          audio.pauseAll(!!p.view.room.pause);
        }
        if (live) call.update(p.view);
        setView(p.view);
      }
      for (const f of p.fx ?? []) {
        if (f.seq <= st.lastFx) continue;
        st.lastFx = f.seq;
        handleFx(f.fx);
      }
      if (p.fxSeq != null && p.fxSeq > st.lastFx) st.lastFx = p.fxSeq;
    },
    [handleFx, pane, live],
  );

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const st = s.current;
    if (solo) {
      st.viewAs = solo.as;
      setViewAsState(solo.as);
      const refresh = () => {
        apply(solo.run(undefined, st.viewAs));
        setStatus('connected');
      };
      st.wake = refresh;
      refresh();
      const tick = setInterval(() => {
        if ((solo.due() ?? Infinity) <= Date.now()) refresh();
      }, 250);
      const save = () => solo.save();
      window.addEventListener('pagehide', save);
      return () => {
        clearInterval(tick);
        window.removeEventListener('pagehide', save);
      };
    }
    const poll = async () => {
      if (stopped) return;
      if (st.busy) {
        st.again = true;
        return;
      }
      st.busy = true;
      st.again = false;
      const full = Date.now() - st.fullAt > FULL_REFRESH_MS;
      const q = new URLSearchParams({ v: String(full ? -1 : st.version), fx: String(st.lastFx), ...(live && call.query()) });
      if (st.viewAs) q.set('as', st.viewAs);
      try {
        const res = await fetch(`/api/rooms/${code}/${watch !== undefined ? 'watch' : 'state'}?${q}`, {
          credentials: 'same-origin', headers: watch === undefined ? {} : { 'x-watch-key': watch },
        });
        if (res.status === 401) {
          location.href = loginUrl();
          return;
        }
        if (res.status === 403) {
          setStatus(st.wasMember ? 'kicked' : 'notMember');
          stopped = true;
          return;
        }
        if (res.status === 404) {
          setStatus('notFound');
          stopped = true;
          return;
        }
        if (!res.ok) throw new Error(String(res.status));
        if (full) st.fullAt = Date.now();
        const payload = (await res.json()) as Payload;
        if ((q.get('as') ?? undefined) === st.viewAs) apply(payload);
        if (live) call.receive(payload.call, q.get('call'));
        setStatus('connected');
      } catch {
        setStatus('disconnected');
      } finally {
        st.busy = false;
        if (!stopped) {
          clearTimeout(timer);
          const switched = (q.get('as') ?? undefined) !== st.viewAs;
          const wait = live && call.connecting ? CONNECT_POLL_MS : document.hidden && !(live && call.active) ? HIDDEN_POLL_MS : POLL_MS;
          timer = setTimeout(poll, switched || st.again ? 0 : wait);
        }
      }
    };
    st.wake = () => {
      clearTimeout(timer);
      void poll();
    };
    void poll();
    const onVis = () => {
      if (!document.hidden) st.wake();
    };
    document.addEventListener('visibilitychange', onVis);
    const detach = live ? call.attach(code, () => st.wake(), () => st.version) : undefined;
    return () => {
      stopped = true;
      detach?.();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [code, enabled, apply, watch, solo, live]);

  const act = useCallback(
    async (a: ClientAction, opts?: { silent?: boolean }): Promise<Ack> => {
      const st = s.current;
      if (a.t === 'advance' && a.step != null && a.cursor == null) a = { ...a, cursor: viewRef.current?.script?.cursor };
      if (watch !== undefined) return { ok: false, error: '観戦専用です' };
      if (solo) {
        try {
          const result = solo.run(a, st.viewAs);
          apply(result);
          return { ok: true, data: result.data };
        } catch (e) {
          const error = (e as Error).message;
          if (!opts?.silent) toast(error, 'error');
          return { ok: false, error };
        }
      }
      try {
        const as = st.viewAs;
        const res = await fetch(`/api/rooms/${code}/act`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ a, as: st.viewAs, fx: st.lastFx }),
        });
        const j = (await res.json().catch(() => ({}))) as Payload & { ok?: boolean; error?: string; data?: unknown; voiceWarning?: string };
        if (!res.ok || j.ok === false) {
          const error = j.error ?? `エラー（${res.status}）`;
          if (!opts?.silent) toast(error, 'error');
          if (res.status === 403) setStatus('kicked');
          return { ok: false, error };
        }
        if (st.viewAs === as) apply(j);
        if (live) call.announce(j.version);
        if (j.voiceWarning && !pane) toast(j.voiceWarning, 'info');
        return { ok: true, data: j.data };
      } catch {
        if (!opts?.silent) toast('サーバーに接続できません', 'error');
        return { ok: false, error: '接続できません' };
      }
    },
    [code, apply, pane, solo, watch, live],
  );

  actRef.current = act;

  const setViewAs = useCallback((memberId: string | undefined) => {
    s.current.viewAs = memberId;
    s.current.version = -1;
    setViewAsState(memberId);
    s.current.wake();
  }, []);

  const now = useCallback(() => Date.now() + s.current.offset, []);
  const dismissPopup = useCallback((id: number) => setPopups((p) => p.filter((x) => x.id !== id)), []);
  const dismissCutin = useCallback((id: number) => setCutins((c) => c.filter((x) => x.id !== id)), []);

  return { view, status, act, now, popups, dismissPopup, cutins, dismissCutin, viewAs, setViewAs };
}

export type RoomHandle = ReturnType<typeof useRoom>;
export type Act = RoomHandle['act'];
