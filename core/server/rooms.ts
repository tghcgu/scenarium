// 部屋（1回のプレイ）の保存と同期。Pagesでは部屋を常駐させられないので、
// 状態はD1に保存し、ブラウザは約1.5秒ごとに変化を確認する（ポーリング）。
import type { ClientAction, FxEvent, RoomListItem } from '../../shared/protocol';
import { playAction } from '../engine/commands';
import type { Scenario } from '../../shared/scenario';
import type { DiscordEvent, DiscordLink, InternalFx, Member, RoomData, RoomHooks } from '../engine/room';
import { createRoomData, GameError, Room } from '../engine/room';
import { buildView, itemView } from '../engine/view';
import { ActionZ } from './actions';
import { bump, CALL_MS, type CallPoll, CallZ, joinCall, leaveCall, pollQueries, pollResult, sendSignal, wasAway } from './call';
import { discordBotReady, loginAs, type User } from './auth';
import * as bot from './discord';
import type { Ctx, Env } from './env';
import { mediaMap, resolveMedia } from './media';
import { hmac, HttpError, json, randomCode, safeEqual, secretOf } from './util';

const ONLINE_MS = 40_000;
const TOUCH_MS = 15_000;
const VOICE_WARNING = 'Discordのボイスチャンネルに入っていないため、ボイスは移動しませんでした（先にDiscordでボイスに入ってください）';

export function originOf(ctx: Ctx) {
  return new URL(ctx.request.url).origin;
}

/** 1回の読み込みの間に起きたこと（変更・通知・Discordへの出来事）を集める */
export class RoomContext {
  changed = false;
  discordEvents: DiscordEvent[] = [];
  readonly hooks: RoomHooks;
  constructor(private map: Map<string, string>) {
    this.hooks = {
      changed: () => {
        this.changed = true;
      },
      fx: (room, to, fx) => {
        pushFx(room.d, to, fx);
        this.changed = true;
      },
      discord: (_room, ev) => {
        this.discordEvents.push(ev);
      },
      mediaUrl: (room, ref) => resolveMedia(this.map, room.sc, ref),
    };
  }
}

function pushFx(d: RoomData, to: string[] | 'all', fx: InternalFx) {
  d.fx ??= [];
  d.fxSeq = (d.fxSeq ?? 0) + 1;
  d.fx.push({ seq: d.fxSeq, ts: Date.now(), to, fx });
  if (d.fx.length > 80) d.fx.splice(0, d.fx.length - 80);
}

interface Loaded {
  room: Room;
  rc: RoomContext;
  version: number;
}

async function load(env: Env, code: string): Promise<Loaded> {
  if (!/^[A-Z0-9]{4,8}$/.test(code)) throw new HttpError(404, '部屋が見つかりません（コードを確認してください）', 'not_found');
  const row = await env.DB.prepare('SELECT version, data FROM rooms WHERE code = ?').bind(code).first<{ version: number; data: string }>();
  if (!row) throw new HttpError(404, '部屋が見つかりません（コードを確認してください）', 'not_found');
  const data = JSON.parse(row.data) as RoomData;
  const rc = new RoomContext(await mediaMap(env, data.scenario));
  return { room: new Room(data, rc.hooks), rc, version: row.version };
}

