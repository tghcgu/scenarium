// =====================================================================
// 「この人に見せてよい情報だけ」を集めて PlayView を作る
// =====================================================================
import type {
  ChatV,
  ChoiceV,
  ElementV,
  HandoutV,
  HoV,
  ItemV,
  LocationEntryV,
  LocationV,
  LogV,
  PlayView,
  ScreenV,
  ScriptLineV,
  ScriptV,
  VarV,
  VoteV,
} from '../../shared/protocol';
import type { ScreenElement } from '../../shared/scenario';
import type { Member, Room, TextViewer } from './room';

export interface ViewOptions {
  tester?: Member;
  botReady: boolean;
}

function handoutUnlocked(room: Room) {
  return room.d.status !== 'lobby' && room.phase()?.kind !== 'charSelect';
}

export function canSeeItem(room: Room, itemId: string, me: Member): boolean {
  const st = room.d.items[itemId];
  if (!st) return false;
  if (me.role === 'gm' || room.d.revealAll) return true;
  if (st.public) return true;
  if (!me.charId) return false;
  if (st.holder === me.charId) return handoutUnlocked(room);
  return st.shared.includes(me.charId);
}

/** 文を見ている人（GM・観戦者は「このキャラなら」の文も全部見える） */
export function textViewer(me: Member): TextViewer {
  return { charId: me.charId, memberId: me.id, all: me.role !== 'player' };
}

export function itemView(room: Room, itemId: string, me: Member): ItemV | undefined {
  const it = room.sc.items.find((i) => i.id === itemId);
  const st = room.d.items[itemId];
  if (!it || !st) return undefined;
  return {
    id: it.id,
    name: it.name,
    kind: it.kind,
    text: it.text ? room.renderText(it.text, textViewer(me)) : undefined,
    image: room.mediaUrl(it.image),
    holder: st.holder,
    public: st.public,
    mine: !!me.charId && st.holder === me.charId,
    shared: st.shared,
    revealable: it.revealable !== false,
    transferable: it.transferable !== false,
    at: st.at,
  };
}

