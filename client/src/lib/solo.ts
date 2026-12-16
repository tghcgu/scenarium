// 1人用でもオンラインと同じ判定を使う。保存するのは進行データだけ。
import { createRoomData, Room, type RoomData, type RoomHooks } from '../../../core/engine/room';
import { playAction } from '../../../core/engine/commands';
import { buildView, itemView } from '../../../core/engine/view';
import type { ClientAction, FxEvent } from '../../../shared/protocol';
import { findAsset, type Scenario } from '../../../shared/scenario';

export interface SoloSource {
  scenario: Scenario;
  assetUrls: Record<string, string>;
}

interface Save {
  at: number;
  revision?: number;
  state: Omit<RoomData, 'scenario'>;
  endings: string[];
  as?: string;
}

const slot = (id: string) => `nz:solo:${id}`;
export function savedGame(id: string): Save | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(slot(id)) ?? 'null') as Save | null;
    if (saved?.state?.test && saved.state.v === 1 && saved.state.members.some((m) => m.host && m.role === 'gm')) return saved;
  } catch { /* 保存データが壊れている時は新規開始だけ可能 */ }
}

export class SoloSession {
  private room: Room;
  private endings: Set<string>;
  private events: { seq: number; fx: FxEvent }[] = [];
  private version = 0;
  private seq = 0;
  as?: string;
  saveFailed = false;

  constructor(source: SoloSource, resume: boolean) {
    const { scenario: sc, assetUrls } = source;
    const save = savedGame(sc.id);
    this.endings = new Set(save?.endings);
    const hooks: RoomHooks = {
      changed: () => { this.version++; },
      discord: () => {},
      mediaUrl: (_, ref) => {
        if (!ref) return;
        if (/^https?:\/\//.test(ref)) return ref;
        const asset = findAsset(sc.assets, ref);
        return asset ? assetUrls[asset.id] : undefined;
      },
      fx: (room, _to, fx) => {
        const me = room.member(this.as) ?? this.host;
        this.events.push({ seq: ++this.seq, fx: fx.kind === 'item'
          ? { kind: 'popup', title: fx.title, text: fx.text, item: itemView(room, fx.itemId, me) } : fx });
      },
    };
    if (resume && save && save.revision === sc.updatedAt) {
      this.room = new Room({ ...save.state, scenario: sc }, hooks);
      this.as = save.as;
      // タブを閉じていた分はタイマー・トリガー・ウェイトに含めない。
      if (!save.state.pause) this.room.shiftClocks(Math.max(0, Date.now() - save.at));
    } else {
      this.room = new Room(createRoomData(sc, { code: 'SOLO', test: true, mode: sc.meta.gmMode === 'gmless' ? 'gmless' : 'gm', allowGuests: false }), hooks);
      this.room.addMember({ name: 'あなた', host: true, role: 'gm' });
      for (const c of sc.characters.filter((c) => c.playable))
        this.room.addMember({ name: c.name, role: 'player', virtual: true, charId: c.id });
    }
    this.room.online.set(this.host.id, 1);
  }

  private get host() {
    return this.room.d.members.find((m) => m.host)!;
  }

  save() {
    const { scenario, ...state } = this.room.d;
    for (const ph of scenario.phases) if (ph.isEnding && state.visited.includes(ph.id)) this.endings.add(ph.id);
    const save: Save = { at: Date.now(), revision: scenario.updatedAt, state, endings: [...this.endings], as: this.as };
    try {
      localStorage.setItem(slot(scenario.id), JSON.stringify(save));
      this.saveFailed = false;
    } catch {
      this.saveFailed = true;
    }
  }

  run(a?: ClientAction, as?: string) {
    this.as = as;
    const room = this.room;
    const now = Date.now();
    if ((room.nextDue() ?? Infinity) <= now) room.tick(now);
    let data: unknown;
    if (a) {
      if (a.t === 'voice' || a.t === 'gm.discord' || a.t === 'gm.discordLink' || a.t === 'gm.kick') throw new Error('1人用では使えません');
      // 失敗時は、サーバーと同じく途中までの変更を残さない。
      const { scenario, ...state } = room.d;
      const before = structuredClone(state);
      const n = this.events.length;
      try {
        data = playAction(room, this.host, as, a);
      } catch (e) {
        room.d = { ...before, scenario };
        this.events.length = n;
        throw e;
      }
    }
    this.save();
    const view = buildView(room, room.member(as) ?? this.host, { tester: this.host, botReady: false });
    view.room.solo = { endings: room.sc.phases.filter((ph) => ph.isEnding)
      .map((ph) => ({ id: ph.id, name: ph.endingName ?? ph.name, reached: this.endings.has(ph.id) })) };
    return { changed: true, version: this.version, view, data, fx: this.events.splice(0), fxSeq: this.seq };
  }

  due() {
    return this.room.nextDue();
  }
}