/** 読み込み → 変更 → 保存（同時に誰かが変更していたら最初からやり直す） */
export async function withRoom<T>(
  ctx: Ctx,
  code: string,
  fn: (room: Room, rc: RoomContext) => T | Promise<T>,
  opts: { awaitDiscord?: boolean } = {},
): Promise<{ result: T } & Loaded> {
  const env = ctx.env;
  for (let attempt = 0; attempt < 6; attempt++) {
    const l = await load(env, code);
    await fillPresence(env, code, l.room, '');
    const result = await fn(l.room, l.rc);
    if (!l.rc.changed) return { result, ...l };
    const d = l.room.d;
    d.updatedAt = Date.now();
    bot.recordLocationMoves(l.room, l.rc.discordEvents, l.version + 1);
    const res = await env.DB.prepare(
      'UPDATE rooms SET data = ?, version = version + 1, status = ?, next_tick = ?, fx_seq = ?, guild_id = ?, channel_id = ?, text_channel_id = ?, updated_at = ? WHERE code = ? AND version = ?',
    )
      .bind(
        JSON.stringify(d),
        d.status,
        l.room.nextDue(),
        d.fxSeq ?? 0,
        d.discord?.guildId ?? null,
        d.discord?.channelId ?? null,
        d.discord?.textChannelId ?? null,
        d.updatedAt,
        code,
        l.version,
      )
      .run();
    if (res.meta.changes === 1) {
      l.version += 1;
      if (l.rc.discordEvents.length && d.discord && discordBotReady(env)) {
        const job = bot.processEvents(env, originOf(ctx), l.room, l.rc.discordEvents)
          .then(async ({ notInVoice }) => {
            if (!notInVoice.length) return;
            await withRoom(ctx, code, room => {
              if (room.d.id !== d.id || room.d.status !== 'playing' || room.d.pause) return;
              for (const id of notInVoice) {
                const member = room.member(id);
                if (member && bot.isCurrentLocationMove(member, l.version)) room.toast([id], VOICE_WARNING);
              }
            });
          })
          .catch(e => console.error('[discord]', e));
        // 場所の移動では画面と操作をすぐに返す。未接続の通知は後から本人に届く。
        if (opts.awaitDiscord && !l.rc.discordEvents.some(ev => ev.type === 'moved')) await job;
        else ctx.waitUntil(job);
      }
      return { result, ...l };
    }
  }
  throw new HttpError(409, '操作が混み合っています。もう一度お試しください');
}

// ---------------------------------------------------------------- 作成
export async function createRoom(
  ctx: Ctx,
  opts: {
    sc: Scenario;
    scenarioId: string;
    mode: 'gm' | 'gmless';
    host: User;
    test?: boolean;
    allowGuests?: boolean;
    /** 通話をこのサイトの中で行う */
    call?: boolean;
    discord?: DiscordLink;
    startPhase?: string;
    line?: number;
  },
): Promise<{ code: string; room: Room }> {
  const env = ctx.env;
  const rc = new RoomContext(await mediaMap(env, opts.sc));
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = randomCode();
    const data = createRoomData(opts.sc, { code, mode: opts.mode, test: opts.test, allowGuests: opts.allowGuests, call: opts.call });
    data.fx = [];
    data.fxSeq = 0;
    if (opts.discord) data.discord = opts.discord;
    const room = new Room(data, rc.hooks);
    const host = room.addMember({
      name: opts.host.name,
      avatar: opts.host.avatar,
      discordId: opts.host.id,
      role: opts.mode === 'gm' || opts.test ? 'gm' : 'player',
      host: true,
    });
    if (opts.test) for (const c of opts.sc.characters.filter((x) => x.playable)) room.addMember({ name: `${c.name}役`, role: 'player', virtual: true, charId: c.id });
    if (opts.startPhase) room.gmGoto(host, opts.startPhase, opts.line);
    const now = Date.now();
    try {
      await env.DB.batch([
        env.DB.prepare(
          'INSERT INTO rooms (code, version, data, owner_id, scenario_id, title, status, test, guild_id, channel_id, text_channel_id, next_tick, fx_seq, created_at, updated_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)',
        ).bind(
          code,
          JSON.stringify(data),
          opts.host.id,
          opts.scenarioId,
          opts.sc.meta.title,
          data.status,
          opts.test ? 1 : 0,
          data.discord?.guildId ?? null,
          data.discord?.channelId ?? null,
          room.nextDue(),
          data.fxSeq ?? 0,
          now,
          now,
        ),
        env.DB.prepare('INSERT OR REPLACE INTO room_members (code, user_id, role, joined_at, last_seen) VALUES (?, ?, ?, ?, ?)').bind(code, opts.host.id, host.role, now, now),
      ]);
    } catch (e) {
      if (/UNIQUE|constraint/i.test(String(e))) continue;
      throw e;
    }
    ctx.waitUntil(cleanupOldRooms(ctx));
    return { code, room };
  }
  throw new HttpError(500, '部屋コードを作れませんでした');
}

