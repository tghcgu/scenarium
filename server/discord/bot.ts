// =====================================================================
// Discord Bot：卓の作成・GMと参加者の管理・チャンネル/ボイスの自動操作
// =====================================================================
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  type Guild,
  type GuildMember,
  type Interaction,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
  type PermissionResolvable,
  SlashCommandBuilder,
} from 'discord.js';
import { formatSeconds } from '../../shared/scenario';
import { config } from '../config';
import type { DiscordEvent, Member, Room } from '../engine/room';
import { GameError } from '../engine/room';
import type { DiscordBridge, RoomManager } from '../rooms';
import type { ScenarioStore } from '../store';

const P = PermissionFlagsBits;
const BOT_PERMISSIONS =
  P.ViewChannel |
  P.ManageChannels |
  P.ManageRoles |
  P.SendMessages |
  P.EmbedLinks |
  P.AttachFiles |
  P.ReadMessageHistory |
  P.Connect |
  P.Speak |
  P.MuteMembers |
  P.MoveMembers;

const commands = [
  new SlashCommandBuilder()
    .setName('game')
    .setDescription('謎卓：マダミス・ADVの卓を管理します')
    .addSubcommand((s) =>
      s
        .setName('new')
        .setDescription('新しい卓を作る（作った人が進行役になります）')
        .addStringOption((o) => o.setName('scenario').setDescription('遊ぶシナリオ').setRequired(true).setAutocomplete(true))
        .addStringOption((o) =>
          o
            .setName('mode')
            .setDescription('GMあり / GMレス')
            .addChoices({ name: 'GMあり（あなたがGM）', value: 'gm' }, { name: 'GMレス（あなたもプレイヤー）', value: 'gmless' }),
        )
        .addBooleanOption((o) => o.setName('channels').setDescription('専用カテゴリーとキャラ別ボイスチャンネルを作る（既定: はい）')),
    )
    .addSubcommand((s) => s.setName('link').setDescription('自分専用の参加リンクをもう一度受け取る'))
    .addSubcommand((s) => s.setName('status').setDescription('このチャンネルの卓の状況を見る'))
    .addSubcommand((s) =>
      s
        .setName('voice')
        .setDescription('全員のボイスチャンネルを移動する（進行役）')
        .addStringOption((o) =>
          o
            .setName('to')
            .setDescription('移動先')
            .setRequired(true)
            .addChoices({ name: '全員を全体ボイスへ', value: 'main' }, { name: '全員をキャラ別の個室へ', value: 'private' }),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('mute')
        .setDescription('プレイヤー全員をミュート／解除する（進行役）')
        .addBooleanOption((o) => o.setName('on').setDescription('true = ミュート / false = 解除').setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('end')
        .setDescription('卓を終了する（進行役）')
        .addBooleanOption((o) => o.setName('cleanup').setDescription('作ったカテゴリー・チャンネルも削除する')),
    ),
].map((c) => c.toJSON());

function color(hex?: string) {
  const n = parseInt((hex ?? '').replace('#', ''), 16);
  return Number.isFinite(n) ? n : 0x7c5cff;
}

function linkFor(room: Room, m: Member) {
  return `${config.publicUrl}/r/${room.d.code}#t=${m.token}`;
}

function absoluteMedia(path?: string) {
  if (!path || !config.publicUrl.startsWith('https://')) return undefined;
  return path.startsWith('http') ? path : `${config.publicUrl}${path}`;
}

export async function startDiscordBot(opts: { token: string; rooms: RoomManager; scenarios: ScenarioStore }): Promise<DiscordBridge> {
  const { rooms, scenarios } = opts;
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
  const panelTimers = new Map<string, NodeJS.Timeout>();
  const syncTimers = new Map<string, NodeJS.Timeout>();

  // -------------------------------------------------------------------
  // 便利関数
  // -------------------------------------------------------------------
  const reportToControllers = (room: Room, text: string, level: 'info' | 'error' = 'error') => {
    const ids = room.d.members.filter((m) => room.canControl(m)).map((m) => m.id);
    if (ids.length) room.toast(ids, text, level);
  };

  const guildOf = async (room: Room): Promise<Guild> => {
    const dl = room.d.discord;
    if (!dl) throw new GameError('この部屋はDiscordから作られていません（Discordで /game new を使うと連携できます）');
    return client.guilds.fetch(dl.guildId);
  };

  const post = async (room: Room, payload: string | { embeds: EmbedBuilder[] }) => {
    const dl = room.d.discord;
    if (!dl) return;
    const ch = await client.channels.fetch(dl.textChannelId ?? dl.channelId).catch(() => null);
    if (!ch || !ch.isSendable()) return;
    const body = typeof payload === 'string' ? { content: payload } : payload;
    await ch.send({ ...body, allowedMentions: { parse: [] } }).catch((e) => console.warn('[discord] 投稿に失敗', e?.message ?? e));
  };

  const panelPayload = (room: Room) => {
    const sc = room.sc;
    const ended = room.d.status === 'ended';
    const fmt = (m: Member) => (m.discordId ? `<@${m.discordId}>` : m.name) + (m.charId ? `（${room.charName(m.charId)}）` : '');
    const gms = room.d.members.filter((m) => m.role === 'gm');
    const players = room.d.members.filter((m) => m.role === 'player' && !m.virtual);
    const specs = room.d.members.filter((m) => m.role === 'spectator');
    const status = room.d.status === 'lobby' ? '参加者を募集中' : room.d.status === 'playing' ? `プレイ中（${room.phase()?.name ?? ''}）` : '終了しました';
    const embed = new EmbedBuilder()
      .setColor(color(sc.look.accent))
      .setTitle(`🔎 ${sc.meta.title}`.slice(0, 256))
      .setDescription(
        [
          sc.meta.description ? sc.meta.description.slice(0, 300) : null,
          `**モード**：${room.d.mode === 'gm' ? 'GMあり' : 'GMレス'}　**人数**：${sc.meta.playersMin}〜${sc.meta.playersMax}人`,
          `**状態**：${status}`,
        ]
          .filter(Boolean)
          .join('\n'),
      )
      .addFields(
        { name: room.d.mode === 'gm' ? 'GM' : '進行役', value: (room.d.mode === 'gm' ? gms : room.d.members.filter((m) => m.host)).map(fmt).join('\n').slice(0, 1000) || '―', inline: true },
        { name: `プレイヤー（${players.length}/${sc.meta.playersMax}）`, value: players.map(fmt).join('\n').slice(0, 1000) || 'まだいません', inline: true },
      )
      .setFooter({ text: `部屋コード ${room.d.code}・「参加する」を押すと、あなた専用のリンクが届きます` });
    if (specs.length) embed.addFields({ name: '観戦', value: specs.map(fmt).join('\n').slice(0, 1000), inline: true });
    const thumb = absoluteMedia(rooms.resolveMedia(sc, sc.meta.cover ?? sc.look.titleBg));
    if (thumb) embed.setThumbnail(thumb);
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`nz:join:${room.id}`).setLabel('参加する').setEmoji('🎭').setStyle(ButtonStyle.Primary).setDisabled(ended),
      new ButtonBuilder().setCustomId(`nz:watch:${room.id}`).setLabel('観戦する').setEmoji('👀').setStyle(ButtonStyle.Secondary).setDisabled(ended),
      new ButtonBuilder().setCustomId(`nz:link:${room.id}`).setLabel('リンク再発行').setEmoji('🔗').setStyle(ButtonStyle.Secondary).setDisabled(ended),
    );
    return { embeds: [embed], components: [row] };
  };

  const schedulePanel = (room: Room) => {
    if (panelTimers.has(room.id)) return;
    panelTimers.set(
      room.id,
      setTimeout(async () => {
        panelTimers.delete(room.id);
        const dl = room.d.discord;
        if (!dl?.panelMessageId) return;
        const ch = await client.channels.fetch(dl.channelId).catch(() => null);
        if (!ch || !ch.isTextBased()) return;
        const msg = await ch.messages.fetch(dl.panelMessageId).catch(() => null);
        if (msg) await msg.edit(panelPayload(room)).catch(() => {});
      }, 1500),
    );
  };

  /** キャラ別ボイス：担当プレイヤーとGMだけが見られるようにする */
  const syncPermissions = async (room: Room) => {
    const dl = room.d.discord;
    if (!dl?.categoryId) return;
    const guild = await guildOf(room);
    const gmIds = room.d.members.filter((m) => m.role === 'gm' && m.discordId).map((m) => m.discordId!);
    const reveal = room.d.status === 'ended' && room.d.revealAll;
    for (const [charId, chId] of Object.entries(dl.charVoice)) {
      const ch = await guild.channels.fetch(chId).catch(() => null);
      if (!ch || ch.type !== ChannelType.GuildVoice) continue;
      const player = room.memberOfChar(charId);
      const want = new Set([...gmIds, ...(player?.discordId ? [player.discordId] : [])]);
      if (reveal) for (const m of room.d.members) if (m.discordId) want.add(m.discordId);
      for (const ow of ch.permissionOverwrites.cache.values()) {
        if (ow.type !== OverwriteType.Member || ow.id === client.user?.id) continue;
        if (!want.has(ow.id)) await ow.delete('謎卓：担当の変更').catch(() => {});
      }
      for (const id of want) {
        const cur = ch.permissionOverwrites.cache.get(id);
        if (cur?.allow.has(P.ViewChannel)) continue;
        await ch.permissionOverwrites
          .edit(id, { ViewChannel: true, Connect: true, Speak: true }, { type: OverwriteType.Member, reason: '謎卓：担当プレイヤー' })
          .catch((e) => console.warn('[discord] 権限の設定に失敗', e?.message ?? e));
      }
    }
  };

  const scheduleSync = (room: Room) => {
    if (syncTimers.has(room.id)) return;
    syncTimers.set(
      room.id,
      setTimeout(() => {
        syncTimers.delete(room.id);
        syncPermissions(room).catch((e) => reportToControllers(room, `Discordの権限設定に失敗しました：${e?.message ?? e}`));
      }, 1200),
    );
  };

  const setupChannels = async (room: Room, guild: Guild) => {
    const dl = room.d.discord!;
    const me = guild.members.me ?? (await guild.members.fetchMe());
    const sc = room.sc;
    const botAllow: PermissionResolvable[] = [P.ViewChannel, P.Connect, P.Speak, P.MoveMembers, P.ManageChannels, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory];
    const category = await guild.channels.create({ name: `🔎 ${sc.meta.title}`.slice(0, 100), type: ChannelType.GuildCategory, reason: '謎卓のセッション' });
    dl.categoryId = category.id;
    dl.created.push(category.id);
    const text = await guild.channels.create({
      name: '進行',
      type: ChannelType.GuildText,
      parent: category.id,
      topic: `謎卓「${sc.meta.title}」の進行チャンネル（部屋コード ${room.d.code}）`.slice(0, 1000),
    });
    dl.textChannelId = text.id;
    dl.created.push(text.id);
    const main = await guild.channels.create({ name: '🔊 全体', type: ChannelType.GuildVoice, parent: category.id });
    dl.mainVoiceId = main.id;
    dl.created.push(main.id);
    for (const ch of sc.characters.filter((c) => c.playable)) {
      const vc = await guild.channels.create({
        name: `🔒 ${ch.name}`.slice(0, 100),
        type: ChannelType.GuildVoice,
        parent: category.id,
        permissionOverwrites: [
          { id: guild.roles.everyone.id, type: OverwriteType.Role, deny: [P.ViewChannel] },
          { id: me.id, type: OverwriteType.Member, allow: botAllow },
        ],
      });
      dl.charVoice[ch.id] = vc.id;
      dl.created.push(vc.id);
    }
    room.changed();
    await syncPermissions(room);
  };

  const cleanupChannels = async (room: Room): Promise<string> => {
    const dl = room.d.discord;
    if (!dl) throw new GameError('Discordと連携していない部屋です');
    await setMute(room, false).catch(() => {});
    const guild = await guildOf(room);
    for (const id of [...dl.created].reverse()) {
      const ch = await guild.channels.fetch(id).catch(() => null);
      if (ch) await ch.delete('謎卓のセッション終了').catch(() => {});
    }
    dl.created = [];
    dl.categoryId = undefined;
    dl.textChannelId = undefined;
    dl.mainVoiceId = undefined;
    dl.charVoice = {};
    room.changed();
    return '作成したカテゴリーとチャンネルを削除しました';
  };

  const mainVoiceOf = async (room: Room, guild: Guild): Promise<string | undefined> => {
    const dl = room.d.discord!;
    if (dl.mainVoiceId) return dl.mainVoiceId;
    // 専用チャンネルが無ければ、進行役が今いるボイスチャンネルを全体ボイスとして使う
    for (const m of room.d.members.filter((x) => room.canControl(x) && x.discordId)) {
      const gm = await guild.members.fetch(m.discordId!).catch(() => null);
      if (gm?.voice.channelId) return gm.voice.channelId;
    }
    return undefined;
  };

  const voiceMove = async (room: Room, mode: 'main' | 'private'): Promise<string> => {
    const dl = room.d.discord;
    if (!dl) throw new GameError('Discordと連携していない部屋です');
    const guild = await guildOf(room);
    const main = mode === 'main' ? await mainVoiceOf(room, guild) : undefined;
    if (mode === 'main' && !main) throw new GameError('全体ボイスが見つかりません（進行役がボイスチャンネルに入ってください）');
    if (mode === 'private' && !Object.keys(dl.charVoice).length) throw new GameError('キャラ別の個室がありません（GMパネルの「チャンネルを作成」から作れます）');
    let moved = 0;
    let skipped = 0;
    for (const m of room.d.members.filter((x) => x.discordId && !x.virtual)) {
      const target = mode === 'main' ? main : m.role === 'player' && m.charId ? dl.charVoice[m.charId] : undefined;
      if (!target) continue;
      const gm = await guild.members.fetch(m.discordId!).catch(() => null);
      if (!gm?.voice.channelId) {
        skipped++;
        continue;
      }
      if (gm.voice.channelId === target) continue;
      try {
        await gm.voice.setChannel(target, '謎卓：フェーズの移動');
        moved++;
      } catch {
        skipped++;
      }
    }
    return `${moved}人を移動しました${skipped ? `（${skipped}人はボイス未接続か、移動できませんでした）` : ''}`;
  };

  const setMute = async (room: Room, on: boolean): Promise<string> => {
    const dl = room.d.discord;
    if (!dl) throw new GameError('Discordと連携していない部屋です');
    const guild = await guildOf(room);
    const ids = new Set(room.d.members.filter((m) => m.role === 'player' && m.discordId).map((m) => m.discordId!));
    if (!on) for (const id of dl.muted) ids.add(id);
    let n = 0;
    for (const id of ids) {
      const gm = await guild.members.fetch(id).catch(() => null);
      if (!gm?.voice.channelId) continue;
      try {
        await gm.voice.setMute(on, on ? '謎卓：ミュート' : '謎卓：ミュート解除');
        n++;
        dl.muted = on ? [...new Set([...dl.muted, id])] : dl.muted.filter((x) => x !== id);
      } catch {
        /* 権限なし */
      }
    }
    room.changed();
    return on ? `${n}人をミュートしました` : `${n}人のミュートを解除しました`;
  };

  const memberInfo = (i: Interaction) => {
    const u = i.user;
    const gm = i.inCachedGuild() ? (i.member as GuildMember) : null;
    return {
      id: u.id,
      name: gm?.displayName ?? u.globalName ?? u.username,
      avatar: gm ? gm.displayAvatarURL({ size: 128 }) : u.displayAvatarURL({ size: 128 }),
    };
  };

  const hasGmRole = (gm: GuildMember | null) => {
    if (!config.discordGmRole) return true;
    if (!gm) return false;
    if (gm.permissions.has(P.Administrator)) return true;
    return gm.roles.cache.some((r) => r.id === config.discordGmRole || r.name === config.discordGmRole);
  };

  // -------------------------------------------------------------------
  // コマンド・ボタン
  // -------------------------------------------------------------------
  const handleInteraction = async (i: Interaction) => {
    if (i.isAutocomplete()) {
      const q = String(i.options.getFocused() ?? '').toLowerCase();
      const list = scenarios
        .list()
        .filter((sc) => !q || sc.meta.title.toLowerCase().includes(q) || sc.id.includes(q))
        .slice(0, 25)
        .map((sc) => ({ name: `${sc.meta.title}（${sc.meta.playersMin}〜${sc.meta.playersMax}人）`.slice(0, 100), value: sc.id }));
      await i.respond(list).catch(() => {});
      return;
    }

    if (i.isButton()) {
      const [ns, action, roomId] = i.customId.split(':');
      if (ns !== 'nz') return;
      const room = rooms.get(roomId);
      if (!room || room.d.status === 'ended') {
        await i.reply({ content: 'この卓は終了しているか、見つかりません。', flags: MessageFlags.Ephemeral });
        return;
      }
      const info = memberInfo(i);
      let m = room.memberByDiscord(info.id);
      if (!m) {
        if (action === 'link') {
          await i.reply({ content: 'まだ参加していません。「参加する」か「観戦する」を押してください。', flags: MessageFlags.Ephemeral });
          return;
        }
        m = room.addMember({ name: info.name, avatar: info.avatar, discordId: info.id, role: action === 'watch' ? 'spectator' : 'player' });
      } else if (action === 'join' && m.role === 'spectator') {
        m.role = 'player';
        room.changed();
      }
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(linkFor(room, m)).setLabel('ブラウザで開く'),
      );
      await i.reply({
        content: `**${room.sc.meta.title}** に${m.role === 'spectator' ? '観戦者' : m.role === 'gm' ? 'GM' : 'プレイヤー'}として参加しています。\nあなた専用のリンクです（他の人には見せないでください）\n${linkFor(room, m)}`,
        components: config.publicUrl.startsWith('http') ? [row] : [],
        flags: MessageFlags.Ephemeral,
      });
      schedulePanel(room);
      return;
    }

    if (!i.isChatInputCommand() || i.commandName !== 'game') return;
    if (!i.inCachedGuild()) {
      await i.reply({ content: 'サーバーのチャンネルで使ってください。', flags: MessageFlags.Ephemeral });
      return;
    }
    const sub = i.options.getSubcommand();

    if (sub === 'new') {
      const sc = scenarios.get(i.options.getString('scenario', true));
      if (!sc) {
        await i.reply({ content: 'シナリオが見つかりません。候補から選んでください。', flags: MessageFlags.Ephemeral });
        return;
      }
      const mode = (i.options.getString('mode') ?? (sc.meta.gmMode === 'gmless' ? 'gmless' : 'gm')) as 'gm' | 'gmless';
      if (mode === 'gmless' && sc.meta.gmMode === 'gm') {
        await i.reply({ content: 'このシナリオはGMが必要です。mode を「GMあり」にしてください。', flags: MessageFlags.Ephemeral });
        return;
      }
      if (mode === 'gm' && !hasGmRole(i.member)) {
        await i.reply({ content: `GMありの卓を作れるのは「${config.discordGmRole}」ロールの人だけです。`, flags: MessageFlags.Ephemeral });
        return;
      }
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const room = rooms.create(sc, {
        mode,
        allowGuests: false,
        discord: { guildId: i.guildId, guildName: i.guild.name, channelId: i.channelId, charVoice: {}, created: [], muted: [] },
      });
      const info = memberInfo(i);
      const host = room.addMember({ name: info.name, avatar: info.avatar, discordId: info.id, role: mode === 'gm' ? 'gm' : 'player', host: true });
      const notes: string[] = [];
      if (i.options.getBoolean('channels') ?? true) {
        try {
          await setupChannels(room, i.guild);
          notes.push(`専用カテゴリー「🔎 ${sc.meta.title}」と、キャラ別のボイスチャンネルを作りました。`);
        } catch (e) {
          notes.push(`⚠ チャンネルを作れませんでした（Botに「チャンネルの管理」「ロールの管理」権限があるか確認してください）：${(e as Error)?.message ?? e}`);
        }
      }
      const ch = i.channel ?? (await client.channels.fetch(i.channelId).catch(() => null));
      if (ch && 'send' in ch && ch.isSendable()) {
        const panel = await ch.send(panelPayload(room)).catch(() => null);
        if (panel) room.d.discord!.panelMessageId = panel.id;
      }
      room.changed();
      await i.editReply({
        content: [
          `卓を作りました！（部屋コード **${room.d.code}**）`,
          `あなた専用の${mode === 'gm' ? 'GM' : '進行役'}リンクです。他の人には見せないでください：`,
          linkFor(room, host),
          ...notes,
          config.publicUrl.includes('localhost') ? '⚠ PUBLIC_URL が localhost のままです。他の人が開くには `npm run share` などで公開URLを設定してください。' : '',
        ]
          .filter(Boolean)
          .join('\n'),
      });
      return;
    }

    const room = rooms.findByDiscordChannel(i.guildId, i.channelId);
    if (!room) {
      await i.reply({ content: 'このチャンネルには進行中の卓がありません。`/game new` で作れます。', flags: MessageFlags.Ephemeral });
      return;
    }
    const me = room.memberByDiscord(i.user.id);

    if (sub === 'link') {
      if (!me) {
        await i.reply({ content: 'まだ参加していません。卓の案内の「参加する」を押してください。', flags: MessageFlags.Ephemeral });
        return;
      }
      await i.reply({ content: `あなた専用のリンクです（他の人には見せないでください）\n${linkFor(room, me)}`, flags: MessageFlags.Ephemeral });
      return;
    }

    if (sub === 'status') {
      const ph = room.phase();
      const players = room.d.members.filter((m) => m.role === 'player' && !m.virtual);
      await i.reply({
        content: [
          `**${room.sc.meta.title}**（部屋コード ${room.d.code}）`,
          `状態：${room.d.status === 'lobby' ? '募集中' : room.d.status === 'playing' ? `プレイ中 ― ${ph?.name ?? ''}` : '終了'}`,
          `プレイヤー：${players.map((m) => `${m.name}${m.charId ? `（${room.charName(m.charId)}）` : ''}`).join('、') || 'なし'}`,
          room.d.timer.running && room.d.timer.endsAt ? `タイマー：残り ${formatSeconds((room.d.timer.endsAt - Date.now()) / 1000)}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (!me || !room.canControl(me)) {
      await i.reply({ content: 'この操作は進行役（GM・ホスト）だけができます。', flags: MessageFlags.Ephemeral });
      return;
    }
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      let msg = '';
      if (sub === 'voice') msg = await voiceMove(room, i.options.getString('to', true) as 'main' | 'private');
      else if (sub === 'mute') msg = await setMute(room, i.options.getBoolean('on', true));
      else if (sub === 'end') {
        room.forceEnd(me);
        msg = '卓を終了しました。';
        if (i.options.getBoolean('cleanup')) msg += `\n${await cleanupChannels(room)}`;
        schedulePanel(room);
      }
      await i.editReply({ content: msg || 'OK' });
    } catch (e) {
      await i.editReply({ content: `⚠ ${(e as Error)?.message ?? e}` });
    }
  };

  // -------------------------------------------------------------------
  // 部屋からの通知
  // -------------------------------------------------------------------
  const onEvent = (room: Room, ev: DiscordEvent) => {
    if (!room.d.discord || !bridge.ready) return;
    const fail = (e: unknown) => reportToControllers(room, `Discord操作に失敗：${(e as Error)?.message ?? e}`);
    switch (ev.type) {
      case 'phase': {
        const ph = ev.phase;
        const timer = ph.timer ? `（${formatSeconds(ph.timer)}）` : '';
        void post(room, `▶ **${ph.name}**${timer}${ph.discord?.message ? `\n${ph.discord.message}` : ''}`);
        if (ph.discord?.voice && ph.discord.voice !== 'keep') voiceMove(room, ph.discord.voice).catch(fail);
        if (ph.discord?.mute && ph.discord.mute !== 'keep') setMute(room, ph.discord.mute === 'all').catch(fail);
        schedulePanel(room);
        break;
      }
      case 'ended':
        void post(room, '🏁 ゲーム終了！おつかれさまでした。');
        setMute(room, false).catch(() => {});
        schedulePanel(room);
        break;
      case 'message':
        void post(room, ev.text);
        break;
      case 'voice':
        voiceMove(room, ev.mode).catch(fail);
        break;
      case 'mute':
        setMute(room, ev.on).catch(fail);
        break;
      case 'members':
        schedulePanel(room);
        scheduleSync(room);
        break;
      case 'reveal': {
        const it = room.sc.items.find((x) => x.id === ev.itemId);
        if (!it) break;
        const embed = new EmbedBuilder()
          .setColor(color(room.sc.look.accent))
          .setTitle(`📢 公開：${it.name}`.slice(0, 256))
          .setDescription((it.text ? room.renderText(it.text) : '（本文なし）').slice(0, 4000));
        const img = absoluteMedia(room.mediaUrl(it.image));
        if (img) embed.setImage(img);
        void post(room, { embeds: [embed] });
        break;
      }
      case 'timer':
        void post(room, '⏰ 時間になりました');
        break;
    }
  };

  const bridge: DiscordBridge = {
    ready: false,
    inviteUrl: undefined,
    onEvent,
    gmAction: async (room, op) => {
      switch (op) {
        case 'voice-main':
          return voiceMove(room, 'main');
        case 'voice-private':
          return voiceMove(room, 'private');
        case 'mute':
          return setMute(room, true);
        case 'unmute':
          return setMute(room, false);
        case 'setup': {
          const dl = room.d.discord;
          if (!dl) throw new GameError('この部屋はDiscordから作られていません（Discordで /game new を使ってください）');
          if (dl.categoryId) return 'すでに作成済みです';
          await setupChannels(room, await guildOf(room));
          return 'カテゴリーとチャンネルを作成しました';
        }
        case 'cleanup':
          return cleanupChannels(room);
      }
    },
    moveSelf: async (room, memberId, target) => {
      const dl = room.d.discord;
      const m = room.member(memberId);
      if (!dl || !m?.discordId) throw new GameError('Discordと連携していません');
      const guild = await guildOf(room);
      const dest = target === 'main' ? await mainVoiceOf(room, guild) : m.charId ? dl.charVoice[m.charId] : undefined;
      if (!dest) throw new GameError('移動先のボイスチャンネルがありません');
      const gm = await guild.members.fetch(m.discordId).catch(() => null);
      if (!gm?.voice.channelId) throw new GameError('先にDiscordでボイスチャンネルに入ってください');
      await gm.voice.setChannel(dest, '謎卓：本人の操作');
      return '移動しました';
    },
  };

  client.once(Events.ClientReady, async (c) => {
    bridge.ready = true;
    bridge.inviteUrl = `https://discord.com/oauth2/authorize?client_id=${c.application.id}&scope=bot+applications.commands&permissions=${BOT_PERMISSIONS.toString()}`;
    console.log(`[discord] ${c.user.tag} としてログインしました`);
    console.log(`[discord] Botをサーバーに招待するURL: ${bridge.inviteUrl}`);
    for (const g of c.guilds.cache.values()) {
      await g.commands.set(commands).catch((e) => console.warn(`[discord] ${g.name} へのコマンド登録に失敗`, e?.message ?? e));
    }
    for (const r of rooms.rooms.values()) if (r.d.discord) rooms.scheduleBroadcast(r);
  });
  client.on(Events.GuildCreate, (g) => {
    g.commands.set(commands).catch((e) => console.warn(`[discord] ${g.name} へのコマンド登録に失敗`, e?.message ?? e));
  });
  client.on(Events.InteractionCreate, (i) => {
    handleInteraction(i).catch(async (e) => {
      console.error('[discord] コマンド処理でエラー', e);
      if (i.isRepliable()) {
        const content = `⚠ エラーが発生しました：${(e as Error)?.message ?? e}`;
        if (i.deferred || i.replied) await i.editReply({ content }).catch(() => {});
        else await i.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
      }
    });
  });
  client.on(Events.Error, (e) => console.error('[discord] エラー', e));

  await client.login(opts.token);
  return bridge;
}
