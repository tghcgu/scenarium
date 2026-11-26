// 部屋への接続（Socket.IO）
import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { Ack, ClientAction, FxEvent, ItemV, PlayView } from '../../../shared/protocol';
import { toast } from '../ui/Toasts';
import { audio } from './audio';

export interface PopupFx {
  id: number;
  title?: string;
  text?: string;
  image?: string;
  item?: ItemV;
}

export type ConnStatus = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'auth' | 'kicked';

let popupSeq = 0;

export function useRoom(code: string, token: string | null) {
  const [view, setView] = useState<PlayView | null>(null);
  const [status, setStatus] = useState<ConnStatus>('idle');
  const [popups, setPopups] = useState<PopupFx[]>([]);
  const sockRef = useRef<Socket | null>(null);
  const offsetRef = useRef(0);

  useEffect(() => {
    if (!token) return;
    setStatus('connecting');
    const s = io({ auth: { code, token }, transports: ['websocket', 'polling'] });
    sockRef.current = s;
    s.on('connect', () => setStatus('connected'));
    s.on('disconnect', () => setStatus((st) => (st === 'kicked' || st === 'auth' ? st : 'disconnected')));
    s.on('connect_error', (e) => {
      if (e.message === 'auth') {
        setStatus('auth');
        s.close();
      } else setStatus('disconnected');
    });
    s.on('view', (v: PlayView) => {
      offsetRef.current = v.serverTime - Date.now();
      setView(v);
    });
    s.on('fx', (f: FxEvent) => {
      if (f.kind === 'popup') setPopups((p) => [...p, { id: ++popupSeq, title: f.title, text: f.text, image: f.image, item: f.item }]);
      else if (f.kind === 'toast') toast(f.text, f.level);
      else if (f.kind === 'se') audio.se(f.url);
      else if (f.kind === 'kicked') {
        setStatus('kicked');
        s.close();
      }
    });
    return () => {
      s.close();
      sockRef.current = null;
    };
  }, [code, token]);

  const act = useCallback(async (a: ClientAction, opts?: { silent?: boolean }): Promise<Ack> => {
    const s = sockRef.current;
    if (!s || !s.connected) {
      if (!opts?.silent) toast('サーバーに接続されていません', 'error');
      return { ok: false, error: '接続されていません' };
    }
    const r = await new Promise<Ack>((resolve) =>
      s.timeout(10000).emit('act', a, (err: Error | null, ack: Ack) => resolve(err ? { ok: false, error: 'サーバーから応答がありません' } : ack)),
    );
    if (!r.ok && !opts?.silent) toast(r.error, 'error');
    return r;
  }, []);

  const now = useCallback(() => Date.now() + offsetRef.current, []);
  const dismissPopup = useCallback((id: number) => setPopups((p) => p.filter((x) => x.id !== id)), []);

  return { view, status, act, now, popups, dismissPopup };
}

export type RoomHandle = ReturnType<typeof useRoom>;
export type Act = RoomHandle['act'];