async function cleanupOldRooms(ctx: Ctx) {
  if (Math.random() > 0.2) return;
  const { env } = ctx;
  const now = Date.now();
  // 誰もいない卓も期限を過ぎたら終了通知を送り、終了後に削除する。
  const expired = await env.DB.prepare(
    "SELECT code FROM rooms WHERE test = 0 AND status = 'playing' AND created_at <= ? AND json_extract(data, '$.startedAt') <= ? LIMIT 5",
  ).bind(now - 30 * 86400_000, now - 30 * 86400_000).all<{ code: string }>();
  for (const row of expired.results) await withRoom(ctx, row.code, (room) => room.tick(now));
  await env.DB.batch([
    env.DB.prepare("DELETE FROM rooms WHERE (status != 'playing' AND updated_at < ?) OR (test = 1 AND updated_at < ?)").bind(now - 14 * 86400_000, now - 86400_000),
    env.DB.prepare('DELETE FROM room_members WHERE code NOT IN (SELECT code FROM rooms)'),
    env.DB.prepare('DELETE FROM call_signals WHERE at < ?').bind(now - 60_000),
  ]);
}

// ---------------------------------------------------------------- 参加
/** この人の席。Discordでログインしていない人（IDを入れた／一覧から選んだだけ）は、進行役・GMの席には座れない */
function selfOf(room: Room, user: User): Member | undefined {
  const m = room.memberByDiscord(user.id);
  if (m && user.guest && (m.role === 'gm' || m.host)) throw new HttpError(401, '進行役はDiscordでログインしてください', 'login');
  return m;
}

/** ログインしていない人が入れる席（GM・進行役・テスト用は除く） */
function openSeat(m: Member) {
  return !!m.discordId && !m.virtual && m.role !== 'gm' && !m.host;
}

/** Discordのユーザーを探す範囲：連携したサーバー。まだなら、進行役が管理しているサーバー */
async function guildScope(env: Env, room: Room): Promise<string[]> {
  if (room.d.discord?.guildId) return [room.d.discord.guildId];
  const host = room.d.members.find((m) => (m.role === 'gm' || m.host) && m.discordId && !m.virtual);
  if (!host?.discordId) return [];
  return (await bot.manageableGuilds(env, host.discordId).catch(() => [])).map((g) => g.id);
}

/** URLを開いた人向け（ログイン前）：部屋の名前と、選べる参加者の一覧 */
export async function roomEntry(ctx: Ctx, code: string) {
  const { room } = await load(ctx.env, code);
  if (room.d.test) throw new HttpError(404, '部屋が見つかりません', 'not_found');
  const { results } = await ctx.env.DB.prepare('SELECT user_id FROM room_members WHERE code = ?').bind(room.d.code).all<{ user_id: string }>();
  const entered = new Set(results.map((r) => r.user_id));
  const seats = room.d.members.filter(openSeat).map((m) => {
    const ch = room.character(m.charId);
    return { id: m.id, name: m.name, avatar: m.avatar, char: ch?.name, color: ch?.color, entered: entered.has(m.discordId!) };
  });
  seats.sort((a, b) => Number(a.entered) - Number(b.entered));
  return json({
    code: room.d.code,
    title: room.sc.meta.title,
    status: room.d.status,
    mode: room.d.mode,
    cover: room.mediaUrl(room.sc.meta.cover ?? room.sc.look.titleBg),
    allowGuests: room.d.allowGuests,
    canUseId: room.d.allowGuests && discordBotReady(ctx.env),
    seats,
  });
}

/** 一覧から自分を選んで入る（ログインなし） */
export async function roomClaim(ctx: Ctx, code: string, memberId: string) {
  const { room } = await load(ctx.env, code);
  if (room.d.test) throw new HttpError(403, 'テストプレイの部屋には入れません');
  const m = room.member(memberId);
  if (!m || !openSeat(m)) throw new HttpError(404, 'その参加者は見つかりません。ページを開き直してください');
  const user: User = { id: m.discordId!, name: m.name, avatar: m.avatar, guest: true };
  await addMembership(ctx.env, room.d.code, user, m.role);
  return loginAs(ctx, user, { ok: true, role: m.role });
}

