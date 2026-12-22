// Discordのスラッシュコマンド・ボタン（Interactions Endpoint で受け取る）
import { gmCall } from '../engine/call';
import { GameError } from '../engine/room';
import { avatarUrl, discordBotReady, isAdmin, type User } from './auth';
import * as bot from './discord';
import { apiBase, withDiscordConfig } from './config';
import type { Ctx, Env } from './env';
import { createRoom, discordJoin, findRoomByChannel, originOf, withRoom } from './rooms';
import { canEdit, canPlay, ensureSamples, getRow, parseScenario } from './scenarios';
import { enc, HttpError, json } from './util';

interface DUser {
  id: string;
  username: string;
  global_name?: string | null;
  avatar?: string | null;
}
interface Opt {
  name: string;
  type: number;
  value?: string | number | boolean;
  options?: Opt[];
  focused?: boolean;
}
interface Interaction {
  type: number;
  token: string;
  application_id: string;
  guild_id?: string;
  channel_id?: string;
  member?: { user: DUser; nick?: string | null; permissions?: string };
  user?: DUser;
  data?: { name?: string; custom_id?: string; options?: Opt[] };
}

const EPHEMERAL = 64;

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function verify(env: Env, req: Request, body: string): Promise<boolean> {
  const sig = req.headers.get('x-signature-ed25519');
  const ts = req.headers.get('x-signature-timestamp');
  if (!sig || !ts || !env.DISCORD_PUBLIC_KEY) return false;
  try {
    const key = await crypto.subtle.importKey('raw', hexToBytes(env.DISCORD_PUBLIC_KEY), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify('Ed25519', key, hexToBytes(sig), enc.encode(ts + body));
  } catch {
    return false;
  }
}

function userOf(i: Interaction): User {
  const u = i.member?.user ?? i.user!;
  return { id: u.id, name: i.member?.nick || u.global_name || u.username, avatar: avatarUrl(u.id, u.avatar) };
}

function linkRow(url: string) {
  return [{ type: 1, components: [{ type: 2, style: 5, label: 'ブラウザで開く', url }] }];
}

function reply(content: string, components?: unknown[]) {
  return json({ type: 4, data: { content, flags: EPHEMERAL, components, allowed_mentions: { parse: [] } } });
}

async function editOriginal(env: Env, i: Interaction, content: string, components?: unknown[]) {
  await fetch(`${apiBase(env)}/webhooks/${i.application_id}/${i.token}/messages/@original`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content, components, allowed_mentions: { parse: [] } }),
  }).catch(() => {});
}

function errMessage(e: unknown) {
  if (e instanceof GameError || e instanceof HttpError) return e.message;
  console.error('[discord] エラー', e);
  return 'エラーが発生しました';
}

