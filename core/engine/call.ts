// サイトの中の通話で「いま誰と話せるか」を決める。音声は扱わず、居場所だけを計算する。
import { locationVoiceGroups } from '../../shared/scenario';
import type { CallKind, CallOp, CallV, GmCallV } from '../../shared/protocol';
import { type DiscordEvent, GameError, type Member, type Room } from './room';

export interface CallState {
  /** 指示で決まった居場所（main=全体 / char=自分の個室 / ほかはグループのキー）。無い人は、今の画面に合わせる */
  at: Record<string, string>;
  muted?: boolean;
}

export interface CallGroup {
  key: string;
  kind: CallKind;
  name: string;
}

const MAIN: CallGroup = { key: 'main', kind: 'main', name: '全体' };

/** 「通話をまとめる」が同じ場所は1つのグループ。通話を分けない場所には無い */
function placeGroup(room: Room, location?: string): CallGroup | undefined {
  const g = location && locationVoiceGroups(room.locations()).find((x) => x.locationIds.includes(location));
  return g ? { key: `loc:${g.locationIds[0]}`, kind: 'place', name: g.name } : undefined;
}

function privateGroup(room: Room, charId?: string): CallGroup | undefined {
  return room.character(charId) && { key: `char:${charId}`, kind: 'private', name: room.charName(charId) };
}

function talkGroup(room: Room, id?: string): CallGroup | undefined {
  const g = room.d.readings?.find((x) => x.id === id);
  return g && { key: `read:${g.id}`, kind: 'talk', name: g.name };
}

function groupByKey(room: Room, key: string): CallGroup | undefined {
  const at = key.indexOf(':');
  const id = key.slice(at + 1);
  if (key === 'main') return MAIN;
  if (key.startsWith('loc:')) return placeGroup(room, id);
  if (key.startsWith('char:')) return privateGroup(room, id);
  if (key.startsWith('read:')) return talkGroup(room, id);
}

/** その人が今いる通話のグループ。同じ key の人どうしだけが話せる */
export function callGroup(room: Room, m: Member): CallGroup {
  const { d } = room;
  // 停止中は体調などを伝えられるように、全員を全体に集める。
  if (d.status !== 'playing' || d.pause || m.role === 'spectator') return MAIN;
  const fixed = d.call?.at[m.id];
  const group = fixed === 'char' ? privateGroup(room, m.charId) : fixed && groupByKey(room, fixed);
  if (group) return group;
  if (room.phase()?.kind === 'explore') return placeGroup(room, room.locationOf(m)?.id) ?? MAIN;
  if (d.readings) {
    // 会話が分かれる場面では、同じ台本を読む人どうしだけ
    const id = m.role === 'gm' ? (d.readingFocus?.[m.id] ?? d.readings[0]?.id) : d.readings.find((g) => g.members.includes(m.id))?.id;
    return talkGroup(room, id) ?? MAIN;
  }
  return MAIN;
}

function callMuted(room: Room, m: Member) {
  return !!room.d.call?.muted && m.role === 'player' && room.d.status === 'playing' && !room.d.pause;
}

function gather(room: Room, mode: 'main' | 'private') {
  const { at } = room.d.call!;
  for (const m of room.d.members) {
    if (mode === 'main') at[m.id] = 'main';
    else if (m.role === 'player' && m.charId) at[m.id] = 'char';
  }
}

/** フェーズ・場所・台本の指示に合わせて居場所を変える */
export function callEvent(room: Room, ev: DiscordEvent) {
  const { call } = room.d;
  if (!call) return;
  switch (ev.type) {
    case 'phase': {
      const { kind, discord, readingGroups } = ev.phase;
      // 個室だけは「そのまま」の間続ける。場所や会話で分かれるフェーズでは、新しい分け方に従う。
      const split = kind === 'explore' || !!readingGroups?.length;
      for (const [id, key] of Object.entries(call.at)) if (split || key !== 'char') delete call.at[id];
      if (discord?.voice && discord.voice !== 'keep') gather(room, discord.voice);
      if (discord?.mute && discord.mute !== 'keep') call.muted = discord.mute === 'all';
      return;
    }
    case 'voice':
      return gather(room, ev.mode);
    case 'mute':
      call.muted = ev.on;
      return;
    case 'moved': {
      const explore = room.phase()?.kind === 'explore';
      // フェーズの最初の配置では、そのフェーズの「全体へ・個室へ」を優先する。
      if (explore && ev.placed) return;
      for (const mv of ev.moves) {
        if (!explore && placeGroup(room, mv.location)) call.at[mv.memberId] = `loc:${mv.location}`;
        else delete call.at[mv.memberId];
      }
      return;
    }
    case 'ended':
      room.d.call = { at: {} };
  }
}

/** 進行役の操作 */
export function gmCall(room: Room, by: Member, op: CallOp): string {
  if (!room.canControl(by)) throw new GameError('進行役だけが操作できます');
  if (room.d.test) throw new GameError('テストプレイでは通話を使いません');
  room.changed();
  if (op === 'discord') {
    room.d.call = undefined;
    return '通話をDiscordに切り替えました';
  }
  if (op === 'site') {
    room.d.call ??= { at: {} };
    return '通話をこのサイトに切り替えました。Discordのボイスに入っている人は、抜けてもらってください';
  }
  const { call } = room.d;
  if (!call) throw new GameError('この部屋の通話はDiscordです');
  if (op === 'mute' || op === 'unmute') {
    call.muted = op === 'mute';
    return call.muted ? 'プレイヤー全員をミュートしました' : 'ミュートを解除しました';
  }
  call.at = {};
  if (op === 'auto') return '今の場面と場所に合わせました';
  gather(room, op);
  return op === 'main' ? '全員を全体に集めました' : 'キャラ別の個室に分けました';
}

/** GM：聞く（話す）グループを選ぶ。null は自分の画面に合わせる */
export function listenTo(room: Room, by: Member, key: string | null) {
  if (!room.isGm(by) || !room.d.call) throw new GameError('GMだけが選べます');
  if (key === null) delete room.d.call.at[by.id];
  else if (groupByKey(room, key)) room.d.call.at[by.id] = key;
  else throw new GameError('その通話はもうありません');
  room.changed();
}

/** 本人に送る分。ほかの所にいる人は「ここにはいない」ことだけを伝え、居場所は送らない */
export function callView(room: Room, me: Member): CallV | undefined {
  if (!room.d.call || !room.member(me.id)) return;
  const { key, kind, name } = callGroup(room, me);
  const members: CallV['members'] = [];
  for (const m of room.d.members) {
    const peer = room.callPeers.get(m.id);
    if (peer) members.push({ id: m.id, peer, here: callGroup(room, m).key === key });
  }
  return { kind, name, muted: callMuted(room, me), members };
}

export function gmCallView(room: Room, me: Member): GmCallV | undefined {
  const { call } = room.d;
  if (!call) return;
  const groups = new Map<string, GmCallV['groups'][number]>([[MAIN.key, { ...MAIN, members: [] }]]);
  for (const m of room.d.members) {
    const g = callGroup(room, m);
    if (!groups.has(g.key)) groups.set(g.key, { ...g, members: [] });
    groups.get(g.key)!.members.push(m.id);
  }
  return { at: call.at[me.id] ? callGroup(room, me).key : null, muted: !!call.muted, groups: [...groups.values()] };
}