/** DiscordのユーザーIDかユーザー名を入れて入る（ログインなし） */
export async function roomGuest(ctx: Ctx, code: string, input: string) {
  const env = ctx.env;
  if (!discordBotReady(env)) throw new HttpError(503, 'IDでは入れません（Discord Botが未設定です）。Discordでログインしてください');
  const pre = await load(env, code);
  if (pre.room.d.test) throw new HttpError(403, 'テストプレイの部屋には入れません');
  const du = await bot.findDiscordUser(env, String(input ?? ''), await guildScope(env, pre.room));
  if (!du) throw new HttpError(404, '見つかりませんでした。Discordのユーザー名（プロフィールに出ている英数字の名前）を確かめてください');
  const user: User = { id: du.id, name: du.name, avatar: du.avatar, guest: true };
  const r = await withRoom(ctx, code, (room) => {
    const m = selfOf(room, user);
    if (m) return m.role;
    if (!room.d.allowGuests) throw new HttpError(403, 'この部屋には、GMが登録した人だけが入れます。GMに登録してもらってください', 'invite_only');
    return room.addMember({ name: user.name, avatar: user.avatar, discordId: user.id, role: 'player' }).role;
  });
  await addMembership(env, code, user, r.result);
  return loginAs(ctx, user, { ok: true, role: r.result });
}

/** GM：参加者を登録するために、Discordのサーバーのメンバーを名前で探す */
export async function roomDiscordSearch(ctx: Ctx, code: string, user: User, q: string) {
  const { room } = await load(ctx.env, code);
  const self = selfOf(room, user);
  if (!self || !room.canControl(self)) throw new HttpError(403, '進行役だけが使えます');
  if (!discordBotReady(ctx.env)) return json({ users: [], note: 'Discord Botが設定されていません' });
  const guilds = await guildScope(ctx.env, room);
  if (!guilds.length) return json({ users: [], note: 'Botが入っていて、あなたが管理しているDiscordサーバーがありません' });
  const users = await bot.searchMembers(ctx.env, guilds, q);
  return json({ users: users.map((u) => ({ ...u, registered: !!room.memberByDiscord(u.id) })) });
}

/** GM：参加者を先に登録しておく（本人はURLを開いて一覧から選ぶだけで入れる） */
export async function roomAddPlayer(ctx: Ctx, code: string, user: User, discordId: string) {
  const env = ctx.env;
  if (!discordBotReady(env)) throw new HttpError(503, 'Discord Botが設定されていません');
  const pre = await load(env, code);
  const self = selfOf(pre.room, user);
  if (!self || !pre.room.canControl(self)) throw new HttpError(403, '進行役だけが登録できます');
  const du = await bot.findDiscordUser(env, String(discordId ?? ''), await guildScope(env, pre.room));
  if (!du) throw new HttpError(404, 'そのユーザーが見つかりません');
  await withRoom(ctx, code, (room) => {
    if (room.memberByDiscord(du.id)) throw new GameError(`${du.name}さんはもう登録されています`);
    room.addMember({ name: du.name, avatar: du.avatar, discordId: du.id, role: 'player' });
  });
  return json({ ok: true, name: du.name });
}

async function addMembership(env: Env, code: string, user: User, role: string) {
  const now = Date.now();
  // 通話に入ったまま別のタブから入り直しても、通話は切らない
  await env.DB.prepare(`
    INSERT INTO room_members (code, user_id, role, joined_at, last_seen) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (code, user_id) DO UPDATE SET role = excluded.role, joined_at = excluded.joined_at, last_seen = excluded.last_seen
  `).bind(code, user.id, role, now, now).run();
}

export async function roomInfo(ctx: Ctx, code: string, user: User) {
  const { room } = await load(ctx.env, code);
  const sc = room.sc;
  const me = selfOf(room, user);
  return json({
    code: room.d.code,
    title: sc.meta.title,
    description: sc.meta.description,
    status: room.d.status,
    mode: room.d.mode,
    allowGuests: room.d.allowGuests && !room.d.test,
    cover: room.mediaUrl(sc.meta.cover ?? sc.look.titleBg),
    playersMin: sc.meta.playersMin,
    playersMax: sc.meta.playersMax,
    memberCount: room.d.members.filter((m) => !m.virtual).length,
    test: room.d.test,
    discord: !!room.d.discord,
    me: me ? { member: true, role: me.role } : { member: false },
  });
}

export async function roomJoin(ctx: Ctx, code: string, user: User, spectator: boolean) {
  const r = await withRoom(ctx, code, (room) => {
    if (room.d.test) throw new HttpError(403, 'テストプレイの部屋には入れません');
    const m = selfOf(room, user);
    if (m) {
      if (!spectator && m.role === 'spectator') {
        m.role = 'player';
        room.changed();
      }
      return m.role;
    }
    if (!room.d.allowGuests) throw new HttpError(403, 'この部屋は、進行役が作ったDiscordの案内の「参加する」ボタンから入ってください', 'invite_only');
    return room.addMember({ name: user.name, avatar: user.avatar, discordId: user.id, role: spectator ? 'spectator' : 'player' }).role;
  });
  await addMembership(ctx.env, code, user, r.result);
  return json({ ok: true, role: r.result });
}

