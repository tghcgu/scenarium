// ブラウザからの操作の形をチェックする
import { z } from 'zod';
import type { ClientAction } from '../../shared/protocol';

const Str = z.string().max(200);
const VarValue = z.union([z.boolean(), z.number(), z.string().max(2000)]);

export const ActionZ = z.discriminatedUnion('t', [
  z.object({ t:z.literal('game.finish'), round:Str, result:z.string().min(1).max(80), score:z.number().min(-1e9).max(1e9).optional() }),
  z.object({ t: z.literal('phase.confirm'), id: Str }),
  z.object({ t: z.literal('ready'), value: z.boolean() }),
  z.object({ t: z.literal('advance'), step: z.number().int().optional(), cursor: Str.optional() }),
  z.object({ t: z.literal('back') }),
  z.object({ t: z.literal('choose'), index: z.number().int() }),
  z.object({ t: z.literal('chooseChar'), charId: Str.nullable() }),
  z.object({
    t: z.literal('vote'), option: z.union([Str, z.array(Str).max(100)]),
    id: Str.optional(), round: z.number().int().nonnegative().optional(), draft: z.boolean().optional(),
  }),
  z.object({ t: z.literal('click'), element: Str, hud: z.boolean().optional(), confirmId: Str.optional(),
    draw: z.object({ ticket: Str, charId: Str }).optional() }),
  z.object({ t: z.literal('board.move'), screen: Str, element: Str, x: z.number().min(0).max(100), y: z.number().min(0).max(100) }),
  z.object({ t: z.literal('move'), location: Str }),
  z.object({ t: z.literal('answer'), element: Str, text: z.string().max(200), hud: z.boolean().optional() }),
  z.object({ t: z.literal('item.reveal'), item: Str }),
  z.object({ t: z.literal('item.spotlight'), item: Str }),
  z.object({ t: z.literal('item.give'), item: Str, to: Str }),
  z.object({ t: z.literal('item.share'), item: Str, to: z.array(Str).max(50) }),
  z.object({ t: z.literal('item.use'), item: Str, action: Str }),
  z.object({ t: z.literal('chat'), text: z.string().max(2000), to: z.array(Str).max(50).optional() }),
  z.object({ t: z.literal('notes'), text: z.string().max(20000) }),
  z.object({ t: z.literal('rename'), name: z.string().max(64) }),
  z.object({ t: z.literal('voice'), target: z.enum(['main', 'private']) }),
  z.object({ t: z.literal('test.viewAs'), memberId: Str }),
  z.object({ t: z.literal('reading.focus'), id: Str }),
  z.object({ t: z.literal('test.mode'), mode: z.enum(['gm', 'gmless']) }),
  z.object({ t: z.literal('pause'), kind: z.enum(['emergency', 'suspend']), resume: z.boolean() }),
  z.object({ t: z.literal('gm.audio'), op: z.enum(['bgm', 'se']), asset: Str.nullable() }),
  z.object({ t: z.literal('gm.start'), force: z.boolean().optional() }),
  z.object({ t: z.literal('gm.next') }),
  z.object({ t: z.literal('gm.goto'), phase: Str, line: z.number().int().optional() }),
  z.object({ t: z.literal('gm.timer'), op: z.enum(['start', 'pause', 'resume', 'reset', 'add']), seconds: z.number().optional() }),
  z.object({ t: z.literal('gm.assign'), member: Str, charId: Str.nullable() }),
  z.object({ t: z.literal('gm.randomAssign') }),
  z.object({ t: z.literal('gm.role'), member: Str, role: z.enum(['gm', 'player', 'spectator']) }),
  z.object({ t: z.literal('gm.kick'), member: Str }),
  z.object({ t: z.literal('gm.item'), item: Str, op: z.enum(['give', 'take', 'reveal', 'hide']), to: Str.optional() }),
  z.object({ t: z.literal('gm.var'), var: Str, value: VarValue, char: Str.optional() }),
  z.object({ t: z.literal('gm.vote'), op: z.enum(['close', 'reopen', 'decide']), option: Str.optional() }),
  z.object({ t: z.literal('gm.popup'), to: z.union([z.literal('all'), z.array(Str)]), title: Str.optional(), text: z.string().max(5000) }),
  z.object({ t: z.literal('gm.revealAll'), value: z.boolean() }),
  z.object({ t: z.literal('gm.end') }),
  z.object({ t: z.literal('gm.restart') }),
  z.object({ t: z.literal('gm.discord'), op: z.enum(['voice-main', 'voice-private', 'mute', 'unmute', 'setup', 'cleanup']) }),
  z.object({ t: z.literal('gm.discordLink'), guildId: Str, channelId: Str.optional(), channels: z.boolean().optional() }),
  z.object({ t: z.literal('gm.call'), op: z.enum(['main', 'private', 'auto', 'mute', 'unmute', 'site', 'discord']) }),
  z.object({ t: z.literal('call.listen'), to: Str.nullable() }),
  z.object({ t: z.literal('gm.settings'), allowGuests: z.boolean().optional() }),
  z.object({ t: z.literal('gm.fire'), trigger: Str }),
  z.object({ t: z.literal('gm.handout'), handout: Str, to: Str }),
]);

// 操作を足した時に、ここへの登録を忘れると型の検査で止まる
type Unlisted = Exclude<ClientAction['t'], z.infer<typeof ActionZ>['t']>;
export const allActionsListed: [Unlisted] extends [never] ? true : Unlisted = true;
