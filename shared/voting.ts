import type { Phase, Scenario, VoteConfig } from './scenario';
import { normalizeName } from './scenario';

type VoteSource = Pick<Scenario, 'phases' | 'votes'>;
export interface VoteRef {
  id: string;
  name: string;
  vote: VoteConfig;
}

/** 既存の「そのフェーズだけの投票」は、今まで通りフェーズIDが結果のキー。 */
export function voteList(sc: VoteSource): VoteRef[] {
  return [
    ...sc.phases.flatMap((p) => p.kind === 'vote' && p.vote ? [{ id: p.id, name: p.vote.title || p.name, vote: p.vote }] : []),
    ...(sc.votes ?? []).map((vote) => ({ id: vote.id, name: vote.title || vote.question, vote })),
  ];
}

export function phaseVotes(sc: VoteSource, phase: Phase): VoteRef[] {
  const ids = [...(phase.vote ? [phase.id] : []), ...(phase.voteIds ?? [])];
  const all = voteList(sc);
  return ids.flatMap((id) => all.filter((v) => v.id === id));
}

export function findVote(sc: VoteSource, ref: string): VoteRef | undefined {
  const all = voteList(sc);
  const key = normalizeName(ref);
  const phase = sc.phases.find((p) => p.kind === 'vote' && (p.id === ref || normalizeName(p.name) === key));
  return all.find((v) => v.id === ref) ?? all.find((v) => normalizeName(v.name) === key)
    ?? (phase && phaseVotes(sc, phase)[0]) ?? all.find((v) => normalizeName(v.vote.question) === key
      || (v.vote.sourceQuestion && normalizeName(v.vote.sourceQuestion) === key));
}

export function voteLimits(vote: VoteConfig) {
  const single = vote.options === 'free' || Object.values(vote.voteWeights ?? {}).some((w) => w !== 1);
  const max = single ? 1 : vote.multiple ?? 1;
  return { min: Math.min(max, vote.minSelections ?? 1), max };
}
