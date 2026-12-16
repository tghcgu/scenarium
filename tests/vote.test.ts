import test from 'node:test';
import assert from 'node:assert/strict';
import { createPhase, createScenario, type VoteConfig } from '../shared/scenario';
import { compileCondition, compileScript } from '../shared/script';
import { createRoomData, Room, type Member } from '../core/engine/room';
import { buildView } from '../core/engine/view';
import { validateScenario } from '../core/schema';
import { ActionZ } from '../core/server/actions';
import { localizeScenario, textFields } from '../shared/texts';

function setup(config: Partial<VoteConfig> = {}, script?: string) {
  const sc = createScenario('game', '投票テスト', 'blank');
  sc.characters = ['a', 'b', 'c'].map((id) => ({ id, name: id.toUpperCase(), playable: true }));
  sc.variables = [{ id: 'score', type: 'number', name: '得点', initial: 0 }];
  const phase = createPhase('vote', '推理');
  phase.id = 'p';
  phase.advance = 'gm';
  phase.vote = { ...phase.vote!, ...config };
  sc.phases = [phase];
  if (script) {
    sc.votes = [{ ...phase.vote, id: 'main', title: '推理' }];
    sc.phases = [{ ...createPhase('script'), body: script }];
    assert.deepEqual(compileScript(script, sc, sc.phases[0]).errors, []);
  }
  const validation = validateScenario(sc);
  assert.ok(validation.ok);
  const messages: unknown[] = [];
  const room = new Room(createRoomData(validation.scenario, { mode: 'gm', code: 'TEST' }), {
    changed() {}, fx(_, __, fx) { messages.push(fx); }, discord(_, e) { messages.push(e); }, mediaUrl() { return undefined; },
  });
  const gm = room.addMember({ role: 'gm', name: 'GM', host: true });
  const [a, b, c] = sc.characters.map(({ id }) => room.addMember({ role: 'player', name: id, charId: id }));
  room.start(gm);
  messages.length = 0;
  const view = (m: Member) => buildView(room, m, { botReady: false });
  return { room, gm, a, b, c, view, messages };
}

test('自分への投票・棄権・対象外・非公開はサーバーで判定する', () => {
  const { room, a, b, c, gm, view, messages } = setup({
    allowSelf: false, allowAbstain: true, eligibleCharacterIds: ['a', 'b'],
    ineligibleVisibility: 'hidden', resultVisibility: 'hidden', resultCutin: 'secret',
  });
  assert.throws(() => room.castVote(a, 'a'));
  assert.throws(() => room.castVote(c, 'b'));
  assert.throws(() => room.castVote(gm, 'b'));
  assert.deepEqual(view(c).vote?.options, []);
  room.castVote(a, 'b');
  room.castVote(b, []);
  assert.equal(view(gm).vote?.result, 'b');
  assert.equal(view(gm).vote?.abstentions, 1);
  assert.equal(room.renderText('{{vote:推理:1}}', 'a'), '―');
  for (const p of [a, b, c]) {
    assert.equal(view(p).vote?.result, undefined);
    assert.equal(view(p).vote?.results, undefined);
    assert.doesNotMatch(JSON.stringify([view(p).chat, view(p).log, messages]), /投票結果|secret/);
  }
});

test('重みと結果の数値保存・やり直し・順位・得票数', () => {
  const { room, gm, a, b, c, view } = setup({
    voteWeights: { a: 3 }, multiple: 3, showVoters: false, resultFlagId: 'score',
    resultRules: [{ id: 'r', mode: 'ballot', voterId: 'a', choiceId: 'b', operation: 'add', flagId: 'score', value: 10 }],
  });
  assert.throws(() => room.castVote(a, ['a', 'b']));
  assert.throws(() => room.castVote(a, []));
  room.castVote(a, 'b');
  room.castVote(b, 'c');
  room.castVote(c, 'c');
  assert.equal(room.getVar('score'), 12);
  assert.equal(view(a).vote?.result, 'b');
  assert.equal(view(a).vote?.results?.[1].count, 3);
  assert.equal(view(a).vote?.results?.[1].voters, undefined);
  assert.equal(room.evalCond(compileCondition('vote:推理:2=C', room.sc).cond, {}), true);
  assert.equal(room.evalCond({ op: 'voteCount', phase: 'p', option: 'b', cmp: '>=', value: 3 }, {}), true);
  room.gmVote(gm, 'reopen');
  assert.equal(room.getVar('score'), 0);
  assert.deepEqual(view(a).vote?.voted, []);
});

test('決選は同票の候補のみ。さらに同票なら指定キャラの票で決定', () => {
  const { room, a, b, view } = setup({
    eligibleCharacterIds: ['a', 'b'], resultVisibility: 'winner', showVoters: false,
    tieRules: [{ type: 'runoff', maxRounds: 1 }, { type: 'characterBallot', characterId: 'b' }],
  });
  room.castVote(a, 'a');
  room.castVote(b, 'b');
  assert.equal(view(a).vote?.round, 1);
  assert.throws(() => room.castVote(b, 'a', { round: 0 }));
  assert.throws(() => room.castVote(b, 'c'));
  room.castVote(a, 'a');
  room.castVote(b, 'b');
  assert.equal(view(a).vote?.result, 'b');
  assert.equal(view(a).vote?.results, undefined);
});

