// オンラインと1人用で同じ操作・権限判定を使う。Discordとユーザー管理はサーバー専用。
import type { ClientAction } from '../../shared/protocol';
import { gmCall, listenTo } from './call';
import { GameError, type Member, type Room } from './room';

export type GameAction = Exclude<ClientAction, { t: 'voice' | 'gm.discord' | 'gm.discordLink' | 'gm.kick' }>;

export function playAction(room: Room, self: Member, as: string | undefined, a: GameAction) {
  if (room.d.pause && a.t !== 'pause') throw new GameError('卓が止まっています。再開をお待ちください');
  if (room.d.gate && ['ready', 'advance', 'back', 'choose', 'chooseChar', 'click', 'answer', 'move', 'vote', 'item.use'].includes(a.t))
    throw new GameError('確認を待っています');
  const tester = room.d.test && self.role === 'gm';
  const viewAs = tester && as ? room.member(as) : undefined;
  const actor = viewAs ?? self;
  if (a.t === 'reading.focus') return room.focusReading(self, a.id);
  return room.withReadingFor(actor, () => perform(room, self, actor, tester, a));
}

function perform(room: Room, self: Member, actor: Member, tester: boolean, a: GameAction) {
  switch (a.t) {
    case 'game.finish':
      return room.finishGame(actor,a.round,a.result,a.score);
    case 'phase.confirm':
      return room.confirmPhase(tester && room.d.gate?.by === 'gm' ? self : actor, a.id);
    case 'pause':
      return room.pauseGame(self, a.kind, a.resume);
    case 'test.mode':
      return room.testMode(self, a.mode);
    case 'gm.audio':
      return room.gmAudio(self, a.op, a.asset);
    case 'test.viewAs':
      return;
    case 'ready':
      return room.setReady(actor, a.value);
    case 'advance':
      return room.advance(tester ? self : actor, a.step, a.cursor);
    case 'back':
      return room.back(tester ? self : actor);
    case 'choose':
      return room.choose(tester && !room.canChoose(actor) ? self : actor, a.index);
    case 'chooseChar':
      return room.chooseChar(actor, a.charId);
    case 'vote':
      return room.castVote(actor, a.option, a);
    case 'click':
      return room.click(actor, a.element, a.hud, a.confirmId, a.draw);
    case 'board.move':
      return room.moveCard(actor, a.screen, a.element, a.x, a.y);
    case 'answer':
      return room.answer(actor, a.element, a.text, a.hud);
    case 'move':
      return room.move(actor, a.location);
    case 'item.reveal':
      return room.playerReveal(actor, a.item);
    case 'item.spotlight':
      return room.spotlight(actor, a.item);
    case 'item.give':
      return room.playerGive(actor, a.item, a.to);
    case 'item.share':
      return room.playerShare(actor, a.item, a.to);
    case 'item.use':
      return room.useCard(actor, a.item, a.action);
    case 'chat':
      return room.chat(actor, a.text, a.to);
    case 'notes':
      return room.setNotes(actor, a.text);
    case 'rename':
      return room.rename(self, a.name);
    case 'gm.call':
      return gmCall(room, self, a.op);
    case 'call.listen':
      return listenTo(room, self, a.to);
    case 'gm.start':
      return room.start(self, a.force);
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
    case 'gm.settings':
      return room.gmSettings(self, a);
    case 'gm.fire':
      return room.gmFire(self, a.trigger);
    case 'gm.handout':
      return room.gmHandout(self, a.handout, a.to);
  }
}