/** Discordの「参加する」「観戦する」ボタン */
export async function discordJoin(ctx: Ctx, code: string, user: User, spectator: boolean): Promise<string> {
  const r = await withRoom(ctx, code, (room) => {
    if (room.d.status === 'ended') throw new GameError('この卓は終了しています');
    let m = room.memberByDiscord(user.id);
    if (!m) m = room.addMember({ name: user.name, avatar: user.avatar, discordId: user.id, role: spectator ? 'spectator' : 'player' });
    else if (!spectator && m.role === 'spectator') {
      m.role = 'player';
      room.changed();
    }
    return m.role;
  });
  await addMembership(ctx.env, code, user, r.result);
  return r.result;
}

export async function myRooms(env: Env, user: User, gmOnly = false): Promise<RoomListItem[]> {
  // 入室時の役職は後から変わる。本人の参加履歴の中から、今も席がある部屋だけを返す。
  const { results } = await env.DB.prepare(`
    SELECT r.code, r.title, r.status, r.test, r.updated_at AS updatedAt,
           json_extract(seat.value,'$.role') AS role, json_extract(r.data,'$.pause.kind') AS pause
    FROM room_members m JOIN rooms r ON r.code = m.code
    JOIN json_each(r.data,'$.members') seat ON json_extract(seat.value,'$.discordId') = m.user_id
    WHERE m.user_id = ? AND coalesce(json_extract(seat.value,'$.virtual'), 0) = 0
      ${gmOnly ? "AND json_extract(seat.value,'$.role') = 'gm'" : ''}
    ORDER BY r.updated_at DESC, r.code
    ${gmOnly ? '' : 'LIMIT 20'}
  `).bind(user.id).all<Omit<RoomListItem, 'test' | 'pause'> & { test: number; pause: RoomListItem['pause'] | null }>();
  return results.map(r => ({ ...r, test: !!r.test, pause: r.pause ?? undefined }));
}

export async function findRoomByChannel(env: Env, guildId: string, channelId: string): Promise<string | null> {
  const r = await env.DB.prepare(
    "SELECT code FROM rooms WHERE guild_id = ? AND (channel_id = ? OR text_channel_id = ?) AND status != 'ended' ORDER BY created_at DESC LIMIT 1",
  )
    .bind(guildId, channelId, channelId)
    .first<{ code: string }>();
  return r?.code ?? null;
}

// ---------------------------------------------------------------- 表示（ポーリング）
async function fillPresence(env: Env, code: string, room: Room, selfId: string) {
  const { results } = await env.DB.prepare('SELECT user_id, last_seen, call_peer, call_seen FROM room_members WHERE code = ?')
    .bind(code).all<{ user_id: string; last_seen: number | null; call_peer: string | null; call_seen: number | null }>();
  const now = Date.now();
  const rows = new Map(results.map((r) => [r.user_id, r]));
  room.online.clear();
  room.callPeers.clear();
  for (const m of room.d.members) {
    if (!m.discordId) continue;
    const row = rows.get(m.discordId);
    if (m.discordId === selfId || now - (row?.last_seen ?? 0) < ONLINE_MS) room.online.set(m.id, 1);
    if (row?.call_peer && now - (row.call_seen ?? 0) < CALL_MS) room.callPeers.set(m.id, row.call_peer);
  }
}

async function touch(env: Env, code: string, userId: string, peer = '') {
  await env.DB.prepare(`
    UPDATE room_members SET last_seen = ?1, call_seen = CASE WHEN call_peer = ?2 THEN ?1 ELSE call_seen END
    WHERE code = ?3 AND user_id = ?4 AND (last_seen IS NULL OR last_seen < ?1 - ?5)
  `).bind(Date.now(), peer, code, userId, TOUCH_MS).run();
}

