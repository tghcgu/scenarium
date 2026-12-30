// Discord Bot の操作（REST API）。常時接続はせず、必要な時にAPIを呼ぶ
import { formatSeconds, locationVoiceGroups } from '../../shared/scenario';
import { APP_NAME } from '../../shared/brand';
import type { DiscordEvent, Member, Room } from '../engine/room';
import { GameError } from '../engine/room';
import { avatarUrl } from './auth';
import { apiBase } from './config';
import type { Env } from './env';

const UA = 'DiscordBot (scenarium, 0.2)';

export class DiscordApiError extends Error {
  constructor(
    public status: number,
    public body: string,
    public code?: number,
  ) {
    super(`Discord API ${status}: ${body.slice(0, 300)}`);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function dapi<T = any>(env: Env, method: string, path: string, body?: unknown, reason?: string, retryIf?: () => Promise<boolean>): Promise<T> {
  if (!env.DISCORD_TOKEN) throw new GameError('Discord Botが設定されていません');
  for (let attempt = 0; attempt < 2; attempt++) {
    const headers: Record<string, string> = { Authorization: `Bot ${env.DISCORD_TOKEN}`, 'User-Agent': UA };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (reason) headers['X-Audit-Log-Reason'] = encodeURIComponent(reason);
    const res = await fetch(apiBase(env) + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (res.status === 429 && attempt === 0) {
      const j = (await res.json().catch(() => ({}))) as { retry_after?: number };
      await new Promise((r) => setTimeout(r, Math.min(5000, (j.retry_after ?? 1) * 1000)));
      if (retryIf && !(await retryIf())) throw new DiscordApiError(429, '移動先が変わったため再試行を中止');
      continue;
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    if (!res.ok) {
      let code: number | undefined;
      try {
        code = JSON.parse(text).code;
      } catch {
        /* そのまま */
      }
      throw new DiscordApiError(res.status, text, code);
    }
    return (text ? JSON.parse(text) : undefined) as T;
  }
  throw new DiscordApiError(429, 'rate limited');
}

const P = {
  VIEW: 1n << 10n,
  MANAGE_CHANNELS: 1n << 4n,
  SEND: 1n << 11n,
  EMBED: 1n << 14n,
  HISTORY: 1n << 16n,
  CONNECT: 1n << 20n,
  SPEAK: 1n << 21n,
  MUTE: 1n << 22n,
  MOVE: 1n << 24n,
};
const bits = (...xs: bigint[]) => xs.reduce((a, b) => a | b, 0n).toString();

function color(hex?: string) {
  const n = parseInt((hex ?? '').replace('#', ''), 16);
  return Number.isFinite(n) ? n : 0x7c5cff;
}

export function roomLink(origin: string, room: Room) {
  return `${origin}/r/${room.d.code}`;
}

// ---------------------------------------------------------------- 卓の案内（参加ボタン）
export function panelPayload(room: Room, origin: string) {
  const sc = room.sc;
  const ended = room.d.status === 'ended';
  const fmt = (m: Member) => (m.discordId ? `<@${m.discordId}>` : m.name) + (m.charId ? `（${room.charName(m.charId)}）` : '');
  const gms = room.d.mode === 'gm' ? room.d.members.filter((m) => m.role === 'gm') : room.d.members.filter((m) => m.host);
  const players = room.d.members.filter((m) => m.role === 'player' && !m.virtual);
  const specs = room.d.members.filter((m) => m.role === 'spectator');
  const status = room.d.pause ? (room.d.pause.kind === 'emergency' ? '緊急停止中' : '中断中') :
    room.d.status === 'lobby' ? '参加者を募集中' : room.d.status === 'playing' ? `プレイ中（${room.phase()?.name ?? ''}）` : '終了しました';
  const fields = [
    { name: room.d.mode === 'gm' ? 'GM' : '進行役', value: gms.map(fmt).join('\n').slice(0, 1000) || '―', inline: true },
    { name: `プレイヤー（${players.length}/${sc.meta.playersMax}）`, value: players.map(fmt).join('\n').slice(0, 1000) || 'まだいません', inline: true },
  ];
  if (specs.length) fields.push({ name: '観戦', value: specs.map(fmt).join('\n').slice(0, 1000), inline: true });
  return {
    embeds: [
      {
        title: `🔎 ${sc.meta.title}`.slice(0, 256),
        url: roomLink(origin, room),
        color: color(sc.look.accent),
        description: [
          sc.meta.description ? sc.meta.description.slice(0, 300) : null,
          `**モード**：${room.d.mode === 'gm' ? 'GMあり' : 'GMレス'}　**人数**：${sc.meta.playersMin}〜${sc.meta.playersMax}人`,
          `**状態**：${status}`,
        ]
          .filter(Boolean)
          .join('\n'),
        fields,
        footer: { text: room.d.allowGuests ? `部屋コード ${room.d.code}・「ブラウザで開く」から参加できます` : `部屋コード ${room.d.code}・「参加する」を押してからリンクを開き、Discordでログインしてください` },
      },
    ],
    components: [
      {
        type: 1,
        components: [
          ...(room.d.allowGuests ? [] : [{ type: 2, style: 1, label: '参加する', emoji: { name: '🎭' }, custom_id: `nz:join:${room.d.code}`, disabled: ended }]),
          { type: 2, style: 2, label: '観戦する', emoji: { name: '👀' }, custom_id: `nz:watch:${room.d.code}`, disabled: ended },
          { type: 2, style: 5, label: 'ブラウザで開く', url: roomLink(origin, room) },
        ],
      },
    ],
    allowed_mentions: { parse: [] },
  };
}

export async function postMessage(env: Env, channelId: string, payload: object): Promise<{ id: string }> {
  return dapi(env, 'POST', `/channels/${channelId}/messages`, { allowed_mentions: { parse: [] }, ...payload });
}

export async function updatePanel(env: Env, room: Room, origin: string) {
  const dl = room.d.discord;
  if (!dl?.panelMessageId) return;
  await dapi(env, 'PATCH', `/channels/${dl.channelId}/messages/${dl.panelMessageId}`, panelPayload(room, origin)).catch(() => {});
}

async function post(env: Env, room: Room, payload: string | object) {
  const dl = room.d.discord;
  if (!dl) return;
  const body = typeof payload === 'string' ? { content: payload } : payload;
  await postMessage(env, dl.textChannelId ?? dl.channelId, body).catch((e) => console.warn('[discord] 投稿に失敗', String(e)));
}

// ---------------------------------------------------------------- チャンネル
export async function setupChannels(env: Env, room: Room) {
  const dl = room.d.discord;
  if (!dl) throw new GameError('この部屋はDiscordから作られていません（Discordで /game new を使ってください）');
  const sc = room.sc;
  const botId = env.DISCORD_CLIENT_ID!;
  const reason = APP_NAME + 'のセッション';
  if (!dl.categoryId) {
    const category = await dapi<{ id: string }>(env, 'POST', `/guilds/${dl.guildId}/channels`, { name: `🔎 ${sc.meta.title}`.slice(0, 100), type: 4 }, reason);
    dl.categoryId = category.id;
    dl.created.push(category.id);
    const text = await dapi<{ id: string }>(
      env,
      'POST',
      `/guilds/${dl.guildId}/channels`,
      { name: '進行', type: 0, parent_id: category.id, topic: `${APP_NAME}「${sc.meta.title}」の進行チャンネル（部屋コード ${room.d.code}）`.slice(0, 1000) },
      reason,
    );
    dl.textChannelId = text.id;
    dl.created.push(text.id);
  }
  // 通話がこのサイトの時は、ボイスチャンネルは要らない（Discordに切り替えたら、あとから足せる）
  if (room.d.call || dl.mainVoiceId) return;
  const category = { id: dl.categoryId };
  const main = await dapi<{ id: string }>(env, 'POST', `/guilds/${dl.guildId}/channels`, { name: '🔊 全体', type: 2, parent_id: category.id }, reason);
  dl.mainVoiceId = main.id;
  dl.created.push(main.id);
  for (const ch of sc.characters.filter((c) => c.playable)) {
    const vc = await dapi<{ id: string }>(
      env,
      'POST',
      `/guilds/${dl.guildId}/channels`,
      {
        name: `🔒 ${ch.name}`.slice(0, 100),
        type: 2,
        parent_id: category.id,
        permission_overwrites: [
          { id: dl.guildId, type: 0, deny: bits(P.VIEW) },
          { id: botId, type: 1, allow: bits(P.VIEW, P.CONNECT, P.SPEAK, P.MOVE, P.MANAGE_CHANNELS, P.SEND, P.EMBED, P.HISTORY) },
        ],
      },
      reason,
    );
    dl.charVoice[ch.id] = vc.id;
    dl.created.push(vc.id);
  }
  // 場所ごとのボイス（画面で場所を移動すると、ここへ自動で移動する）。
  // 「通話をまとめる」が同じ場所は1つのチャンネルを使い、その中の移動では入退室の音を鳴らさない。
  dl.locVoice ??= {};
  const gms = room.d.members.filter((m) => m.role === 'gm' && m.discordId && !m.virtual);
  for (const group of locationVoiceGroups(sc.locations ?? [])) {
    const vc = await dapi<{ id: string }>(
      env,
      'POST',
      `/guilds/${dl.guildId}/channels`,
      {
        name: `📍 ${group.name}`.slice(0, 100),
        type: 2,
        parent_id: category.id,
        permission_overwrites: [
          { id: dl.guildId, type: 0, deny: bits(P.VIEW) },
          { id: botId, type: 1, allow: bits(P.VIEW, P.CONNECT, P.SPEAK, P.MOVE, P.MANAGE_CHANNELS) },
          ...gms.map((g) => ({ id: g.discordId!, type: 1, allow: bits(P.VIEW, P.CONNECT, P.SPEAK) })),
        ],
      },
      reason,
    );
    for (const id of group.locationIds) dl.locVoice[id] = vc.id;
    dl.created.push(vc.id);
  }
}

// ---------------------------------------------------------------- サーバーとの連携（ブラウザから）
const ADMINISTRATOR = 1n << 3n;

/** そのサーバーでの、その人の権限（オーナーなら全部） */
export async function memberPermissions(env: Env, guildId: string, userId: string): Promise<bigint> {
  const [guild, member, roles] = await Promise.all([
    dapi<{ owner_id: string }>(env, 'GET', `/guilds/${guildId}`),
    dapi<{ roles: string[] }>(env, 'GET', `/guilds/${guildId}/members/${userId}`),
    dapi<{ id: string; permissions: string }[]>(env, 'GET', `/guilds/${guildId}/roles`),
  ]);
  if (guild.owner_id === userId) return ~0n;
  let p = 0n;
  for (const r of roles) if (r.id === guildId || member.roles.includes(r.id)) p |= BigInt(r.permissions);
  return p;
}

export function canManageChannels(perms: bigint) {
  return (perms & ADMINISTRATOR) !== 0n || (perms & P.MANAGE_CHANNELS) !== 0n;
}

/** Botが入っていて、その人がチャンネルを管理できるサーバー */
export async function manageableGuilds(env: Env, userId: string): Promise<{ id: string; name: string }[]> {
  const guilds = await dapi<{ id: string; name: string }[]>(env, 'GET', '/users/@me/guilds');
  const out: { id: string; name: string }[] = [];
  for (const g of guilds.slice(0, 10)) {
    try {
      if (canManageChannels(await memberPermissions(env, g.id, userId))) out.push({ id: g.id, name: g.name });
    } catch {
      /* メンバーでない */
    }
  }
  return out;
}

export async function textChannels(env: Env, guildId: string): Promise<{ id: string; name: string }[]> {
  const chs = await dapi<{ id: string; name: string; type: number; position: number }[]>(env, 'GET', `/guilds/${guildId}/channels`);
  return chs
    .filter((c) => c.type === 0)
    .sort((a, b) => a.position - b.position)
    .map((c) => ({ id: c.id, name: c.name }));
}

/** キャラ別ボイス：担当プレイヤーとGMだけが見られるようにする */
export async function syncPermissions(env: Env, room: Room) {
  const dl = room.d.discord;
  if (!dl?.categoryId) return;
  const botId = env.DISCORD_CLIENT_ID!;
  const gmIds = room.d.members.filter((m) => m.role === 'gm' && m.discordId).map((m) => m.discordId!);
  const reveal = room.d.status === 'ended' && room.d.revealAll;
  for (const [charId, chId] of Object.entries(dl.charVoice)) {
    const ch = await dapi<{ permission_overwrites?: { id: string; type: number; allow: string }[] }>(env, 'GET', `/channels/${chId}`).catch(() => null);
    if (!ch) continue;
    const player = room.memberOfChar(charId);
    const want = new Set([...gmIds, ...(player?.discordId ? [player.discordId] : [])]);
    if (reveal) for (const m of room.d.members) if (m.discordId) want.add(m.discordId);
    for (const ow of ch.permission_overwrites ?? []) {
      if (ow.type !== 1 || ow.id === botId) continue;
      if (!want.has(ow.id)) await dapi(env, 'DELETE', `/channels/${chId}/permissions/${ow.id}`).catch(() => {});
    }
    for (const id of want) {
      const cur = (ch.permission_overwrites ?? []).find((o) => o.id === id);
      if (cur && (BigInt(cur.allow) & P.VIEW) !== 0n) continue;
      await dapi(env, 'PUT', `/channels/${chId}/permissions/${id}`, { type: 1, allow: bits(P.VIEW, P.CONNECT, P.SPEAK), deny: '0' }).catch((e) =>
        console.warn('[discord] 権限の設定に失敗', String(e)),
      );
    }
  }
}

export async function cleanupChannels(env: Env, room: Room): Promise<string> {
  const dl = room.d.discord;
  if (!dl) throw new GameError('Discordと連携していない部屋です');
  await setMute(env, room, false).catch(() => {});
  for (const id of [...dl.created].reverse()) await dapi(env, 'DELETE', `/channels/${id}`, undefined, APP_NAME + 'のセッション終了').catch(() => {});
  dl.created = [];
  dl.categoryId = undefined;
  dl.textChannelId = undefined;
  dl.mainVoiceId = undefined;
  dl.charVoice = {};
  dl.locVoice = {};
  return '作成したカテゴリーとチャンネルを削除しました';
}

// ---------------------------------------------------------------- ボイス
async function voiceChannelOf(env: Env, guildId: string, userId: string): Promise<string | null> {
  try {
    const vs = await dapi<{ channel_id?: string | null }>(env, 'GET', `/guilds/${guildId}/voice-states/${userId}`);
    return vs?.channel_id ?? null;
  } catch {
    return null;
  }
}

async function mainVoiceOf(env: Env, room: Room): Promise<string | undefined> {
  const dl = room.d.discord!;
  if (dl.mainVoiceId) return dl.mainVoiceId;
  for (const m of room.d.members.filter((x) => room.canControl(x) && x.discordId)) {
    const ch = await voiceChannelOf(env, dl.guildId, m.discordId!);
    if (ch) return ch;
  }
  return undefined;
}

export async function voiceMove(env: Env, room: Room, mode: 'main' | 'private', source: 'manual' | 'event' = 'manual'): Promise<string> {
  const dl = room.d.discord;
  if (!dl) throw new GameError('Discordと連携していない部屋です');
  const main = mode === 'main' ? await mainVoiceOf(env, room) : undefined;
  if (mode === 'main' && !main) throw new GameError('全体ボイスが見つかりません（進行役がボイスチャンネルに入ってください）');
  if (mode === 'private' && !Object.keys(dl.charVoice).length) throw new GameError('キャラ別の個室がありません（GMパネルの「チャンネルを作成」から作れます）');
  let moved = 0;
  let skipped = 0;
  for (const m of room.d.members.filter((x) => x.discordId && !x.virtual)) {
    const target = mode === 'main' ? main : m.role === 'player' && m.charId ? dl.charVoice[m.charId] : undefined;
    if (!target) continue;
    if (source === 'manual') cancelLocationMove(room, m);
    try {
      await dapi(env, 'PATCH', `/guilds/${dl.guildId}/members/${m.discordId}`, { channel_id: target }, APP_NAME + '：フェーズの移動');
      moved++;
    } catch {
      skipped++;
    }
    const locCh = m.location ? dl.locVoice?.[m.location] : undefined;
    if (locCh && m.role !== 'gm') await dapi(env, 'DELETE', `/channels/${locCh}/permissions/${m.discordId}`, undefined, APP_NAME + '：フェーズの移動').catch(() => {});
  }
  return `${moved}人を移動しました${skipped ? `（${skipped}人はボイス未接続か、移動できませんでした）` : ''}`;
}

export async function setMute(env: Env, room: Room, on: boolean): Promise<string> {
  const dl = room.d.discord;
  if (!dl) throw new GameError('Discordと連携していない部屋です');
  const ids = new Set(room.d.members.filter((m) => m.role === 'player' && m.discordId && !m.virtual).map((m) => m.discordId!));
  if (!on) for (const id of dl.muted) ids.add(id);
  let n = 0;
  for (const id of ids) {
    try {
      await dapi(env, 'PATCH', `/guilds/${dl.guildId}/members/${id}`, { mute: on }, on ? APP_NAME + '：ミュート' : APP_NAME + '：ミュート解除');
      n++;
      dl.muted = on ? [...new Set([...dl.muted, id])] : dl.muted.filter((x) => x !== id);
    } catch {
      /* ボイス未接続など */
    }
  }
  return on ? `${n}人をミュートしました` : `${n}人のミュートを解除しました`;
}

export async function moveSelf(env: Env, room: Room, m: Member, target: 'main' | 'private'): Promise<string> {
  const dl = room.d.discord;
  if (!dl || !m.discordId) throw new GameError('Discordと連携していません');
  const dest = target === 'main' ? await mainVoiceOf(env, room) : m.charId ? dl.charVoice[m.charId] : undefined;
  if (!dest) throw new GameError('移動先のボイスチャンネルがありません');
  try {
    await dapi(env, 'PATCH', `/guilds/${dl.guildId}/members/${m.discordId}`, { channel_id: dest }, APP_NAME + '：本人の操作');
    cancelLocationMove(room, m);
  } catch {
    throw new GameError('移動できませんでした（先にDiscordでボイスチャンネルに入ってください）');
  }
  return '移動しました';
}

// 卓を止めたあとに移動する。ほかの卓のVCには触れず、この卓内で実際に移動できた人だけ戻す。
async function emergencyVoice(env: Env, room: Room, event: Extract<DiscordEvent, { type: 'emergency' }>) {
  const dl = room.d.discord;
  if (!dl?.mainVoiceId) return;
  const main = dl.mainVoiceId;
  const voices = new Set([...Object.values(dl.charVoice), ...Object.values(dl.locVoice ?? {})]);
  const move = (id: string, channel: string) =>
    dapi(env, 'PATCH', `/guilds/${dl.guildId}/members/${id}`, { channel_id: channel }, '卓の緊急停止・再開').then(() => true, () => false);
  const restore = async (saved: Record<string, string>) => {
    for (const [id, channel] of Object.entries(saved))
      if (voices.has(channel) && await voiceChannelOf(env, dl.guildId, id) === main) await move(id, channel);
  };
  if (event.restore) return restore(event.restore);
  const saved: Record<string, string> = {};
  for (const m of room.d.members) {
    if (!m.discordId || m.virtual) continue;
    const from = await voiceChannelOf(env, dl.guildId, m.discordId);
    if (from && voices.has(from) && await move(m.discordId, main)) saved[m.discordId] = from;
  }
  if (!Object.keys(saved).length) return;
  // 音声操作より先に再開された場合はここで戻す。並行更新には通常の版番号で対応する。
  const written = await env.DB.prepare(
    "UPDATE rooms SET data = json_set(data, '$.pause.channels', json(?)), version = version + 1 WHERE code = ? AND json_extract(data,'$.pause.at') = ?",
  ).bind(JSON.stringify(saved), room.d.code, event.at).run().catch(() => null);
  if (!written?.meta.changes) await restore(saved);
}

/**
 * 場所を移動してから、ボイスを移すまで待つ時間。
 * この間にまた移動した部屋には移さないので、素早く通り抜けた時の入退室の音が減る（画面はすぐ切り替わる）。
 */
export const voiceTiming = { settleMs: 2000 };

// 同じ人が A → B → A → B と動いても、最初の B と最後の B を区別する。
// 版は部屋の保存と同時に記録し、別の人が動いてもこの人の移動は取り消さない。
type VoiceMember = Member & { voiceRevision?: number };
type Move = Extract<DiscordEvent, { type: 'moved' }>['moves'][number];

function cancelLocationMove(room: Room, m: VoiceMember) {
  if (m.voiceRevision === undefined) return;
  delete m.voiceRevision;
  room.changed();
}

export function isCurrentLocationMove(member: VoiceMember, revision: number) {
  return member.voiceRevision === revision;
}

export function recordLocationMoves(room: Room, events: DiscordEvent[], version: number) {
  if (!room.d.discord?.locVoice) return;
  for (const ev of events) {
    // 場所移動の直後に全員の移動や停止が指示されたら、同じ操作内でも後の指示を優先する。
    if (ev.type === 'voice' || ev.type === 'phase' || ev.type === 'emergency' || ev.type === 'ended') {
      for (const m of room.d.members as VoiceMember[]) delete m.voiceRevision;
    }
    if (ev.type !== 'moved') continue;
    for (const move of ev.moves) {
      const m: VoiceMember | undefined = room.member(move.memberId);
      if (m) m.voiceRevision = version;
    }
  }
}

async function syncLocationVoice(env: Env, room: Room, move: Move, notInVoice: string[]) {
  const dl = room.d.discord!;
  const m: VoiceMember | undefined = room.member(move.memberId);
  const dest = dl.locVoice?.[move.location];
  const prev = move.from && dl.locVoice?.[move.from];
  if (!m?.discordId || m.virtual || (!dest && !prev)) return;
  const user = m.discordId;
  const reason = APP_NAME + '：場所の移動';
  // Workerをまたぐので、メモリ上の最後のイベントではなく保存済みの状態を確認する。
  const read = () => env.DB.prepare(`
    SELECT r.status, json_extract(r.data,'$.pause.kind') AS paused,
           json_extract(r.data,'$.enteredAt') AS entered, json_extract(r.data,'$.discord.locVoice') AS channels,
           json_extract(m.value,'$.role') AS role, json_extract(m.value,'$.location') AS location,
           json_extract(m.value,'$.voiceRevision') AS revision
    FROM rooms r LEFT JOIN json_each(r.data,'$.members') m
      ON json_extract(m.value,'$.id') = ? AND json_extract(m.value,'$.discordId') = ?
    WHERE r.code = ? AND r.guild_id = ? AND json_extract(r.data,'$.id') = ?
  `).bind(m.id, user, room.d.code, dl.guildId, room.d.id).first<{
    status: string; paused: string | null; entered: number | null; channels: string | null;
    role: string | null; location: string | null; revision: number | null;
  }>();
  const current = async () => {
    if (m.voiceRevision === undefined) return false;
    const live = await read();
    return live?.status === 'playing' && !live.paused && live.entered === (room.d.enteredAt ?? null)
      && live.role === m.role && live.location === move.location && live.revision === m.voiceRevision
      && !!live.channels && JSON.parse(live.channels)[move.location] === dest;
  };
  const cleanup = new Set<string>();
  if (prev) cleanup.add(prev);
  try {
    if (!dest || !(await current())) return;
    // すでに行き先のボイスにいれば動かさない（同じボイスにまとめた場所どうしの移動や、すぐ戻った時に音を鳴らさない）
    if ((await voiceChannelOf(env, dl.guildId, user)) === dest) return;
    if (m.role !== 'gm') {
      await dapi(env, 'PUT', `/channels/${dest}/permissions/${user}`, { type: 1, allow: bits(P.VIEW, P.CONNECT, P.SPEAK) }, reason, current);
      cleanup.add(dest);
      if (!(await current())) return;
    }
    await dapi(env, 'PATCH', `/guilds/${dl.guildId}/members/${user}`, { channel_id: dest }, reason, current);
  } catch (e) {
    if (e instanceof DiscordApiError && e.code === 40032) notInVoice.push(m.id);
    else if (await current()) console.warn('[discord] 場所のボイス移動に失敗', String(e));
  } finally {
    // 古い移動の取り消し時も移動元と、変更途中で開放したチャンネルを閉じる。
    // 別の操作で既にそこへ戻った場合は、新しい権限を消さない。
    if (m.role !== 'gm' && cleanup.size) {
      const mayRemove = (live: Awaited<ReturnType<typeof read>>, channel: string) => {
        if (!live?.channels || live.role === 'gm') return false;
        const channels = JSON.parse(live.channels) as Record<string, string>;
        return Object.values(channels).includes(channel) && (!live.location || channels[live.location] !== channel);
      };
      for (const channel of cleanup) {
        const stillUnused = async () => mayRemove(await read(), channel);
        if (await stillUnused()) await dapi(env, 'DELETE', `/channels/${channel}/permissions/${user}`, undefined, reason, stillUnused).catch(() => {});
      }
    }
  }
}

// ---------------------------------------------------------------- 部屋の出来事をDiscordへ
export async function processEvents(env: Env, origin: string, room: Room, events: DiscordEvent[]): Promise<{ notInVoice: string[] }> {
  const notInVoice: string[] = [];
  if (!room.d.discord || !env.DISCORD_TOKEN) return { notInVoice };
  let panel = false;
  let perms = false;
  // 通話がこのサイトの時は、Discordのボイスには触らない
  const voice = !room.d.call;
  const moves = new Map<string, Move>();
  for (const ev of events) {
    try {
      switch (ev.type) {
        case 'emergency':
          if (voice) await emergencyVoice(env, room, ev);
          break;
        case 'moved': {
          if (!voice) break;
          for (const mv of ev.moves) {
            const first = moves.get(mv.memberId);
            moves.set(mv.memberId, first ? { ...mv, from: first.from } : mv);
          }
          break;
        }
        case 'phase': {
          const ph = ev.phase;
          const timer = ph.timer ? `（${formatSeconds(ph.timer)}）` : '';
          await post(env, room, `▶ **${ph.name}**${timer}${ph.discord?.message ? `\n${ph.discord.message}` : ''}`);
          if (voice && ph.discord?.voice && ph.discord.voice !== 'keep') await voiceMove(env, room, ph.discord.voice, 'event').catch(() => {});
          if (voice && ph.discord?.mute && ph.discord.mute !== 'keep') await setMute(env, room, ph.discord.mute === 'all').catch(() => {});
          panel = true;
          break;
        }
        case 'ended':
          await post(env, room, '🏁 ゲーム終了！おつかれさまでした。');
          if (voice || room.d.discord.muted.length) await setMute(env, room, false).catch(() => {});
          panel = true;
          break;
        case 'message':
          await post(env, room, ev.text);
          break;
        case 'voice':
          if (voice) await voiceMove(env, room, ev.mode, 'event').catch(() => {});
          break;
        case 'mute':
          if (voice) await setMute(env, room, ev.on).catch(() => {});
          break;
        case 'members':
          panel = true;
          perms = true;
          break;
        case 'reveal': {
          const it = room.sc.items.find((x) => x.id === ev.itemId);
          if (!it) break;
          const img = room.mediaUrl(it.image);
          await post(env, room, {
            embeds: [
              {
                title: `📢 公開：${it.name}`.slice(0, 256),
                color: color(room.sc.look.accent),
                description: (it.text ? room.renderText(it.text) : '（本文なし）').slice(0, 4000),
                ...(img ? { image: { url: img.startsWith('http') ? img : `${origin}${img}` } } : {}),
              },
            ],
          });
          break;
        }
        case 'timer':
          await post(env, room, '⏰ 時間になりました');
          break;
      }
    } catch (e) {
      console.warn('[discord] イベント処理に失敗', ev.type, String(e));
    }
  }
  if (perms) await syncPermissions(env, room).catch((e) => console.warn('[discord] 権限同期に失敗', String(e)));
  if (panel) await updatePanel(env, room, origin);
  if (moves.size && room.d.discord.locVoice) {
    await new Promise(resolve => setTimeout(resolve, voiceTiming.settleMs));
    for (const mv of moves.values()) {
      await syncLocationVoice(env, room, mv, notInVoice).catch(e => console.warn('[discord] 移動先の確認に失敗', String(e)));
    }
  }
  return { notInVoice };
}

// ---------------------------------------------------------------- コマンド登録
export const COMMANDS = [
  {
    name: 'game',
    description: APP_NAME + '：マダミス・ADVの卓を管理します',
    type: 1,
    contexts: [0],
    options: [
      {
        type: 1,
        name: 'new',
        description: '新しい卓を作る（作った人が進行役になります）',
        options: [
          { type: 3, name: 'scenario', description: '遊ぶシナリオ', required: true, autocomplete: true },
          {
            type: 3,
            name: 'mode',
            description: 'GMあり / GMレス',
            choices: [
              { name: 'GMあり（あなたがGM）', value: 'gm' },
              { name: 'GMレス（あなたもプレイヤー）', value: 'gmless' },
            ],
          },
          { type: 5, name: 'channels', description: '専用カテゴリーとキャラ別ボイスチャンネルを作る（既定: はい）' },
        ],
      },
      { type: 1, name: 'link', description: 'この卓のURLを受け取る' },
      { type: 1, name: 'status', description: 'このチャンネルの卓の状況を見る' },
      {
        type: 1,
        name: 'voice',
        description: '全員のボイスチャンネルを移動する（進行役）',
        options: [
          {
            type: 3,
            name: 'to',
            description: '移動先',
            required: true,
            choices: [
              { name: '全員を全体ボイスへ', value: 'main' },
              { name: '全員をキャラ別の個室へ', value: 'private' },
            ],
          },
        ],
      },
      {
        type: 1,
        name: 'mute',
        description: 'プレイヤー全員をミュート／解除する（進行役）',
        options: [{ type: 5, name: 'on', description: 'true = ミュート / false = 解除', required: true }],
      },
      {
        type: 1,
        name: 'end',
        description: '卓を終了する（進行役）',
        options: [{ type: 5, name: 'cleanup', description: '作ったカテゴリー・チャンネルも削除する' }],
      },
    ],
  },
];

export async function registerCommands(env: Env) {
  if (!env.DISCORD_CLIENT_ID) throw new GameError('DISCORD_CLIENT_ID が設定されていません');
  await dapi(env, 'PUT', `/applications/${env.DISCORD_CLIENT_ID}/commands`, COMMANDS);
}

// ---------------------------------------------------------------- Discordのユーザーを探す（ログインなしで入る人・GMが登録する人）
interface DUserLite {
  id: string;
  username: string;
  global_name?: string | null;
  avatar?: string | null;
  bot?: boolean;
}
interface DMemberLite {
  user: DUserLite;
  nick?: string | null;
  avatar?: string | null;
}
export interface FoundUser {
  id: string;
  name: string; // 表示名（サーバーのニックネーム → 表示名 → ユーザー名）
  username: string;
  avatar: string;
}

function found(u: DUserLite, nick?: string | null): FoundUser {
  return { id: u.id, name: nick || u.global_name || u.username, username: u.username, avatar: avatarUrl(u.id, u.avatar) };
}

/** サーバーのメンバーを名前の先頭で探す（特権インテントは不要） */
export async function searchMembers(env: Env, guildIds: string[], q: string, limit = 10): Promise<FoundUser[]> {
  const query = q.trim().replace(/^@/, '');
  if (!query) return [];
  const out: FoundUser[] = [];
  for (const g of guildIds.slice(0, 5)) {
    const list = await dapi<DMemberLite[]>(env, 'GET', `/guilds/${g}/members/search?query=${encodeURIComponent(query)}&limit=${limit}`).catch(() => [] as DMemberLite[]);
    for (const m of list) if (!m.user.bot && !out.some((x) => x.id === m.user.id)) out.push(found(m.user, m.nick));
    if (out.length >= limit) break;
  }
  return out.slice(0, limit);
}

/** 入力された「ユーザー名」か「ユーザーID（数字）」から、Discordのユーザーを1人に決める */
export async function findDiscordUser(env: Env, input: string, guildIds: string[]): Promise<FoundUser | null> {
  const q = input.trim().replace(/^@/, '');
  if (!q || q.length > 64) return null;
  if (/^\d{17,20}$/.test(q)) {
    for (const g of guildIds.slice(0, 5)) {
      const m = await dapi<DMemberLite>(env, 'GET', `/guilds/${g}/members/${q}`).catch(() => null);
      if (m) return found(m.user, m.nick);
    }
    const u = await dapi<DUserLite>(env, 'GET', `/users/${q}`).catch(() => null);
    return u && !u.bot ? found(u) : null;
  }
  const lower = q.toLowerCase();
  for (const g of guildIds.slice(0, 5)) {
    const list = await dapi<DMemberLite[]>(env, 'GET', `/guilds/${g}/members/search?query=${encodeURIComponent(q)}&limit=25`).catch(() => [] as DMemberLite[]);
    const people = list.filter((m) => !m.user.bot);
    const hit =
      people.find((m) => m.user.username.toLowerCase() === lower) ??
      people.find((m) => (m.nick ?? '').toLowerCase() === lower) ??
      people.find((m) => (m.user.global_name ?? '').toLowerCase() === lower);
    if (hit) return found(hit.user, hit.nick);
  }
  return null;
}