export async function handleInteraction(ctx: Ctx): Promise<Response> {
  let env = ctx.env;
  const body = await ctx.request.text();
  // 設定した直後は、別の場所で動くサーバーがまだ古い設定を覚えていることがあるので、合わなければ読み直す
  if (!discordBotReady(env) || !(await verify(env, ctx.request, body))) {
    env = await withDiscordConfig(ctx.env, true);
    ctx = { ...ctx, env };
    if (!discordBotReady(env)) return new Response('bot not configured', { status: 503 });
    if (!(await verify(env, ctx.request, body))) return new Response('invalid request signature', { status: 401 });
  }
  const i = JSON.parse(body) as Interaction;
  if (i.type === 1) return json({ type: 1 });
  const user = userOf(i);
  const origin = originOf(ctx);

  // シナリオ名の候補
  if (i.type === 4) {
    await ensureSamples(env);
    const focused = String(i.data?.options?.[0]?.options?.find((o) => o.focused)?.value ?? '').toLowerCase();
    const { results } = await env.DB.prepare("SELECT id, summary FROM scenarios WHERE visibility = 'public' OR owner_id = ? ORDER BY updated_at DESC LIMIT 100")
      .bind(user.id)
      .all<{ id: string; summary: string }>();
    const choices = results
      .map((r) => ({ id: r.id, s: JSON.parse(r.summary) as { title: string; playersMin: number; playersMax: number } }))
      .filter((x) => !focused || x.s.title.toLowerCase().includes(focused))
      .slice(0, 25)
      .map((x) => ({ name: `${x.s.title}（${x.s.playersMin}〜${x.s.playersMax}人）`.slice(0, 100), value: x.id }));
    return json({ type: 8, data: { choices } });
  }

  // ボタン（参加する・観戦する）
  if (i.type === 3) {
    const [ns, action, code] = (i.data?.custom_id ?? '').split(':');
    if (ns !== 'nz' || !code) return reply('この操作には対応していません');
    try {
      const role = await discordJoin(ctx, code, user, action === 'watch');
      const label = role === 'spectator' ? '観戦者' : role === 'gm' ? 'GM' : 'プレイヤー';
      return reply(`**${label}として参加しました。**\n下のボタンでブラウザを開き、Discordでログインしてください。`, linkRow(`${origin}/r/${code}`));
    } catch (e) {
      return reply(`⚠ ${errMessage(e)}`);
    }
  }

  if (i.type !== 2 || i.data?.name !== 'game') return reply('この操作には対応していません');
  if (!i.guild_id || !i.channel_id) return reply('サーバーのチャンネルで使ってください');
  const sub = i.data.options?.[0];
  const opt = (name: string) => sub?.options?.find((o) => o.name === name)?.value;

  if (sub?.name === 'new') {
    ctx.waitUntil(
      (async () => {
        try {
          await ensureSamples(env);
          const row = await getRow(env, String(opt('scenario') ?? ''), user.id);
          if (!canPlay(user, row)) throw new GameError('このシナリオは非公開のため遊べません');
          const sc = parseScenario(row);
          const admin = await isAdmin(env, user);
          if (row.access_nonce && !canEdit(user,row,admin))
            throw new GameError('部屋作成キーのある作品です。ブラウザからキーを入力して部屋を作ってください。');
          const mode = (String(opt('mode') ?? '') || (sc.meta.gmMode === 'gmless' ? 'gmless' : 'gm')) as 'gm' | 'gmless';
          if (mode === 'gmless' && sc.meta.gmMode === 'gm') throw new GameError('このシナリオはGMが必要です。mode を「GMあり」にしてください');
          if (mode === 'gm' && sc.meta.gmMode === 'gmless') throw new GameError('このシナリオはGMレス専用です');
          if (mode === 'gm' && !canEdit(user, row, admin))
            throw new GameError('GMありの卓を作れるのは、このシナリオの作者だけです（GMはすべての秘密を見られるため）。GMレスで作るか、シナリオを複製してください');
          const notes: string[] = [];
          const { code, room } = await createRoom(ctx, {
            sc,
            scenarioId: row.id,
            mode,
            host: user,
            allowGuests: false,
            discord: { guildId: i.guild_id!, channelId: i.channel_id!, charVoice: {}, created: [], muted: [], locVoice: {} },
          });
          if (opt('channels') !== false) {
            if (!bot.canManageChannels(BigInt(i.member?.permissions ?? '0'))) notes.push('⚠ チャンネルを作るには「チャンネルの管理」権限が必要なため、作りませんでした');
            else {
              try {
                await bot.setupChannels(env, room);
                notes.push(`専用カテゴリー「🔎 ${sc.meta.title}」と、ボイスチャンネル（全体・キャラ別・場所別）を作りました。`);
              } catch (e) {
                notes.push(`⚠ チャンネルを作れませんでした（Botの権限を確認してください）：${errMessage(e)}`);
              }
            }
          }
          const guild = await bot.dapi<{ name: string }>(env, 'GET', `/guilds/${i.guild_id}`).catch(() => null);
          if (guild) room.d.discord!.guildName = guild.name;
          const panel = await bot.postMessage(env, i.channel_id!, bot.panelPayload(room, origin)).catch(() => null);
          if (panel) room.d.discord!.panelMessageId = panel.id;
          const link = room.d.discord!;
          await withRoom(
            ctx,
            code,
            (r) => {
              r.d.discord = link;
              r.changed();
              r.notifyMembers();
            },
            { awaitDiscord: true },
          );
          await editOriginal(
            env,
            i,
            [`卓を作りました！（部屋コード **${code}**）`, 'このリンクを開いてDiscordでログインすると、進行役として入れます。', ...notes].join('\n'),
            linkRow(`${origin}/r/${code}`),
          );
        } catch (e) {
          await editOriginal(env, i, `⚠ ${errMessage(e)}`);
        }
      })(),
    );
    return json({ type: 5, data: { flags: EPHEMERAL } });
  }

  const code = await findRoomByChannel(env, i.guild_id, i.channel_id);
  if (!code) return reply('このチャンネルには進行中の卓がありません。`/game new` で作れます。');

  if (sub?.name === 'link') return reply(`この卓のURLです。開いてDiscordでログインしてください。\n${origin}/r/${code}`, linkRow(`${origin}/r/${code}`));

  if (sub?.name === 'status') {
    try {
      const r = await withRoom(ctx, code, (room) => room);
      const room = r.result;
      const ph = room.phase();
      const players = room.d.members.filter((m) => m.role === 'player' && !m.virtual);
      return reply(
        [
          `**${room.sc.meta.title}**（部屋コード ${code}）`,
          `状態：${room.d.status === 'lobby' ? '募集中' : room.d.status === 'playing' ? `プレイ中 ― ${ph?.name ?? ''}` : '終了'}`,
          `プレイヤー：${players.map((m) => `${m.name}${m.charId ? `（${room.charName(m.charId)}）` : ''}`).join('、') || 'なし'}`,
        ].join('\n'),
      );
    } catch (e) {
      return reply(`⚠ ${errMessage(e)}`);
    }
  }

  // 進行役の操作（時間がかかるので後で返事を書き換える）
  ctx.waitUntil(
    (async () => {
      try {
        const r = await withRoom(
          ctx,
          code,
          async (room, rc) => {
            const me = room.memberByDiscord(user.id);
            if (!me || !room.canControl(me)) throw new GameError('この操作は進行役（GM・ホスト）だけができます');
            const to = String(opt('to')) === 'private' ? 'private' : 'main';
            if (sub?.name === 'voice') return room.d.call ? gmCall(room, me, to) : bot.voiceMove(env, room, to);
            if (sub?.name === 'mute' && room.d.call) return gmCall(room, me, opt('on') === true ? 'mute' : 'unmute');
            if (sub?.name === 'mute') {
              rc.changed = true;
              return bot.setMute(env, room, opt('on') === true);
            }
            if (sub?.name === 'end') {
              if (room.d.status !== 'ended') room.forceEnd(me);
              let msg = '卓を終了しました。';
              if (opt('cleanup') === true) {
                msg += `\n${await bot.cleanupChannels(env, room)}`;
                rc.changed = true;
              }
              return msg;
            }
            return '未対応のコマンドです';
          },
          { awaitDiscord: true },
        );
        await editOriginal(env, i, String(r.result ?? 'OK'));
      } catch (e) {
        await editOriginal(env, i, `⚠ ${errMessage(e)}`);
      }
    })(),
  );
  return json({ type: 5, data: { flags: EPHEMERAL } });
}
