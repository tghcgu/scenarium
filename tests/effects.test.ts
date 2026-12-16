import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomData, Room, type InternalFx, GameError } from '../core/engine/room';
import { playAction } from '../core/engine/commands';
import { buildView } from '../core/engine/view';
import { validateScenario } from '../core/schema';
import { createPhase, createScenario, type Phase } from '../shared/scenario';
import { compileScript } from '../shared/script';
import { detectMediaType } from '../core/server/media';

function setup(phases: Phase[]) {
  const sc = createScenario('test', 'テスト', 'blank');
  sc.phases = phases;
  sc.cutins = [{ id: 'intro', name: '開始', style: 'band', text: '{フェーズ名}開始！' }];
  sc.meta.playersMin = 2;
  sc.assets = [
    { id: 'bell', kind: 'audio', file: 'bell.mp3', name: 'ベル', volume: 25, fadeOut: 2 },
    { id: 'movie', kind: 'video', file: 'opening.mp4', name: '映画', volume: 60, allowSkip: true },
    { id: 'cover', kind: 'image', file: 'cover.png', name: '表紙' },
  ];
  sc.timerPools = [{ id: 'p', name: '調査時間', initialSeconds: 20, expiryEffects: [{ do: 'log', text: '終了しました' }], display: 'hidden' }];
  const effects: InternalFx[] = [];
  const room = new Room(createRoomData(sc, { code: 'test', mode: 'gm' }), {
    changed: () => {}, discord: () => {}, fx: (_, __, fx) => effects.push(fx), mediaUrl: (_, id) => id ? 'media/' + id : undefined,
  });
  const gm = room.addMember({ role: 'gm', name: '進行役' });
  const a = room.addMember({ role: 'player', name: 'A' });
  const b = room.addMember({ role: 'player', name: 'B' });
  const view = (m = a) => buildView(room, m, { botReady: false });
  return { sc, room, gm, a, b, view, effects };
}

test('章タイトルは初回のみ。確認中は操作とタイマーを止め、最後に終了の確認を待つ', () => {
  const ph = createPhase('free', '調査');
  ph.timer = 30;
  ph.chapterTitle = { imageRef: 'cover', label: '序章', seconds: 2 };
  ph.progressFlow = { startGate: true, startText: '開始', endGate: true };
  ph.startCutin = 'intro';
  ph.endSeId = 'bell';
  const { sc, room, gm, a, b, view, effects } = setup([ph, createPhase('free')]);
  assert.equal(validateScenario(sc).ok, true);
  room.start(gm);
  assert.equal(view().phase?.chapterTitle?.image, 'media/cover');
  assert.equal(room.nextDue(), room.d.enteredAt! + 2000);
  room.tick(room.nextDue()!);
  const gate = view().phase!.gate!;
  assert.equal(gate.text, '開始');
  assert.equal(room.d.timer.running, false);
  assert.throws(() => playAction(room, a, undefined, { t: 'ready', value: true }), GameError);
  room.confirmPhase(a, gate.id);
  room.confirmPhase(a, gate.id);
  assert.equal(view().phase?.gate?.count, 1);
  assert.equal(view().phase?.gate?.canConfirm, false);
  room.confirmPhase(b, gate.id);
  assert.equal(view().phase?.gate, undefined);
  assert.equal(room.d.timer.running, true);
  assert.ok(effects.some((e) => e.kind === 'cutin' && e.text === '調査開始！'));
  room.gmNext(gm);
  const end = view().phase!.gate!;
  assert.notEqual(end.id, gate.id);
  room.confirmPhase(a, gate.id);
  assert.equal(view().phase?.gate?.count, 0);
  room.confirmPhase(a, end.id);
  room.confirmPhase(b, end.id);
  assert.equal(room.d.phaseIndex, 1);
  assert.ok(effects.some((e) => e.kind === 'se' && e.settings?.volume === 25));
  room.gmGoto(gm, ph.id);
  assert.equal(view().phase?.chapterTitle, undefined);
  assert.equal(view().phase?.gate?.text, '開始');
});

