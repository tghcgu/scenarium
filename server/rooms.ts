// 部屋の管理：作成・保存・画面の配信・タイマー
import type { Server, Socket } from 'socket.io';
import type { FxEvent } from '../shared/protocol';
import type { Scenario } from '../shared/scenario';
import { findAsset } from '../shared/scenario';
import { config } from './config';
import type { DiscordLink, InternalFx, RoomData, RoomHooks } from './engine/room';
import { createRoomData, Room } from './engine/room';
import { buildView, itemView } from './engine/view';
import { mediaUrl, scenarioScope } from './media';
import type { RoomStore } from './store';

export interface SockData {
  roomId: string;
  memberId: string;
  viewAs?: string;
}

/** Discord連携（Botが無効なら undefined） */
export interface DiscordBridge {
  ready: boolean;
  inviteUrl?: string;
  onEvent(room: Room, ev: import('./engine/room').DiscordEvent): void;
  gmAction(room: Room, op: 'voice-main' | 'voice-private' | 'mute' | 'unmute' | 'setup' | 'cleanup'): Promise<string>;
  moveSelf(room: Room, memberId: string, target: 'main' | 'private'): Promise<string>;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export class RoomManager {
  readonly rooms = new Map<string, Room>();
  private byCode = new Map<string, Room>();
  private saveTimers = new Map<string, NodeJS.Timeout>();
  private pendingBroadcast = new Set<string>();
  io?: Server;
  bridge?: DiscordBridge;

  constructor(private store: RoomStore) {}

  readonly hooks: RoomHooks = {
    changed: (room) => {
      this.scheduleBroadcast(room);
      this.scheduleSave(room);
    },
    fx: (room, to, fx) => this.sendFx(room, to, fx),
    discord: (room, ev) => {
      try {
        this.bridge?.onEvent(room, ev);
      } catch (e) {
        console.error('[discord] イベント処理でエラー', e);
      }
    },
    mediaUrl: (room, ref) => this.resolveMedia(room.sc, ref),
  };

  resolveMedia(sc: Scenario, ref: string | null | undefined): string | undefined {
    if (!ref) return undefined;
    if (/^https?:\/\//.test(ref)) return ref;
    const a = findAsset(sc.assets, ref);
    return a ? mediaUrl(scenarioScope(sc.id), a.file) : undefined;
  }

  loadAll() {
    for (const d of this.store.loadAll()) {
      if (d.v !== 1) continue;
      this.attach(d);
    }
    console.log(`[room] ${this.rooms.size} 部屋を読み込みました`);
  }

  private attach(d: RoomData): Room {
    const room = new Room(d, this.hooks);
    this.rooms.set(d.id, room);
    this.byCode.set(d.code, room);
    return room;
  }

  private newCode(): string {
    for (;;) {
      let code = '';
      for (let i = 0; i < 6; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      if (!this.byCode.has(code)) return code;
    }
  }

  create(sc: Scenario, opts: { mode: 'gm' | 'gmless'; test?: boolean; allowGuests?: boolean; discord?: DiscordLink }): Room {
    const d = createRoomData(sc, { code: this.newCode(), mode: opts.mode, test: opts.test, allowGuests: opts.allowGuests });
    if (opts.discord) d.discord = opts.discord;
    const room = this.attach(d);
    this.scheduleSave(room);
    return room;
  }

  get(id: string) {
    return this.rooms.get(id);
  }

  getByCode(code: string) {
    return this.byCode.get(String(code ?? '').toUpperCase());
  }

  findByDiscordChannel(guildId: string, channelId: string): Room | undefined {
    let found: Room | undefined;
    for (const r of this.rooms.values()) {
      const dl = r.d.discord;
      if (!dl || dl.guildId !== guildId || r.d.status === 'ended') continue;
      if (dl.channelId === channelId || dl.textChannelId === channelId) {
        if (!found || r.d.createdAt > found.d.createdAt) found = r;
      }
    }
    return found;
  }

  delete(room: Room) {
    this.rooms.delete(room.id);
    this.byCode.delete(room.d.code);
    this.store.delete(room.id);
    if (this.io) this.io.in(`room:${room.id}`).disconnectSockets(true);
  }

  scheduleSave(room: Room) {
    if (this.saveTimers.has(room.id)) return;
    this.saveTimers.set(
      room.id,
      setTimeout(() => {
        this.saveTimers.delete(room.id);
        if (this.rooms.has(room.id)) this.store.save(room.d);
      }, 800),
    );
  }

  flushAll() {
    for (const [id, t] of this.saveTimers) {
      clearTimeout(t);
      const r = this.rooms.get(id);
      if (r) this.store.save(r.d);
    }
    this.saveTimers.clear();
  }

  scheduleBroadcast(room: Room) {
    if (this.pendingBroadcast.has(room.id)) return;
    this.pendingBroadcast.add(room.id);
    setImmediate(() => {
      this.pendingBroadcast.delete(room.id);
      this.broadcast(room);
    });
  }

  private sockets(room: Room): Socket[] {
    if (!this.io) return [];
    const ids = this.io.sockets.adapter.rooms.get(`room:${room.id}`);
    if (!ids) return [];
    return [...ids].map((id) => this.io!.sockets.sockets.get(id)).filter((s): s is Socket => !!s);
  }

  /** ソケットの持ち主と、表示に使うメンバー（テストプレイの視点切替） */
  identities(room: Room, s: Socket) {
    const data = s.data as SockData;
    const self = room.member(data.memberId);
    if (!self) return undefined;
    const tester = room.d.test && self.role === 'gm' ? self : undefined;
    const viewMember = (tester && data.viewAs && room.member(data.viewAs)) || self;
    return { self, tester, viewMember };
  }

  sendView(room: Room, s: Socket) {
    const ids = this.identities(room, s);
    if (!ids) {
      s.emit('fx', { kind: 'kicked' } satisfies FxEvent);
      s.disconnect(true);
      return;
    }
    s.emit('view', buildView(room, ids.viewMember, { tester: ids.tester, publicUrl: config.publicUrl, botReady: !!this.bridge?.ready }));
  }

  broadcast(room: Room) {
    for (const s of this.sockets(room)) this.sendView(room, s);
  }

  private sendFx(room: Room, to: string[] | 'all', fx: InternalFx) {
    for (const s of this.sockets(room)) {
      const ids = this.identities(room, s);
      if (!ids) continue;
      let hit = to === 'all' || to.includes(ids.viewMember.id) || to.includes(ids.self.id);
      // テストプレイ：仮想プレイヤー宛ての通知もテスターに届ける
      if (!hit && ids.tester && to !== 'all') hit = to.some((id) => room.member(id)?.virtual);
      if (!hit) continue;
      if (fx.kind === 'item') {
        const item = itemView(room, fx.itemId, ids.viewMember);
        s.emit('fx', { kind: 'popup', title: fx.title, text: fx.text, item } satisfies FxEvent);
      } else s.emit('fx', fx);
    }
  }

  startTimers() {
    setInterval(() => {
      const now = Date.now();
      for (const r of this.rooms.values()) {
        try {
          r.tick(now);
        } catch (e) {
          console.error('[room] タイマー処理でエラー', e);
        }
      }
    }, 500).unref();
    setInterval(() => this.cleanup(), 30 * 60 * 1000).unref();
  }

  private cleanup() {
    const now = Date.now();
    const DAY = 24 * 60 * 60 * 1000;
    for (const r of [...this.rooms.values()]) {
      const age = now - r.d.updatedAt;
      const limit = r.d.test ? DAY : r.d.status === 'ended' ? 7 * DAY : 14 * DAY;
      if (age > limit && !this.sockets(r).length) {
        console.log(`[room] 古い部屋 ${r.d.code} を削除しました`);
        this.delete(r);
      }
    }
  }
}
