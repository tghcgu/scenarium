import type { VoteConfig, VarValue } from '../../shared/scenario';
import type { VoteV } from '../../shared/protocol';
import { findVote, phaseVotes, voteLimits, type VoteRef } from '../../shared/voting';
import type { Member, Room, VoteState } from './room';

export type Poll = VoteRef & { state: VoteState };
export type Candidate = { id: string; label: string; charId?: string };

/** 旧バージョンで保存した1票は文字列。空の配列は棄権、未投票は undefined。 */
export function choices(ballot: string | string[] | undefined): string[] {
  return typeof ballot === 'string' ? [ballot] : ballot ?? [];
}

/** 自由回答が台本・カットインの中で変数、画像、置換パターンとして再解釈されるのを防ぐ。 */
export function displayAnswer(value: string) {
  return value.replace(/[<＜]/g, '〈').replace(/[>＞]/g, '〉').replaceAll('{', '｛').replaceAll('}', '｝')
    .replaceAll('[', '［').replaceAll(']', '］').replaceAll('$', '＄');
}

export function currentPoll(room: Room): Poll | undefined {
  const ph = room.phase();
  if (!ph) return;
  const ref = ph.kind === 'vote' ? phaseVotes(room.sc, ph)[room.d.voteIndex ?? 0]
    : room.d.script?.voteId ? findVote(room.sc, room.d.script.voteId) : undefined;
  const state = ref && room.d.votes[room.voteKey(ref.id)];
  if (ref && state) return { ...ref, state };
}

export function voteState(vote: VoteConfig, round = 0): VoteState {
  return {
    ballots: {}, closed: false, round,
    deadline: vote.deadlineSeconds ? Date.now() + vote.deadlineSeconds * 1000 : undefined,
  };
}

function allowedVoter(room: Room, vote: VoteConfig, m: Member) {
  if (m.role !== 'player' || (room.hasPlayableChars() && !m.charId)) return false;
  return !vote.eligibleCharacterIds?.length || (!!m.charId && vote.eligibleCharacterIds.includes(m.charId));
}

export function candidates(room: Room, { vote, state }: Poll, viewer?: Member): Candidate[] {
  const filter = (id: string) => !state.runoff || state.runoff.includes(id);
  if (vote.options === 'characters') {
    return room.sc.characters.filter((c) => c.playable && filter(c.id)).map((c) => ({ id: c.id, label: c.name, charId: c.id }));
  }
  if (vote.options === 'free') {
    const labels = state.runoff ?? [...new Set(Object.values(state.ballots).flat())];
    return labels.map((id) => ({ id, label: id }));
  }
  return vote.options.filter((o) => filter(o.id) && (!viewer || room.evalCond(o.condition, {
    actorChar: viewer.charId, actorMember: viewer.id,
  }))).map(({ id, label }) => ({ id, label }));
}

export function voterOptions(room: Room, poll: Poll, m: Member) {
  return candidates(room, poll, m).filter((o) => !o.charId || poll.vote.allowSelf !== false || o.charId !== m.charId);
}

function freeInput({ vote, state }: Poll) {
  return vote.options === 'free' && !state.runoff;
}

export function canVote(room: Room, poll: Poll, m: Member) {
  const group = room.currentReading();
  if (group && !group.members.includes(m.id)) return false;
  if (!allowedVoter(room, poll.vote, m)) return false;
  // 自己投票不可・決選投票・条件非表示で選べる候補がなくなった人は待たない。
  return !!poll.vote.allowAbstain || freeInput(poll) || voterOptions(room, poll, m).length >= voteLimits(poll.vote).min;
}

export function electorate(room: Room, poll: Poll) {
  return room.activePlayers().filter((m) => canVote(room, poll, m));
}

