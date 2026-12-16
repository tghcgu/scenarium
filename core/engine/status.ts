import type { Character, CharacterStatus } from '../../shared/scenario';
import type { ElementV, ItemV, LocationEntryV } from '../../shared/protocol';
import type { Room } from './room';

// 既に閲覧できる資料と入室者一覧を使う。非公開カードは枚数も送らない。
export function statusView(
  room: Room, options: CharacterStatus, cast: Map<string,Character>, items: ItemV[],
  locations: LocationEntryV[] | undefined, gm: boolean,
): ElementV['status'] {
  if (room.d.status === 'lobby') return;
  const phase = room.phase();
  const variables = room.sc.variables.filter(v =>
    v.perCharacter && v.type !== 'text' && options.variableIds?.includes(v.id));
  const taken = options.cards === 'takeOut'
    ? new Set(room.sc.items.filter(it => it.takeOut).map(it => it.id)) : undefined;
  const cards = items.filter(it => {
    if (!gm && !it.public && !it.mine) return false;
    switch (options.cards) {
      case 'all': return true;
      case 'takeOut': return taken?.has(it.id);
      case 'tab': return !!options.tab && it.tab === options.tab;
      default: return false;
    }
  });
  const meeting = new Set(locations?.filter(loc => options.meetingLocations?.includes(loc.id))
    .flatMap(loc => loc.occupants?.map(m => m.charId) ?? []));
  const rows: NonNullable<ElementV['status']>['rows'] = [];
  for (const c of cast.values()) {
    if (!c.playable || (options.characters?.length && !options.characters.includes(c.id))) continue;
    const presenting = phase?.sceneMark === 'present' && phase.skipIfUnassigned === c.id;
    const values = variables.flatMap(v => {
      const value = room.getVar(v.id,c.id);
      return typeof value === 'boolean' || typeof value === 'number' ? [{name:v.name,value}] : [];
    });
    rows.push({
      id:c.id, name:c.name, face:room.mediaUrl(c.face ?? c.portrait),
      mark: !room.memberOfChar(c.id) ? '未配役' : room.d.status !== 'playing' ? undefined
        : presenting ? '推理発表中' : meeting.has(c.id) ? '密談中' : undefined,
      values,
      cards: cards.filter(it => gm || it.public ? room.ownsItem(it.id,c.id) : it.holder === c.id)
        .map(({id,name}) => ({id,name})),
    });
  }
  return {vertical:options.vertical,rows};
}