function fxFor(room: Room, viewer: Member, self: Member, tester: Member | undefined, since: number): { seq: number; fx: FxEvent }[] {
  if (since < 0) return [];
  const out: { seq: number; fx: FxEvent }[] = [];
  for (const r of room.d.fx ?? []) {
    if (r.seq <= since) continue;
    const hit =
      r.to === 'all' || r.to.includes(viewer.id) || r.to.includes(self.id) || (!!tester && r.to.some((id) => room.member(id)?.virtual));
    if (!hit) continue;
    if (r.fx.kind === 'item') {
      out.push({ seq: r.seq, fx: { kind: 'popup', title: r.fx.title, text: r.fx.text, item: itemView(room, r.fx.itemId, viewer) } });
    } else out.push({ seq: r.seq, fx: r.fx });
  }
  return out;
}

async function viewPayload(env: Env, code: string, l: Loaded, user: User, as: string | undefined, fxSince: number) {
  const room = l.room;
  const self = selfOf(room, user);
  if (!self) throw new HttpError(403, 'この部屋のメンバーではありません', 'not_member');
  const tester = room.d.test && self.role === 'gm' ? self : undefined;
  const viewer = (tester && as && room.member(as)) || self;
  await fillPresence(env, code, room, user.id);
  const view = buildView(room, viewer, { tester, perspective: room.d.status === 'ended' ? as : undefined, botReady: discordBotReady(env) });
  return { changed: true, version: l.version, view, fx: fxFor(room, viewer, self, tester, fxSince), fxSeq: room.d.fxSeq ?? 0 };
}

async function watchKey(env: Env, room: Room) {
  return hmac(secretOf(env), `watch\n${room.id}\n${room.d.code}`, 32);
}

export async function watchLink(ctx: Ctx, code: string, user: User) {
  const { room } = await load(ctx.env, code);
  if (room.d.test || selfOf(room, user)?.role !== 'gm') throw new HttpError(403, 'GMだけが観戦用のリンクを作れます');
  return json({ key: await watchKey(ctx.env, room) });
}

export async function roomState(ctx: Ctx, code: string, user: User | null, q: { v: number; fx: number; as?: string; call?: CallPoll }) {
  const env = ctx.env;
  if (!/^[A-Z0-9]{4,8}$/.test(code)) throw new HttpError(404, '部屋が見つかりません', 'not_found');
  const poll = user ? q.call : undefined;
  const [{ results: [head] }, ...rows] = await env.DB.batch<{ version: number; next_tick: number | null; fx_seq: number }>([
    env.DB.prepare('SELECT version, next_tick, fx_seq FROM rooms WHERE code = ?').bind(code),
    ...(poll ? pollQueries(ctx, code, user!.id, poll) : []),
  ]);
  if (!head) throw new HttpError(404, '部屋が見つかりません', 'not_found');
  const call = poll && pollResult(ctx, poll, rows);
  const back = !!poll && wasAway(rows);
  if (user) ctx.waitUntil(touch(env, code, user.id, poll?.peer).then(() => (back ? bump(env, code).run() : undefined)));
  let loaded: Loaded | null = null;
  if (!user) {
    loaded = await load(env, code);
    const key = ctx.request.headers.get('x-watch-key') ?? '';
    if (loaded.room.d.test || !safeEqual(key, await watchKey(env, loaded.room))) throw new HttpError(403, 'このリンクでは観戦できません');
  }
  if (head.next_tick && head.next_tick <= Date.now()) {
    loaded = await withRoom(ctx, code, (room) => room.tick(Date.now()));
  } else if (q.v === head.version && q.fx >= head.fx_seq) {
    return json({ changed: false, version: head.version, call });
  }
  loaded ??= await load(env, code);
  if (!user) {
    const room = loaded.room;
    const observer: Member = { id: 'watch', name: '観戦', role: 'gm', host: false, ready: false, token: '', notes: '', joinedAt: 0 };
    await fillPresence(env, code, room, '');
    const view = buildView(room, observer, { perspective: q.as, botReady: false });
    view.me = { ...view.me, role: 'spectator', gm: false, control: false };
    view.room.watching = true;
    view.room.guide = view.gm?.guide;
    view.canAdvance = false;
    if (view.phase?.gate) view.phase.gate.canConfirm = false;
    if (view.script) {
      view.script.myTurn = view.script.canBack = view.script.canAdvance = false;
      if (view.script.choice) view.script.choice.canChoose = false;
    }
    if (view.vote) view.vote.canVote = false;
    for (const el of [...view.hud, ...(view.screen?.elements ?? [])]) if (el.type !== 'system') el.clickable = false;
    return json({ changed: true, version: loaded.version, view, fx: fxFor(room, observer, observer, undefined, q.fx), fxSeq: room.d.fxSeq ?? 0 });
  }
  return json({ ...(await viewPayload(env, code, loaded, user, q.as, q.fx)), call });
}