export function ballotError(room: Room, poll: Poll, m: Member, ids: string[], draft = false) {
  if (!canVote(room, poll, m)) return 'この投票には参加できません';
  const { min, max } = voteLimits(poll.vote);
  if (!ids.length && (draft || poll.vote.allowAbstain)) return;
  if ((!draft && ids.length < min) || ids.length > max || new Set(ids).size !== ids.length)
    return min === max ? `${min}つ選んでください` : `${min}〜${max}つ選んでください`;
  if (freeInput(poll)) {
    if (!ids[0]?.trim() || ids[0].length > 200) return '回答を1〜200文字で入力してください';
    return;
  }
  const options = voterOptions(room, poll, m);
  if (ids.some((id) => !options.some((o) => o.id === id))) return 'その候補には投票できません';
}

export function commitDrafts(room: Room, poll: Poll) {
  const { vote, state } = poll;
  for (const m of electorate(room, poll)) {
    const key = room.voterKey(m);
    const draft = state.drafts?.[key];
    if (draft?.length && !ballotError(room, poll, m, draft)) state.ballots[key] = draft;
    else if (!Object.hasOwn(state.ballots, key) && vote.timeoutOption && !freeInput(poll)
      && voterOptions(room, poll, m).some((o) => o.id === vote.timeoutOption)) state.ballots[key] = [vote.timeoutOption];
  }
}

export function tally({ vote, state }: Poll) {
  const counts = new Map<string, number>();
  for (const [key, ballot] of Object.entries(state.ballots)) {
    for (const id of choices(ballot)) counts.set(id, (counts.get(id) ?? 0) + (vote.voteWeights?.[key] ?? 1));
  }
  return counts;
}

/** 決選は候補を絞って新しい投票を開く。それ以外の規則は上から順に試す。 */
export function decide(room: Room, poll: Poll, force = false): VoteState {
  const { state, vote } = poll;
  const counts = tally(poll);
  const ordered = candidates(room, poll).filter((o) => counts.has(o.id)).sort((a, b) => counts.get(b.id)! - counts.get(a.id)!);
  let top = ordered.filter((o) => counts.get(o.id) === counts.get(ordered[0].id)).map((o) => o.id);
  for (const rule of vote.tieRules ?? []) {
    if (top.length < 2) break;
    if (rule.type === 'allow') {
      top = [];
      break;
    }
    if (rule.type === 'runoff') {
      if (!force && (state.round ?? 0) < rule.maxRounds) {
        const next = { ...voteState(vote, (state.round ?? 0) + 1), runoff: top };
        if (electorate(room, { ...poll, state: next }).length) return next;
      }
    } else {
      const ids = rule.type === 'characterBallot' ? choices(state.ballots[rule.characterId]) : rule.candidateIds;
      const priority = ids.filter((id) => top.includes(id));
      if (priority.length) top = rule.type === 'candidatePriority' ? priority.slice(0, 1) : priority;
    }
  }
  state.closed = true;
  state.deadline = undefined;
  state.drafts = undefined;
  if (top.length < 2) state.result = top[0] ?? null;
  else if (vote.tie === 'none') state.result = null;
  else if (vote.tie === 'random' || room.d.mode === 'gmless' || force) state.result = top[Math.floor(Math.random() * top.length)];
  else state.tie = top;
  return state;
}

export function ranked(room: Room, poll: Poll, rank: number) {
  const { state } = poll;
  if (!state.closed || state.result === undefined || rank < 1) return;
  if (rank === 1) return state.result ?? undefined;
  const counts = tally(poll);
  const rest = candidates(room, poll).filter((o) => counts.has(o.id) && o.id !== state.result);
  rest.sort((a, b) => counts.get(b.id)! - counts.get(a.id)!);
  return rest[rank - (state.result ? 2 : 1)]?.id;
}

/** 同じ投票のやり直しでは前回の加算が残らないよう、結果処理だけを差し戻す。 */
export function undoRules(room: Room, state: VoteState) {
  for (const { id, before, after } of state.changes ?? []) {
    if (room.getVar(id) === after) room.setVar(id, before);
  }
  state.changes = undefined;
}

