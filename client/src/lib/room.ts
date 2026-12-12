// 部屋との同期（約1.5秒ごとに変化を確認するポーリング）
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Ack, ClientAction, FxEvent, ItemV, PlayView } from '../../../shared/protocol';
import { toast } from '../ui/Toasts';
import { loginUrl } from './api';
import { audio } from './audio';

export interface PopupFx {
  id: number;
  title?: string;
  text?: string;
  image?: string;
  item?: ItemV;
}

export interface CutinFx {
  id: number;
  style: 'band' | 'slash' | 'card' | 'center';
  text: string;
  image?: string;
  color?: string;
  fg?: string;
  seconds?: number;
}

export type ConnStatus = 'connecting' | 'connected' | 'disconnected' | 'kicked' | 'notMember' | 'notFound';

interface Payload {
  changed: boolean;
  version: number;
  view?: PlayView;
  fx?: { seq: number; fx: FxEvent }[];
  fxSeq?: number;
}

const POLL_MS = 1500;
const HIDDEN_POLL_MS = 5000;
const FULL_REFRESH_MS = 20000;
let popupSeq = 0;
let cutinSeq = 0;

/** opts.as：その参加者の視点で見る（テストプレイで並べた画面）。pane：並べた画面ではお知らせ・効果音を出さない（重なるので） */
export function useRoom(code: string, enabled: boolean, opts: { as?: string; pane?: boolean } = {}) {
  const pane = !!opts.pane;
  const [view, setView] = useState<PlayView | null>(null);
  const [status, setStatus] = useState<ConnStatus>('connecting');
  const [popups, setPopups] = useState<PopupFx[]>([]);
  const [cutins, setCutins] = useState<CutinFx[]>([]);
  const viewRef = useRef<PlayView | null>(null);
  const actRef = useRef<((a: ClientAction, o?: { silent?: boolean }) => Promise<Ack>) | null>(null);
  const [viewAs, setViewAsState] = useState<string | undefined>(undefined);
  const s = useRef({ version: -1, lastFx: -1, offset: 0, wasMember: false, viewAs: opts.as, busy: false, fullAt: 0, wake: () => {} });

  const handleFx = useCallback((f: FxEvent) => {
    if (f.kind === 'popup') setPopups((p) => [...p, { id: ++popupSeq, title: f.title, text: f.text, image: f.image, item: f.item }]);
    else if (f.kind === 'toast') {
      if (!pane) toast(f.text, f.level);
    } else if (f.kind === 'se') {
      if (pane) return;
      const step = f.step;
      audio.se(f.url, {
        key: f.key,
        block: !!f.wait || f.voice === 'block',
        step: f.voice === 'block' || f.voice === 'skip' ? step : undefined,
        // ボイスが終わったら次へ（同時に何人が送っても、サーバーは1回だけ進める）
        onEnd:
          f.voice === 'block' && step != null
            ? () => {
                const sc = viewRef.current?.script;
                if (sc && sc.step === step && sc.canAdvance && !sc.done && !sc.choice) void actRef.current?.({ t: 'advance', step }, { silent: true });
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
      if (!p.changed) return;
      st.version = p.version;
      if (p.view) {
        st.offset = p.view.serverTime - Date.now();
        st.wasMember = true;
        viewRef.current = p.view;
        if (!pane) audio.stepChanged(p.view.script?.step);
        setView(p.view);
      }
      for (const f of p.fx ?? []) {
        if (f.seq <= st.lastFx) continue;
        st.lastFx = f.seq;
        handleFx(f.fx);
      }
      if (p.fxSeq != null && p.fxSeq > st.lastFx) st.lastFx = p.fxSeq;
    },
    [handleFx, pane],
  );

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const st = s.current;
    const poll = async () => {
      if (stopped || st.busy) return;
      st.busy = true;
      const full = Date.now() - st.fullAt > FULL_REFRESH_MS;
      const q = new URLSearchParams({ v: String(full ? -1 : st.version), fx: String(st.lastFx) });
      if (st.viewAs) q.set('as', st.viewAs);
      try {
        const res = await fetch(`/api/rooms/${code}/state?${q}`, { credentials: 'same-origin' });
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
        apply((await res.json()) as Payload);
        setStatus('connected');
      } catch {
        setStatus('disconnected');
      } finally {
        st.busy = false;
        if (!stopped) {
          clearTimeout(timer);
          timer = setTimeout(poll, document.hidden ? HIDDEN_POLL_MS : POLL_MS);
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
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [code, enabled, apply]);

  const act = useCallback(
    async (a: ClientAction, opts?: { silent?: boolean }): Promise<Ack> => {
      const st = s.current;
      try {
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
        apply(j);
        if (j.voiceWarning && !pane) toast(j.voiceWarning, 'info');
        return { ok: true, data: j.data };
      } catch {
        if (!opts?.silent) toast('サーバーに接続できません', 'error');
        return { ok: false, error: '接続できません' };
      }
    },
    [code, apply, pane],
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