test('時間プールの残りを共有し、時間切れの処理は1回だけ。空のフェーズは飛ばす', () => {
  const timed = (): Phase => ({ ...createPhase('free'), timerPoolId: 'p', advance: 'timer' });
  const middle: Phase = { ...createPhase('script'), body: '<時間プール:調査時間=35>\n<時間プール:調査時間-5>\n次へ' };
  const { room, gm, view } = setup([timed(), middle, timed(), timed(), createPhase('free')]);
  room.start(gm);
  assert.equal(view().timer.running, false);
  assert.equal(view(gm).timer.total, 20000);
  room.gmNext(gm);
  assert.equal(room.d.poolRemaining?.p, 30000);
  room.gmNext(gm);
  assert.equal(room.d.timer.total, 30000);
  const expiry = room.d.timer.endsAt!;
  room.tick(expiry);
  room.tick(expiry);
  assert.equal(room.d.phaseIndex, 4);
  assert.equal(room.d.log.filter((l) => l.text === '終了しました').length, 1);
  room.restart(gm);
  assert.equal(room.d.poolRemaining?.p, 20000);
});

test('動画の素材と再生設定を解決して、終わるまで次の文に進まない', () => {
  const ph = { ...createPhase('script'), body: '<動画:映画>\n\n次の文' };
  const { sc, room, gm, view } = setup([ph]);
  assert.equal(detectMediaType('video/webm', 'x.webm')?.kind, 'video');
  assert.equal(detectMediaType('application/pdf', 'x.pdf')?.kind, 'pdf');
  assert.deepEqual(compileScript(ph.body, sc, ph).errors, []);
  assert.ok(compileScript('<動画:ベル>', sc, ph).errors.length);
  room.start(gm);
  assert.deepEqual(view().script?.lines[0].video, { url: 'media/movie', volume: 60, allowSkip: true });
  assert.equal(view(gm).canAdvance, false);
  room.advance(gm, 1);
  room.advance(gm, 1);
  assert.equal(view().script?.lines.at(-1)?.text, '次の文');
});

test('タイマーは確認後に開始し、GMのみ進めるフェーズでは時間切れでも自動進行しない', () => {
  const ph: Phase = { ...createPhase('free'), timer: 10, timerStartsAfterReady: true, timerStartBy: 'auto', advance: 'timer', progressFlow: { gmOnly: true } };
  const { room, gm, a, view } = setup([ph]);
  room.start(gm);
  const gate = view().phase!.gate!;
  assert.equal(gate.by, 'gm');
  assert.throws(() => room.confirmPhase(a, gate.id), GameError);
  room.confirmPhase(gm, gate.id);
  room.tick(room.nextDue()!);
  assert.equal(room.d.status, 'playing');
  room.gmNext(gm);
  assert.equal(room.d.status, 'ended');
});

test('変化は上から1件だけ適用し、ミッションの条件や未達の姿は送らない', () => {
  const ph = { ...createPhase('script'), body: '助手「ここにいます」' };
  const { room, gm, a, b, view } = setup([ph]);
  const condition = { op: 'var', var: 'flag', char: 'actor' } as const;
  room.sc.look.titleLogo = 'cover';
  room.sc.look.logoMotion = 'shine';
  room.sc.variables = [{ id: 'flag', type: 'flag', name: '正体', initial: false, perCharacter: true }];
  room.sc.characters = [{
    id: 'pc', name: '助手', playable: true, speakingImage: 'speak', portrait: 'base',
    variants: [
      { id: 'v1', condition, name: '探偵', image: 'secret' },
      { id: 'v2', condition, name: '刑事', image: 'unused' },
    ],
    missions: [{ id: 'm', title: '身分を明かす', score: 4, condition }],
  }];
  assert.equal(validateScenario(room.sc).ok, true);
  room.restart(gm);
  assert.equal(view().room.titleLogo, 'media/cover');
  assert.equal(view().room.logoMotion, 'shine');
  a.charId = 'pc';
  room.start(gm);
  assert.equal(view().script?.sprites[0]?.image, 'media/speak');
  assert.equal(view().handouts[0]?.missions?.[0].achieved, undefined);
  assert.equal(view(gm).handouts[0]?.missions?.[0].achieved, false);
  assert.doesNotMatch(JSON.stringify(view(b)), /身分を明かす|secret|刑事|探偵/);
  room.setVar('flag', true, 'pc');
  assert.equal(view().script?.sprites[0]?.image, 'media/secret');
  assert.equal(view().script?.lines[0].name, '探偵');
  assert.equal(view(b).characters[0].name, '探偵');
  assert.doesNotMatch(JSON.stringify(view(b)), /身分を明かす|刑事/);
  room.forceEnd(gm);
  assert.deepEqual(view().handouts[0].missions?.[0], { id: 'm', title: '身分を明かす', description: undefined, score: 4, achieved: true });
  assert.equal(view(b).handouts.length, 0);
});