export function buildView(room: Room, me: Member, opts: ViewOptions): PlayView {
  const d = room.d;
  const sc = d.scenario;
  const ph = room.phase();
  const gmView = me.role === 'gm';
  const seeAll = gmView || d.revealAll;
  const tester = !!opts.tester;
  const control = room.canControl(me) || tester;
  const viewer = room.viewerOf(me);
  const tv = textViewer(me);
  const txt = (s?: string) => (s ? room.renderText(s, tv) : undefined);
  const now = Date.now();
  const url = (ref?: string | null) => room.mediaUrl(ref);
  const unlocked = handoutUnlocked(room);
  const playable = sc.characters.filter((c) => c.playable);

  // HO
  const handouts: HandoutV[] = [];
  for (const c of playable) {
    if (seeAll || (unlocked && me.charId === c.id)) handouts.push({ charId: c.id, handout: txt(c.handout), goals: txt(c.goals) });
  }

  // あとから配るHO（GMには配る前の物も見える）
  const hos: HoV[] = [];
  for (const ho of sc.handouts ?? []) {
    const given = !!d.hos?.[ho.id];
    if (!(seeAll || (given && room.hoVisible(ho.id, tv)))) continue;
    hos.push({ id: ho.id, name: ho.name, text: txt(ho.text) ?? '', charId: ho.char, given });
  }

  // 情報・アイテム
  const items: ItemV[] = [];
  for (const it of sc.items) {
    if (!canSeeItem(room, it.id, me)) continue;
    const v = itemView(room, it.id, me);
    if (v) items.push(v);
  }

  // 台本
  let script: ScriptV | undefined;
  if (ph?.kind === 'script' && d.script) {
    const s = d.script;
    const prog = room.program(ph);
    const lines: ScriptLineV[] = s.shown.map((ip, n) => {
      const op = prog.ops[ip];
      if (op.k === 'say') {
        const ch = room.character(op.char);
        return { n, kind: 'say', name: op.name, charId: op.char, color: ch?.color, text: txt(op.text) ?? '' };
      }
      if (op.k === 'heading') return { n, kind: 'heading', text: txt(op.text) ?? '' };
      if (op.k === 'stop') return { n, kind: 'stop', mode: op.mode, text: txt(op.text) ?? '' };
      if (op.k === 'narr') return { n, kind: 'narr', text: txt(op.text) ?? '' };
      return { n, kind: 'narr', text: '' };
    });
    const reader = room.currentReader();
    let myTurn = false;
    if (reader) myTurn = reader.memberId ? reader.memberId === me.id : !!reader.gm && gmView;
    let choice: ChoiceV | undefined;
    const cop = room.choiceOp();
    if (cop && s.choice) {
      const who = cop.who;
      const label =
        who.mode === 'anyone'
          ? '誰でも（早い者勝ち）'
          : who.mode === 'gm'
            ? 'GM'
            : who.mode === 'vote'
              ? '全員の多数決'
              : `${room.charName(who.char)}`;
      const votes = Object.values(s.choice.votes);
      choice = {
        prompt: txt(cop.prompt),
        options: cop.options.map((o, i) => ({
          index: i,
          label: txt(o.label) ?? '',
          votes: who.mode === 'vote' ? votes.filter((v) => v === i).length : undefined,
        })),
        who: { mode: who.mode, charId: who.mode === 'char' ? who.char : undefined, label },
        canChoose: d.status === 'playing' && (tester || room.canChoose(me)),
        myVote: who.mode === 'vote' ? s.choice.votes[room.voterKey(me)] : undefined,
        voted: who.mode === 'vote' ? votes.length : undefined,
        voterCount: who.mode === 'vote' ? room.activePlayers().length : undefined,
      };
    }
    script = {
      lines,
      pageStart: s.pageStart,
      done: s.done,
      bg: url(s.bg ?? d.screenBg ?? ph.screen?.background),
      sprites: s.sprites.map((sp) => ({ charId: sp.char, image: url(sp.asset ?? room.character(sp.char)?.portrait), pos: sp.pos })),
      talk: s.talk?.length ? s.talk : undefined,
      images: s.images?.length
        ? s.images
            .map((im) => ({ url: url(im.asset) ?? '', x: im.x ?? 50, y: im.y ?? 40, scale: im.scale ?? 40 }))
            .filter((im) => im.url)
        : undefined,
      still: s.still ? (() => { const u = url(s.still!.asset); return u ? { url: u, fade: s.still!.fade } : undefined; })() : undefined,
      full: s.full ? url(s.full) : undefined,
      waitUntil: s.waitUntil && s.waitUntil > now ? s.waitUntil : undefined,
      reader: reader ? { ...reader } : undefined,
      step: s.shown.length,
      canBack: d.status === 'playing' && (tester ? !!s.back?.length : room.canGoBack(me)),
      myTurn,
      canAdvance: !s.done && !s.choice && d.status === 'playing' && (tester || room.canAdvanceLine(me)),
      choice,
    };
  }

  // 画面の要素を、この人に見せてよい形にする（フェーズ・場所の画面と、共通の画面で使う）
  const toElements = (key: string, list: ScreenElement[]): ElementV[] => {
    const elements: ElementV[] = [];
    for (const el of list) {
      const visible = gmView || room.elementVisible(el, viewer);
      if (!visible) continue;
      const strict = room.elementVisible(el, viewer, true);
      const st = room.elementState(key, el, viewer);
      const enabled = room.elementEnabled(el, viewer);
      let item: ElementV['item'];
      if (el.item) {
        const it = sc.items.find((i) => i.id === el.item);
        if (it) {
          const vis = canSeeItem(room, it.id, me);
          item = { id: it.id, name: vis ? it.name : '？？？', image: vis ? url(it.image) : undefined, kind: it.kind, visible: vis };
        }
      }
      const costVar = el.cost ? sc.variables.find((v) => v.id === el.cost!.var) : undefined;
      elements.push({
        id: el.id,
        type: el.type,
        sys: el.sys,
        x: el.x,
        y: el.y,
        w: el.w,
        h: el.h,
        label: txt(el.label),
        sub: txt(el.sub),
        image: url(el.asset ?? (el.type === 'character' ? room.character(el.character)?.portrait : undefined)),
        style: el.style,
        item,
        charId: el.character,
        clickable: room.isClickable(el) && me.role !== 'spectator' && d.status === 'playing',
        disabled: !enabled || st.done,
        done: st.done,
        cost: el.cost && el.cost.amount > 0 ? { name: costVar?.name ?? 'ポイント', amount: el.cost.amount } : undefined,
        hiddenFromMe: gmView && !strict ? true : undefined,
        remaining: st.remaining,
      });
    }
    return elements;
  };

  // 画面（ボタンなど）。探索フェーズなら今いる場所の画面
  let screen: ScreenV | undefined;
  const sf = room.screenFor(viewer);
  if (sf && (sf.screen.elements.length || sf.screen.background || sf.location)) {
    const elements = toElements(sf.key, sf.screen.elements);
    screen = { bg: url(sf.location ? sf.screen.background : (d.screenBg ?? sf.screen.background)), elements };
  } else if (ph && d.screenBg) {
    screen = { bg: url(d.screenBg), elements: [] };
  }

  // 場所（探索フェーズ）
  let location: LocationV | undefined;
  let locations: LocationEntryV[] | undefined;
  if (ph?.kind === 'explore') {
    const cur = sf?.location;
    if (cur) location = { id: cur.id, name: cur.name, description: txt(cur.description) };
    const showOthers = gmView || ph.explore?.showOthers !== false;
    const list = gmView ? room.allowedLocations(ph) : room.movableLocations(me);
    locations = list.map((l) => ({
      id: l.id,
      name: l.name,
      here: cur?.id === l.id,
      voice: !!d.discord?.locVoice?.[l.id],
      occupants: showOthers
        ? d.members
            .filter((m) => m.role === 'player' && room.locationOf(m)?.id === l.id)
            .map((m) => ({ memberId: m.id, name: room.displayName(m), charId: m.charId, avatar: m.avatar }))
        : undefined,
    }));
  }

  // 投票
  let vote: VoteV | undefined;
  if (ph?.kind === 'vote' && ph.vote) {
    const v = d.votes[ph.id] ?? { ballots: {}, closed: false };
    const opts2 = room.voteOptions(ph);
    const voters = room.activePlayers();
    const showResults = v.closed || gmView;
    vote = {
      question: txt(ph.vote.question) ?? '',
      options: opts2,
      myVote: v.ballots[room.voterKey(me)],
      canVote: !v.closed && me.role === 'player' && (!room.hasPlayableChars() || !!me.charId) && d.status === 'playing',
      voted: voters.filter((p) => v.ballots[room.voterKey(p)]).map((p) => p.id),
      voterCount: voters.length,
      closed: v.closed,
      results: showResults
        ? opts2.map((o) => ({
            id: o.id,
            count: Object.values(v.ballots).filter((b) => b === o.id).length,
            voters:
              ph.vote!.showVoters || gmView
                ? Object.entries(v.ballots)
                    .filter(([, b]) => b === o.id)
                    .map(([k]) => k)
                : undefined,
          }))
        : undefined,
      result: v.result,
      needTieBreak: v.closed && v.result === undefined,
    };
  }

  // 準備完了・進める
  const active = room.activePlayers();
  const meActive = active.some((p) => p.id === me.id);
  const readyEnabled =
    d.status === 'playing' &&
    !!ph &&
    meActive &&
    room.isComplete(ph) &&
    !(ph.kind === 'script' && !d.script?.done) &&
    // 準備完了で進むフェーズ（GMありでGMが進めるフェーズも、GMの目安として）の時だけ
    (room.effAdvance(ph) === 'ready' || (d.mode === 'gm' && ph.advance === 'gm'));
  let canAdvance = false;
  let advanceLabel: string | undefined;
  if (d.status === 'playing' && ph) {
    if (ph.kind === 'script' && d.script && !d.script.done) {
      canAdvance = !!script?.canAdvance;
      advanceLabel = '次へ';
    } else if (me.role === 'gm') {
      // 次のフェーズへ進められるのはGMだけ（テストプレイでキャラの視点にしている時は出さない）
      canAdvance = true;
      advanceLabel = '次のフェーズへ';
    }
  }

  const chat: ChatV[] = d.chat
    .filter((c) => !c.to || c.from === me.id || c.to.includes(me.id))
    .slice(-200)
    .map((c) => ({ id: c.id, ts: c.ts, from: c.from, to: c.to, text: c.text, kind: c.kind }));
  const log: LogV[] = d.log
    .filter((l) => (l.gmOnly ? gmView || (l.to?.includes(me.id) ?? false) : !l.to || l.to.includes(me.id) || gmView))
    .slice(-200)
    .map((l) => ({ id: l.id, ts: l.ts, text: l.text }));

  let gm: PlayView['gm'];
  if (gmView) {
    const vars: VarV[] = sc.variables.map((v) => ({
      id: v.id,
      name: v.name,
      type: v.type,
      perCharacter: !!v.perCharacter,
      value: v.perCharacter ? undefined : room.getVar(v.id),
      values: v.perCharacter ? Object.fromEntries(playable.map((c) => [c.id, room.getVar(v.id, c.id) ?? v.initial])) : undefined,
    }));
    const fired = d.fired ?? [];
    gm = {
      guide: txt(ph?.guide),
      vars,
      items: sc.items.map((it) => itemView(room, it.id, me)).filter((x): x is ItemV => !!x),
      triggers: (ph?.triggers ?? []).map((t) => ({ id: t.id, name: t.name, when: t.when, seconds: t.seconds, fired: fired.includes(t.id) })),
      hos: (sc.handouts ?? []).map((h) => ({ id: h.id, name: h.name, to: d.hos?.[h.id] ?? null })),
    };
  }

  const bgmUrl = d.bgm ? url(d.bgm) : undefined;

  return {
    serverTime: Date.now(),
    room: {
      id: d.id,
      code: d.code,
      status: d.status,
      mode: d.mode,
      test: d.test,
      title: sc.meta.title,
      shortTitle: sc.meta.shortTitle,
      hashtag: sc.meta.hashtag,
      description: txt(sc.meta.description),
      cover: url(sc.meta.cover),
      titleBg: url(sc.look.titleBg ?? sc.meta.cover),
      accent: sc.look.accent,
      font: sc.look.font,
      textWindow: sc.look.textWindow,
      textSpeed: sc.look.textSpeed,
      playersMin: sc.meta.playersMin,
      playersMax: sc.meta.playersMax,
      revealAll: d.revealAll,
      allowGuests: d.allowGuests,
      endingName: room.endingName(),
      startedAt: d.startedAt,
      endedAt: d.endedAt,
      discord: d.discord
        ? {
            linked: true,
            guildName: d.discord.guildName,
            channels: !!d.discord.categoryId,
            botReady: opts.botReady,
            mainVoiceUrl: d.discord.mainVoiceId ? `https://discord.com/channels/${d.discord.guildId}/${d.discord.mainVoiceId}` : undefined,
            locVoice: !!Object.keys(d.discord.locVoice ?? {}).length,
          }
        : opts.botReady
          ? { linked: false, channels: false, botReady: true }
          : undefined,
    },
    me: {
      memberId: me.id,
      name: me.name,
      role: me.role,
      charId: me.charId,
      host: me.host,
      gm: gmView,
      control,
      notes: me.notes,
      vars: sc.variables
        .filter((v) => v.visible)
        .map((v) => ({ name: v.name, value: room.getVar(v.id, me.charId) }))
        .filter((v): v is { name: string; value: string | number | boolean } => v.value !== undefined),
    },
    test: opts.tester
      ? {
          viewAs: me.id,
          options: [
            { memberId: opts.tester.id, label: 'GM（あなた）' },
            ...d.members.filter((m) => m.virtual).map((m) => ({ memberId: m.id, label: m.charId ? room.charName(m.charId) : m.name })),
          ],
        }
      : undefined,
    members: d.members.map((m) => ({
      id: m.id,
      name: m.name,
      avatar: m.avatar,
      role: m.role,
      charId: m.charId,
      online: m.virtual ? true : room.isOnline(m.id),
      ready: m.ready,
      host: m.host,
      discord: !!m.discordId,
      virtual: m.virtual,
    })),
    characters: sc.characters.map((c) => ({
      id: c.id,
      name: c.name,
      kana: c.kana,
      color: c.color,
      portrait: url(c.portrait),
      profile: txt(c.profile),
      playable: c.playable,
      memberId: room.memberOfChar(c.id)?.id,
    })),
    handouts,
    hos,
    items,
    phase: ph
      ? {
          id: ph.id,
          index: d.phaseIndex,
          name: ph.name,
          kind: ph.kind,
          body: ph.kind === 'script' ? undefined : txt(ph.body),
          advance: room.effAdvance(ph),
          isEnding: !!ph.isEnding,
          endingName: ph.endingName,
          complete: room.isComplete(ph),
        }
      : undefined,
    phases: gmView || tester ? sc.phases.map((p, index) => ({ id: p.id, name: p.name, kind: p.kind, index })) : undefined,
    script,
    screen,
    hud: toElements('hud', room.hudScreen().elements),
    location,
    locations,
    moveMenu: ph?.kind === 'explore' ? ph.explore?.menu === true : undefined,
    vote,
    timer: { ...d.timer },
    ready: { enabled: readyEnabled, mine: me.ready, count: active.filter((p) => p.ready).length, total: active.length },
    canAdvance,
    advanceLabel,
    bgm: d.bgm && bgmUrl ? { id: d.bgm, url: bgmUrl } : null,
    chat,
    log,
    gm,
  };
}