/** サイトの中の通話に入る・抜ける・つなぐための合図を送る */
export async function roomCall(ctx: Ctx, code: string, user: User, body: unknown) {
  const parsed = CallZ.safeParse(body);
  if (!parsed.success) throw new HttpError(400, '不正な操作です');
  const a = parsed.data;
  if (a.op === 'signal') return json({ ok: await sendSignal(ctx, code, user.id, a) });
  if (a.op === 'leave') {
    await leaveCall(ctx, code, user.id, a.peer);
    return json({ ok: true });
  }
  const { room } = await load(ctx.env, code);
  if (!selfOf(room, user)) throw new HttpError(403, 'この部屋のメンバーではありません', 'not_member');
  if (!room.d.call) throw new HttpError(409, 'この部屋の通話はDiscordです');
  return json(await joinCall(ctx, code, user.id));
}

// ---------------------------------------------------------------- 操作
async function dispatch(ctx: Ctx, room: Room, rc: RoomContext, user: User, as: string | undefined, a: ClientAction): Promise<unknown> {
  const env = ctx.env;
  const self = selfOf(room, user);
  if (!self) throw new HttpError(403, 'この部屋のメンバーではありません', 'not_member');
  if (room.d.status === 'playing' && Date.now() >= (room.expiresAt() ?? Infinity)) return room.tick(Date.now());
  if (room.d.pause && a.t !== 'pause') throw new GameError('卓が止まっています。再開をお待ちください');
  switch (a.t) {
    case 'voice':
      if (!discordBotReady(env)) throw new GameError('Discord Botが設定されていません');
      return bot.moveSelf(env, room, self, a.target);
    case 'gm.kick': {
      const target = room.member(a.member);
      room.kick(self, a.member);
      if (target?.discordId) ctx.waitUntil(env.DB.prepare('DELETE FROM room_members WHERE code = ? AND user_id = ?').bind(room.d.code, target.discordId).run());
      return;
    }
    case 'gm.discord': {
      if (!room.canControl(self)) throw new GameError('進行役だけが操作できます');
      if (!discordBotReady(env)) throw new GameError('Discord Botが設定されていません');
      if (a.op === 'voice-main' || a.op === 'voice-private') return bot.voiceMove(env, room, a.op === 'voice-main' ? 'main' : 'private');
      if (a.op === 'mute' || a.op === 'unmute') {
        const msg = await bot.setMute(env, room, a.op === 'mute');
        rc.changed = true;
        return msg;
      }
      return;
    }
    case 'gm.discordLink':
      return;
    case 'gm.call': {
      const message = playAction(room, self, as, a);
      // Discordでミュートしたまま切り替えると、その人は別の通話でも話せなくなる
      if (a.op === 'site' && room.d.discord?.muted.length && discordBotReady(env)) await bot.setMute(env, room, false);
      return message;
    }
    default:
      return playAction(room, self, as, a);
  }
}