export function applyRules(room: Room, poll: Poll) {
  const { vote, state } = poll;
  const snapshots = new Map<string, VarValue>();
  function set(id: string, value: number) {
    const before = room.getVar(id);
    if (before === undefined) return;
    if (!snapshots.has(id)) snapshots.set(id, before);
    room.setVar(id, value);
  }
  if (vote.resultFlagId) {
    const result = ranked(room, poll, vote.storeRank ?? 1);
    const original = candidates(room, { ...poll, state: { ...state, runoff: undefined } });
    set(vote.resultFlagId, original.findIndex((o) => o.id === result) + 1);
  }
  for (const rule of vote.resultRules ?? []) {
    if (rule.mode === 'ballot' ? !choices(state.ballots[rule.voterId ?? '']).includes(rule.choiceId) : rule.choiceId !== state.result) continue;
    const from = Number(room.getVar(rule.flagId) ?? 0);
    set(rule.flagId, rule.operation === 'set' ? rule.value : from + (rule.operation === 'add' ? rule.value : -rule.value));
  }
  state.changes = [...snapshots].map(([id, before]) => ({ id, before, after: room.getVar(id)! }));
}

export function concealed(room: Room, vote: VoteConfig, viewer?: Member) {
  return viewer?.role !== 'gm' && (vote.resultVisibility === 'hidden' ||
    (vote.ineligibleVisibility === 'hidden' && (!viewer || !allowedVoter(room, vote, viewer))));
}

/** GM用の途中経過以外は、確定前の票・他人の下書き・重み設定を送らない。 */
export function voteView(room: Room, poll: Poll, me: Member): VoteV {
  const { id, state, vote } = poll;
  const gm = me.role === 'gm';
  const key = room.voterKey(me);
  const hidden = !gm && vote.ineligibleVisibility === 'hidden' && !allowedVoter(room, vote, me);
  const visible = gm || (state.closed && state.result !== undefined && !concealed(room, vote, me));
  const showCounts = gm || vote.resultVisibility !== 'winner';
  const showVoters = gm || vote.showVoters;
  const showOptions = !hidden && (!freeInput(poll) || (visible && (showCounts || showVoters)));
  const voters = hidden ? [] : electorate(room, poll);
  const opts = showOptions ? candidates(room, poll, gm ? undefined : me) : [];
  const rows = visible && (showCounts || showVoters) ? opts : undefined;
  const counts = tally(poll);
  const abstained = Object.keys(state.ballots).filter((k) => !choices(state.ballots[k]).length);
  if (visible && state.result && !opts.some((o) => o.id === state.result))
    opts.push({ id: state.result, label: candidates(room, poll).find((o) => o.id === state.result)?.label ?? state.result });
  return {
    id, round: state.round ?? 0, hidden, closed: state.closed,
    question: hidden ? '投票を待っています' : vote.question,
    subtitle: hidden ? undefined : vote.subtitle,
    layout: vote.layout, deadline: state.deadline, free: !hidden && freeInput(poll),
    ...voteLimits(vote), allowAbstain: !hidden && vote.allowAbstain,
    options: opts.map((o) => ({ ...o, disabled: !gm && !!o.charId && vote.allowSelf === false && o.charId === me.charId })),
    canVote: !state.closed && room.d.status === 'playing' && canVote(room, poll, me),
    myVote: Object.hasOwn(state.ballots, key) ? choices(state.ballots[key]) : undefined,
    draft: state.drafts?.[key],
    voted: voters.filter((p) => Object.hasOwn(state.ballots, room.voterKey(p))).map((p) => p.id),
    voterCount: voters.length,
    results: rows?.map((o) => ({
      id: o.id,
      count: showCounts ? counts.get(o.id) ?? 0 : undefined,
      voters: showVoters ? Object.keys(state.ballots).filter((k) => choices(state.ballots[k]).includes(o.id)) : undefined,
    })),
    abstentions: visible && showCounts ? abstained.length : undefined,
    abstained: visible && showVoters ? abstained : undefined,
    result: visible ? state.result : undefined,
    needTieBreak: !hidden && (gm || vote.resultVisibility !== 'hidden') && state.closed && !!state.tie,
    tied: gm ? state.tie : undefined,
  };
}
