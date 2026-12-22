// サイトの中の通話の受付。音声はブラウザどうしで直接やり取りするので、ここでは「誰が入っているか」と、つなぐための合図だけを扱う
import { z } from 'zod';
import { randomId } from '../engine/room';
import type { Ctx, Env } from './env';
import { HttpError } from './util';

/** この時間つながりが確認できなければ、通話から抜けたとみなす */
export const CALL_MS = 40_000;
const SIGNAL_MS = 60_000;
const MAX_PEOPLE = 16;

export const CallZ = z.discriminatedUnion('op', [
  z.object({ op: z.literal('join') }),
  z.object({ op: z.literal('leave'), peer: z.string().max(40) }),
  z.object({ op: z.literal('signal'), peer: z.string().max(40), to: z.string().max(40), data: z.string().max(16_000) }),
]);

export interface CallPoll {
  peer: string;
  /** 受け取り終わった合図の番号 */
  seen: number;
  /** 前回受け取った合図を消してよい */
  ack: boolean;
}

const STUN = [{ urls: ['stun:stun.cloudflare.com:3478'] }];

/** 直接つなぐための接続先。中継（TURN）は、鍵が設定されている時だけ足す */
async function iceServers(env: Env): Promise<{ urls: string[]; username?: string; credential?: string }[]> {
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return STUN;
  try {
    const res = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ttl: 12 * 3600 }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) throw new Error(String(res.status));
    const { iceServers: list } = (await res.json()) as { iceServers: { urls: string[]; username?: string; credential?: string }[] };
    // 53番はブラウザが使えないので除く
    return list.map((s) => ({ ...s, urls: [s.urls].flat().filter((u) => !/:53(\?|$)/.test(u)) })).filter((s) => s.urls.length);
  } catch (e) {
    console.warn('[call] 中継の準備に失敗', String(e));
    return STUN;
  }
}

export const bump = (env: Env, code: string) => env.DB.prepare('UPDATE rooms SET version = version + 1 WHERE code = ?').bind(code);
const sweep = (env: Env) => env.DB.prepare('DELETE FROM call_signals WHERE at < ?').bind(Date.now() - SIGNAL_MS);

export async function joinCall({ env }: Ctx, code: string, userId: string) {
  const now = Date.now();
  const { n } = (await env.DB.prepare('SELECT count(*) AS n FROM room_members WHERE code = ? AND user_id != ? AND call_peer IS NOT NULL AND call_seen > ?')
    .bind(code, userId, now - CALL_MS).first<{ n: number }>())!;
  if (n >= MAX_PEOPLE) throw new HttpError(409, `通話に入れるのは${MAX_PEOPLE}人までです`);
  // 先頭は入った順。後から入った人が、先にいる人へつなぎに行く。
  const peer = now.toString(36).padStart(9, '0') + randomId();
  const [joined] = await env.DB.batch([
    env.DB.prepare('UPDATE room_members SET call_peer = ?, call_seen = ?, last_seen = ? WHERE code = ? AND user_id = ?').bind(peer, now, now, code, userId),
    bump(env, code),
    sweep(env),
  ]);
  if (!joined.meta.changes) throw new HttpError(403, 'この部屋のメンバーではありません', 'not_member');
  return { peer, ice: await iceServers(env) };
}

export async function leaveCall({ env }: Ctx, code: string, userId: string, peer: string) {
  const res = await env.DB.prepare('UPDATE room_members SET call_peer = NULL, call_seen = NULL WHERE code = ? AND user_id = ? AND call_peer = ?')
    .bind(code, userId, peer).run();
  if (res.meta.changes) await env.DB.batch([bump(env, code), env.DB.prepare('DELETE FROM call_signals WHERE target = ? OR sender = ?').bind(peer, peer), sweep(env)]);
}

/** 同じ部屋の通話にいる人にだけ送れる。送れなければ false（相手が抜けた） */
export async function sendSignal({ env, waitUntil }: Ctx, code: string, userId: string, s: { peer: string; to: string; data: string }) {
  const res = await env.DB.prepare(`
    INSERT INTO call_signals (target, sender, data, at) SELECT ?1, ?2, ?3, ?4
    WHERE EXISTS (SELECT 1 FROM room_members WHERE code = ?5 AND user_id = ?6 AND call_peer = ?2)
      AND EXISTS (SELECT 1 FROM room_members WHERE code = ?5 AND call_peer = ?1)
      AND (SELECT count(*) FROM call_signals WHERE target = ?1) < 300
  `).bind(s.to, s.peer, s.data, Date.now(), code, userId).run();
  waitUntil(sweep(env).run());
  return res.meta.changes === 1;
}

/** 状態の確認と一緒に読む分（別の問い合わせを増やさない） */
export function pollQueries({ env }: Ctx, code: string, userId: string, poll: CallPoll) {
  return [
    env.DB.prepare('SELECT call_seen FROM room_members WHERE code = ? AND user_id = ? AND call_peer = ?').bind(code, userId, poll.peer),
    env.DB.prepare('SELECT id, sender AS "from", data FROM call_signals WHERE target = ? AND id > ? ORDER BY id LIMIT 60').bind(poll.peer, poll.seen),
  ];
}

/** しばらくつながらず、ほかの人の一覧から消えていた */
export function wasAway([mine]: D1Result[]) {
  const [row] = mine.results as { call_seen: number }[];
  return !!row && row.call_seen < Date.now() - CALL_MS;
}

export function pollResult({ env, waitUntil }: Ctx, poll: CallPoll, [mine, signals]: D1Result[]) {
  // 別の画面で入り直した時は、古い画面の通話を終える
  if (!mine.results.length) return { gone: true };
  if (poll.ack) waitUntil(env.DB.prepare('DELETE FROM call_signals WHERE target = ? AND id <= ?').bind(poll.peer, poll.seen).run());
  return { signals: signals.results as { id: number; from: string; data: string }[] };
}