test('台本内の複数選択と再開。戻る・進むで投票を飛ばせない', () => {
  const { room, a, b, c, gm, view } = setup({ minSelections: 2, multiple: 2 }, '投票前\n＜投票：犯人は誰？＞\n結果は{{vote:推理:1}}');
  room.advance(gm);
  assert.equal(view(a).vote?.id, 'main');
  assert.throws(() => room.advance(gm));
  assert.throws(() => room.back(gm));
  assert.throws(() => room.castVote(a, ['a', 'a']));
  assert.throws(() => room.castVote(a, ['b']));
  room.castVote(a, ['a', 'c']);
  room.castVote(b, ['c', 'b']);
  room.castVote(c, ['c', 'b']);
  assert.equal(view(a).vote, undefined);
  assert.equal(view(a).script?.lines.at(-1)?.text, '結果はC');
  assert.equal(room.evalCond(compileCondition('ballot:推理:A=C', room.sc).cond, {}), true);
});

test('自由回答の下書きは本人のみ。時間切れで確定し、GM操作で締め切る場合は捨てる', () => {
  const { room, a, b, gm, view } = setup({ options: 'free', deadlineSeconds: 2, autoAdvance: false, showVoters: false });
  assert.ok(ActionZ.safeParse({ t: 'vote', option: ['回答'], draft: true, id: 'p', round: 0 }).success);
  room.castVote(a, ['回答'], { draft: true });
  assert.doesNotMatch(JSON.stringify(view(b).vote), /回答/);
  room.tick(room.nextDue()!);
  assert.equal(view(b).vote?.result, '回答');
  room.gmVote(gm, 'reopen');
  room.castVote(a, ['回答'], { draft: true });
  room.gmVote(gm, 'close');
  assert.equal(view(b).vote?.result, null);
});

test('非表示の候補には投票できず、連続投票のうち期限切れの票だけ補完', () => {
  const { room, a, b, c, gm, view } = setup({
    options: [{ id: 'x', label: '秘密', condition: { op: 'char', char: 'a' } }, { id: 'y', label: '公開' }],
    timeoutOption: 'y', deadlineSeconds: 1,
  });
  room.sc.votes = [{ id: 'second', question: '続き', tie: 'gm', showVoters: true, options: 'characters' }];
  room.sc.phases[0].voteIds = ['second'];
  assert.throws(() => room.castVote(b, 'x'));
  room.castVote(a, 'x');
  room.tick(room.nextDue()!);
  assert.equal(room.d.votes.p.result, 'y');
  assert.equal(view(b).vote?.id, 'second');
  room.castVote(a, 'a');
  room.castVote(b, 'b');
  room.castVote(c, 'c');
  assert.equal(view(gm).vote?.needTieBreak, true);
  room.gmVote(gm, 'decide', 'b');
  assert.equal(view(a).vote?.result, 'b');
});

test('翻訳で投票名や原文の質問・候補の参照を壊さない', () => {
  const sc = createScenario('game', '投票', 'blank');
  sc.votes = [{ id: 'v', title: '出口', question: 'どれを選ぶ？', options: [{ id: 'x', label: '扉' }], tie: 'none', showVoters: false }];
  sc.translations = { en: { 'votes/v/question': 'Pick a way', 'votes/v/options/x/label': 'Door' } };
  assert.ok(!textFields(sc).some((f) => f.key === 'votes/v/title'));
  localizeScenario(sc, 'en');
  assert.equal(sc.votes[0].question, 'Pick a way');
  for (const ref of ['どれを選ぶ？', '出口', 'Pick a way']) {
    assert.deepEqual(compileScript(`<投票:${ref}>`, sc, sc.phases[0]).errors, []);
    assert.equal(compileCondition(`vote:${ref}:1=扉`, sc).errors.length, 0);
  }
});

test('自由回答を文字として扱い、台本の変数や画像として解釈しない', () => {
  const { room, a, b, c } = setup({ options: 'free' });
  const answer = '{得点} ![](画像)';
  for (const p of [a, b, c]) room.castVote(p, answer);
  assert.equal(room.renderText('{{vote:推理:1}}', 'a'), '｛得点｝ !［］(画像)');
});

test('GMレスで投票対象者がいない場合も台本を進められる', () => {
  const { room, gm } = setup({ eligibleCharacterIds: ['absent'] }, '冒頭\n<投票:推理>\n投票後');
  room.d.mode = 'gmless';
  room.advance(gm);
  assert.equal(room.d.votes.main.result, null);
  assert.equal(room.currentLineOp()?.k, 'narr');
});