/** Discordとの連携・チャンネル作成/削除は、先にDiscordを操作してから保存する（やり直しで二重に作らないため） */
async function discordStructural(ctx: Ctx, code: string, user: User, a: Extract<ClientAction, { t: 'gm.discord' } | { t: 'gm.discordLink' }>) {
  const env = ctx.env;
  if (!discordBotReady(env)) throw new GameError('Discord Botが設定されていません');
  const l = await load(env, code);
  const self = selfOf(l.room, user);
  if (!self || !l.room.canControl(self)) throw new GameError('進行役だけが操作できます');
  if (l.room.d.pause) throw new GameError('再開してから操作してください');
  const origin = originOf(ctx);
  let message = '';
  if (a.t === 'gm.discordLink') {
    if (l.room.d.discord) throw new GameError('すでにDiscordと連携しています');
    const create = a.channels ?? true;
    const perms = await bot.memberPermissions(env, a.guildId, user.id).catch(() => {
      throw new GameError('そのサーバーのメンバーではありません');
    });
    if (create && !bot.canManageChannels(perms)) throw new GameError('チャンネルを作るには、そのサーバーで「チャンネルの管理」権限が必要です');
    if (a.channelId && !(await bot.textChannels(env, a.guildId)).some((c) => c.id === a.channelId)) throw new GameError('そのチャンネルが見つかりません');
    if (!create && !a.channelId) throw new GameError('案内を出すチャンネルを選んでください');
    const guild = await bot.dapi<{ name: string }>(env, 'GET', `/guilds/${a.guildId}`);
    l.room.d.discord = { guildId: a.guildId, guildName: guild.name, channelId: a.channelId ?? '', charVoice: {}, created: [], muted: [], locVoice: {} };
    // 専用カテゴリー・進行チャンネル・ボイス（全体・キャラ別・場所別）をまとめて作る
    if (create) await bot.setupChannels(env, l.room);
    // 案内（参加ボタン）は、作った進行チャンネルに出す
    const panelChannel = a.channelId || l.room.d.discord.textChannelId;
    if (panelChannel) {
      l.room.d.discord.channelId = panelChannel;
      const panel = await bot.postMessage(env, panelChannel, bot.panelPayload(l.room, origin)).catch(() => null);
      if (panel) l.room.d.discord.panelMessageId = panel.id;
    }
    const made = l.room.d.call ? '専用のカテゴリーと進行チャンネル' : '専用のカテゴリー・進行チャンネル・ボイス（全体・キャラ別・場所別）';
    message = create ? `「${guild.name}」に、${made}を用意しました` : `「${guild.name}」と連携しました`;
  } else if (a.op === 'setup') {
    if (!l.room.d.discord) throw new GameError('先にDiscordのサーバーと連携してください');
    const perms = await bot.memberPermissions(env, l.room.d.discord.guildId, user.id).catch(() => 0n);
    if (!bot.canManageChannels(perms)) throw new GameError('チャンネルを作るには、そのサーバーで「チャンネルの管理」権限が必要です');
    if (l.room.d.discord.categoryId && (l.room.d.call || l.room.d.discord.mainVoiceId)) return 'すでに作成済みです';
    await bot.setupChannels(env, l.room);
    message = 'カテゴリーとチャンネルを作成しました';
  } else {
    message = await bot.cleanupChannels(env, l.room);
  }
  const link = l.room.d.discord;
  await withRoom(ctx, code, (room) => {
    room.d.discord = link;
    room.changed();
    room.notifyMembers();
  });
  return message;
}

/** 部屋を作った直後に、Discordに卓を用意する（チャンネルを全部作る） */
export async function prepareDiscord(ctx: Ctx, code: string, user: User, guildId: string) {
  return discordStructural(ctx, code, user, { t: 'gm.discordLink', guildId, channels: true });
}

export async function roomAct(ctx: Ctx, code: string, user: User, body: { a?: unknown; as?: string; fx?: number }) {
  const parsed = ActionZ.safeParse(body.a);
  if (!parsed.success) return json({ ok: false, error: '不正な操作です' });
  const a = parsed.data as ClientAction;
  try {
    if (a.t === 'gm.discordLink' || (a.t === 'gm.discord' && (a.op === 'setup' || a.op === 'cleanup'))) {
      const message = await discordStructural(ctx, code, user, a);
      const l = await load(ctx.env, code);
      return json({ ok: true, data: message, ...(await viewPayload(ctx.env, code, l, user, body.as, body.fx ?? -1)) });
    }
    const awaitDiscord = a.t === 'click' || a.t === 'move' || a.t === 'answer' || a.t === 'choose' || a.t === 'advance';
    const r = await withRoom(ctx, code, (room, rc) => dispatch(ctx, room, rc, user, body.as, a), { awaitDiscord });
    if (a.t === 'gm.role' && a.role === 'gm') {
      // 事前登録した人を入室前に任命した場合も、本人の一覧から部屋を開けるようにする。
      const gm = r.room.member(a.member);
      if (gm?.discordId && !gm.virtual && gm.role === 'gm') {
        await ctx.env.DB.prepare("INSERT OR IGNORE INTO room_members (code,user_id,role,joined_at) VALUES (?,?,'gm',?)")
          .bind(code, gm.discordId, gm.joinedAt).run();
      }
    }
    const payload = await viewPayload(ctx.env, code, r, user, body.as, body.fx ?? -1);
    return json({ ok: true, data: r.result, ...payload });
  } catch (e) {
    if (e instanceof GameError) return json({ ok: false, error: e.message });
    throw e;
  }
}
