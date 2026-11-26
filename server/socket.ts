// ブラウザからの操作を受け付ける（Socket.IO）
import type { Server, Socket } from 'socket.io';
import { z } from 'zod';
import type { Ack, ClientAction } from '../shared/protocol';
import { config } from './config';
import { GameError, type Room } from './engine/room';
import type { RoomManager, SockData } from './rooms';

const Str = z.string().max(200);
const VarValue = z.union([z.boolean(), z.number(), z.string().max(2000)]);

const ActionZ = z.discriminatedUnion('t', [
  z.object({ t: z.literal('ready'), value: z.boolean() }),
  z.object({ t: z.literal('advance') }),
  z.object({ t: z.literal('choose'), index: z.number().int() }),
  z.object({ t: z.literal('chooseChar'), charId: Str.nullable() }),
  z.object({ t: z.literal('vote'), option: Str }),
  z.object({ t: z.literal('click'), element: Str }),
  z.object({ t: z.literal('answer'), element: Str, text: z.string().max(200) }),
  z.object({ t: z.literal('item.reveal'), item: Str }),
  z.object({ t: z.literal('item.give'), item: Str, to: Str }),
  z.object({ t: z.literal('item.share'), item: Str, to: z.array(Str).max(50) }),
  z.object({ t: z.literal('chat'), text: z.string().max(2000), to: z.array(Str).max(50).optional() }),
  z.object({ t: z.literal('notes'), text: z.string().max(20000) }),
  z.object({ t: z.literal('rename'), name: z.string().max(64) }),
  z.object({ t: z.literal('voice'), target: z.enum(['main', 'private']) }),
  z.object({ t: z.literal('test.viewAs'), memberId: Str }),
  z.object({ t: z.literal('gm.start') }),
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
  z.object({ t: z.literal('gm.settings'), allowGuests: z.boolean().optional() }),
  z.object({ t: z.literal('gm.link'), member: Str }),
]);

async function dispatch(manager: RoomManager, room: Room, socket: Socket, a: ClientAction): Promise<unknown> {
  const data = socket.data as SockData;
  const self = room.member(data.memberId);
  if (!self) throw new GameError('この部屋から退出しています');
  const tester = room.d.test && self.role === 'gm';
  const viewAs = tester && data.viewAs ? room.member(data.viewAs) : undefined;
  const actor = viewAs ?? self;

  switch (a.t) {
    case 'test.viewAs':
      if (!tester) throw new GameError('テストプレイ中だけ使えます');
      data.viewAs = a.memberId !== self.id && room.member(a.memberId) ? a.memberId : undefined;
      manager.sendView(room, socket);
      return;
    case 'ready':
      return room.setReady(actor, a.value);
    case 'advance':
      return room.advance(tester ? self : actor);
    case 'choose':
      return room.choose(tester && !(viewAs && room.canChoose(viewAs)) ? self : actor, a.index);
    case 'chooseChar':
      return room.chooseChar(actor, a.charId);
    case 'vote':
      return room.castVote(actor, a.option);
    case 'click':
      return room.click(actor, a.element);
    case 'answer':
      return room.answer(actor, a.element, a.text);
    case 'item.reveal':
      return room.playerReveal(actor, a.item);
    case 'item.give':
      return room.playerGive(actor, a.item, a.to);
    case 'item.share':
      return room.playerShare(actor, a.item, a.to);
    case 'chat':
      return room.chat(actor, a.text, a.to);
    case 'notes':
      return room.setNotes(actor, a.text);
    case 'rename':
      return room.rename(self, a.name);
    case 'voice': {
      if (!manager.bridge?.ready) throw new GameError('Discord Botが動いていません');
      return manager.bridge.moveSelf(room, actor.id, a.target);
    }
    case 'gm.start':
      return room.start(self);
    case 'gm.next':
      return room.gmNext(self);
    case 'gm.goto':
      return room.gmGoto(self, a.phase, a.line);
    case 'gm.timer':
      return room.gmTimer(self, a.op, a.seconds);
    case 'gm.assign':
      return room.gmAssign(self, a.member, a.charId);
    case 'gm.randomAssign':
      return room.randomAssign(self);
    case 'gm.role':
      return room.gmRole(self, a.member, a.role);
    case 'gm.kick':
      return room.kick(self, a.member);
    case 'gm.item':
      return room.gmItem(self, a.item, a.op, a.to);
    case 'gm.var':
      return room.gmVar(self, a.var, a.value, a.char);
    case 'gm.vote':
      return room.gmVote(self, a.op, a.option);
    case 'gm.popup':
      return room.gmPopup(self, a.to, a.title, a.text);
    case 'gm.revealAll':
      return room.gmRevealAll(self, a.value);
    case 'gm.end':
      return room.forceEnd(self);
    case 'gm.restart':
      return room.restart(self);
    case 'gm.discord': {
      if (!room.canControl(self)) throw new GameError('進行役だけが操作できます');
      if (!manager.bridge?.ready) throw new GameError('Discord Botが動いていません（.env の DISCORD_TOKEN を設定してください）');
      return manager.bridge.gmAction(room, a.op);
    }
    case 'gm.settings':
      return room.gmSettings(self, a);
    case 'gm.link': {
      if (!room.isGm(self)) throw new GameError('GMだけが操作できます');
      const m = room.member(a.member);
      if (!m) throw new GameError('参加者が見つかりません');
      const token = room.reissueToken(m);
      return `${config.publicUrl}/r/${room.d.code}#t=${token}`;
    }
  }
}

export function attachSocket(io: Server, manager: RoomManager) {
  io.use((socket, next) => {
    const auth = (socket.handshake.auth ?? {}) as { code?: unknown; token?: unknown };
    const room = manager.getByCode(String(auth.code ?? ''));
    const m = room?.memberByToken(String(auth.token ?? ''));
    if (!room || !m) return next(new Error('auth'));
    const data: SockData = { roomId: room.id, memberId: m.id };
    socket.data = data;
    next();
  });

  io.on('connection', (socket) => {
    const data = socket.data as SockData;
    const room = manager.get(data.roomId);
    if (!room) {
      socket.disconnect(true);
      return;
    }
    socket.join(`room:${room.id}`);
    room.online.set(data.memberId, (room.online.get(data.memberId) ?? 0) + 1);
    manager.scheduleBroadcast(room);

    socket.on('act', async (raw: unknown, ack?: (r: Ack) => void) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      const parsed = ActionZ.safeParse(raw);
      if (!parsed.success) return reply({ ok: false, error: '不正な操作です' });
      try {
        const r = manager.get(data.roomId);
        if (!r) throw new GameError('部屋が見つかりません');
        const result = await dispatch(manager, r, socket, parsed.data as ClientAction);
        reply({ ok: true, data: result });
      } catch (e) {
        if (e instanceof GameError) reply({ ok: false, error: e.message });
        else {
          console.error('[socket] エラー', e);
          reply({ ok: false, error: 'サーバーでエラーが発生しました' });
        }
      }
    });

    socket.on('disconnect', () => {
      const r = manager.get(data.roomId);
      if (!r) return;
      const n = (r.online.get(data.memberId) ?? 1) - 1;
      if (n <= 0) r.online.delete(data.memberId);
      else r.online.set(data.memberId, n);
      manager.scheduleBroadcast(r);
    });
  });
}
