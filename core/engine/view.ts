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
  PhaseV,
  PlayView,
  ScreenV,
  ScriptLineV,
  ScriptV,
  VarV,
} from '../../shared/protocol';
import type { Screen, ScreenElement } from '../../shared/scenario';
import { callView, gmCallView } from './call';
import { canDeal, deckRules, deckView } from './decks';
import { statusView } from './status';
import { currentPoll, voteView } from './votes';
import { documentChoices } from '../../shared/documents';
import type { Member, Room, TextViewer } from './room';
import { findAsset, locationVoiceGroups, SCENE_MARKS } from '../../shared/scenario';

export interface ViewOptions {
  tester?: Member;
  perspective?: string;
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
  if (room.ownsItem(itemId, me.charId)) return handoutUnlocked(room);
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
  const mine = room.ownsItem(itemId, me.charId);
  const gm = me.role === 'gm';
  return {
    id: it.id,
    name: it.name,
    kind: it.kind,
    text: it.text ? room.renderText(it.text, textViewer(me)) : undefined,
    image: room.mediaUrl(it.image),
    holder: gm ? st.holder : mine ? me.charId! : null,
    holders: gm ? st.holders : undefined,
    public: st.public,
    mine,
    shared: gm || mine ? st.shared : st.shared.filter((id) => id === me.charId),
    revealable: it.revealable !== false,
    showable: it.showable !== false,
    tab: it.tab,
    actions: room.cardActions(itemId, me).map(({ id, label, hotspot }) => ({
      id, label: room.renderText(label, textViewer(me)),
      hotspot: hotspot && {
        x: hotspot.x, y: hotspot.y, width: hotspot.width, height: hotspot.height, priority: hotspot.priority,
        presentationMode: hotspot.presentationMode, image: room.mediaUrl(hotspot.imageId),
      },
    })),
    transferable: it.transferable !== false,
    at: st.at,
  };
}

export function buildView(room: Room, me: Member, opts: ViewOptions): PlayView {
  // 感想戦は文の視点だけを切り替える。本人の役割、個人メモ、操作権限は変えない。
  const canReview = me.role === 'gm' || (room.d.status === 'ended' && room.d.revealAll);
  const target = canReview && !opts.tester && opts.perspective ? room.member(opts.perspective) : undefined;
  const reader = target?.role === 'player' ? target : me;
  return room.withReadingFor(reader, () => playerView(room, me, opts, reader));
}

function playerView(room: Room, me: Member, opts: ViewOptions, reader: Member): PlayView {
  const d = room.d;
  const sc = d.scenario;
  const ph = room.phase();
  const gmView = me.role === 'gm';
  const seeAll = gmView || d.revealAll;
  const tester = !!opts.tester;
  const control = room.canControl(me) || tester;
  const viewer = room.viewerOf(me);
  const tv = textViewer(reader);
  const txt = (s?: string) => (s ? room.renderText(s, tv) : undefined);
  const now = Date.now();
  const url = (ref?: string | null) => room.mediaUrl(ref);
  const unlocked = handoutUnlocked(room);
  const playable = sc.characters.filter((c) => c.playable);
  const cast = new Map(sc.characters.map((c) => [c.id, room.appearance(c.id)!]));

  // HO
  const handouts: HandoutV[] = [];
  for (const c of playable) {
    if (seeAll || (unlocked && me.charId === c.id)) handouts.push({
      charId: c.id, handout: txt(c.handout), goals: txt(c.goals),
      missions: c.missions?.map((m) => ({
        id: m.id, title: txt(m.title) ?? '', description: txt(m.description), score: m.score,
        achieved: gmView || d.status === 'ended' ? room.evalCond(m.condition, { actorChar: c.id, actorMember: room.memberOfChar(c.id)?.id }) : undefined,
      })),
    });
  }

  const round = d.gameRound;
  const game = ph?.game;
  const gamePlayable = round && !round.closed && !d.gate && d.status === 'playing' &&
    me.role === 'player' && round.players.includes(me.id) && !round.finished.includes(me.id);
  // あとから配るHO（GMには配る前の物も見える）
  const hos: HoV[] = [];
  for (const ho of sc.handouts ?? []) {
    const given = !!d.hos?.[ho.id];
    if (!(seeAll || (given && (unlocked || d.hos?.[ho.id] === 'all') && room.hoVisible(ho.id, tv)))) continue;
    hos.push({ id: ho.id, name: ho.name, text: txt(ho.text) ?? '', charId: ho.char, given, pdf: url(ho.pdf), background: url(ho.background) });
  }

  // 情報・アイテム
  const items: ItemV[] = [];
  for (const it of sc.items) {
    if (!canSeeItem(room, it.id, me)) continue;
    const v = itemView(room, it.id, reader);
    if (v) items.push(v);
  }

  // この場面の閲覧許可のみ。所持・配布は変えず、他のPCのページは参照や素材URLも返さない。
  const docs = ph?.kind === 'handout' && ph.documents && !d.pause && !d.gate ? ph.documents : undefined;
  let documents: PhaseV['documents'];
  if (docs) {
    documents = {
      pages: [], showOwn: docs.showOwn !== false, showReady: docs.showReady !== false,
      showFaces: !!docs.showFaces, paper: url(docs.paper), inset: docs.inset,
    };
    for (const page of docs.pages) {
      const charId = page.kind === 'common' ? undefined : page.character;
      if (page.kind !== 'common' && !(seeAll || (reader.role === 'player' && reader.charId === charId))) continue;
      const source = documentChoices(sc,page).find(s => s.id === page.ref);
      if (!source) continue;
      const docViewer: TextViewer = charId
        ? { charId, memberId: room.memberOfChar(charId)?.id }
        : { ...tv, all: gmView && me === reader };
      documents.pages.push({
        charId, name: room.renderText(source.name,docViewer), text: room.renderText(source.text ?? '',docViewer),
        image: url(source.image ?? source.background), pdf: url(source.pdf),
      });
    }
  }

  // 台本
  let script: ScriptV | undefined;
  if (ph?.kind === 'script' && d.script) {
    const s = d.script;
    const prog = room.program(ph);
    const lines: ScriptLineV[] = s.shown.map((ip, n) => {
      const op = prog.ops[ip];
      if (op.k === 'say') {
        const ch = op.char ? cast.get(op.char) : undefined;
        return { n, kind: 'say', name: ch?.name ?? op.name, charId: op.char, color: ch?.color, text: txt(op.text) ?? '' };
      }
      if (op.k === 'heading') return { n, kind: 'heading', text: txt(op.text) ?? '' };
      if (op.k === 'stop') {
        const asset = op.mode === 'video' ? findAsset(sc.assets, op.asset) : undefined;
        const src = asset?.kind === 'video' ? url(asset.id) : undefined;
        return { n, kind: 'stop', mode: op.mode, text: txt(op.text) ?? '',
          video: src ? { url: src, volume: asset?.volume, allowSkip: asset?.allowSkip } : undefined };
      }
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
        voterCount: who.mode === 'vote' ? room.readingPlayers().length : undefined,
      };
    }
    script = {
      cursor: s.cursor,
      groupId: s.groupId,
      groupName: room.currentReading()?.name,
      lines,
      pageStart: s.pageStart,
      done: s.done,
      bg: url(s.bg ?? d.screenBg ?? ph.screen?.background),
      sprites: s.sprites.map((sp) => {
        const c = cast.get(sp.char);
        const image = sp.asset ?? (lines.at(-1)?.charId === sp.char ? c?.speakingImage : c?.idleImage) ?? c?.portrait;
        return { charId: sp.char, image: url(image), pos: sp.pos, standing: c?.standing };
      }),
      talk: s.talk?.length ? s.talk : undefined,
      images: s.images?.length
        ? s.images
            .map((im) => ({ url: url(im.asset) ?? '', x: im.x ?? 50, y: im.y ?? 40, scale: im.scale ?? 40 }))
            .filter((im) => im.url)
        : undefined,
      still: s.still ? (() => { const u = url(s.still!.asset); return u ? { url: u, fade: s.still!.fade } : undefined; })() : undefined,
      full: s.full ? url(s.full) : undefined,
      waitUntil: s.waitUntil && s.waitUntil > now ? s.waitUntil : undefined,
      reader: reader ? { ...reader, name: reader.charId ? cast.get(reader.charId)?.name ?? reader.name : reader.name } : undefined,
      step: s.shown.length,
      canBack: d.status === 'playing' && (tester ? !!s.back?.length : room.canGoBack(me)),
      myTurn,
      canAdvance: !s.done && !s.choice && !s.voteId && d.status === 'playing' && (tester || room.canAdvanceLine(me)),
      choice,
    };
  }

  const sf = room.screenFor(viewer);
  // 場所（探索フェーズ）
  let location: LocationV | undefined;
  let locations: LocationEntryV[] | undefined;
  if (ph?.kind === 'explore') {
    const cur = sf?.location;
    if (cur) location = { id: cur.id, name: cur.name, description: txt(cur.description) };
    const showOthers = gmView || ph.explore?.showOthers !== false;
    const list = gmView ? room.allowedLocations(ph) : room.movableLocations(me);
    const voices = d.call && new Set(locationVoiceGroups(room.locations()).flatMap((g) => g.locationIds));
    locations = list.map((l) => ({
      id: l.id,
      name: l.name,
      capacity: l.capacity,
      full: room.locationFull(me, l),
      here: cur?.id === l.id,
      voice: voices ? voices.has(l.id) : !!d.discord?.locVoice?.[l.id],
      occupants: showOthers
        ? d.members
            .filter((m) => m.role === 'player' && room.locationOf(m)?.id === l.id)
            .map((m) => ({ memberId: m.id, name: room.displayName(m), charId: m.charId, avatar: m.avatar }))
        : undefined,
    }));
  }

  // 画面の要素を、この人に見せてよい形にする（フェーズ・場所の画面と、共通の画面で使う）
  const milestones = (el: ScreenElement): ElementV['milestones'] => {
    if (el.sys !== 'progress' || !el.milestones || d.status === 'lobby') return;
    const labels = new Map(el.milestones.map(m => [m.phase, m.label.trim()]));
    const done = new Set(d.visited);
    return sc.phases.filter(p => labels.get(p.id)).map(p => ({
      label: labels.get(p.id)!,
      state: ph?.id === p.id && d.status === 'playing' ? 'current' : done.has(p.id) ? 'done' : 'pending',
    }));
  };
  const toElements = (key: string, list: ScreenElement[], board?: Screen): ElementV[] => {
    const elements: ElementV[] = [];
    for (const el of list) {
      const visible = room.elementVisible(el, viewer, false, key);
      if (!visible) continue;
      const strict = room.elementVisible(el, viewer, true, key);
      const st = room.elementState(key, el, viewer);
      const rules = deckRules(el);
      const enabled = canDeal(room,el) || room.elementEnabled(el, viewer);
      const deck = rules && enabled && !st.done ? deckView(room,key,el,me) : undefined;
      let item: ElementV['item'];
      let help: string | undefined;
      if (el.item) {
        const it = sc.items.find((i) => i.id === el.item);
        if (it) {
          const vis = canSeeItem(room, it.id, me);
          item = { id: it.id, name: vis ? it.name : '？？？', image: url(vis ? it.image : it.frontImage), kind: it.kind, visible: vis, hoverImage: it.hoverImage };
          help = txt(vis ? it.helpRevealed : it.helpHidden);
        }
      }
      const inspect = !rules && !st.done && enabled && room.isClickable(el) ? room.inspectCost(el, me) : undefined;
      const card = inspect?.card;
      const charge = inspect?.costs.entries().next().value;
      const costVar = charge ? sc.variables.find((v) => v.id === charge[0]) : undefined;
      const confirmation = !inspect?.reason && card?.confirmMessage ? txt(card.confirmMessage) || '調べますか？' : undefined;
      const character = el.type === 'character' && el.character ? cast.get(el.character) : undefined;
      // 見えているカードの位置は観戦者にも共有し、操作権限は本人ごとに判定する。
      const point = board?.moveCards ? room.cardPosition(key,el) : el;
      elements.push({
        id: el.id,
        type: el.type,
        sys: el.sys,
        milestones: milestones(el),
        status: el.type === 'status' ? statusView(room, el.status ?? {}, cast, items, locations, gmView) : undefined,
        x: point.x,
        y: point.y,
        pinned: board ? el.pinned : undefined,
        movable: board?.moveCards ? room.canMoveCard(me,board,el) : undefined,
        w: el.w,
        h: el.h,
        label: txt(el.label),
        sub: txt(el.sub),
        image: url(el.asset ?? (el.asToken ? character?.tokenImage ?? character?.face ?? character?.portrait : character?.portrait)),
        style: el.style,
        item,
        charId: el.character,
        clickable: room.isClickable(el) && me.role !== 'spectator' && d.status === 'playing',
        disabled: !enabled || st.done || (!!rules && !deck),
        deck,
        done: st.done,
        help,
        lockedMessage: inspect?.reason,
        confirmMessage: confirmation,
        confirmId: confirmation ? card?.id : undefined,
        cost: charge ? { name: costVar?.name ?? 'ポイント', amount: charge[1] } : undefined,
        hiddenFromMe: gmView && !strict ? true : undefined,
        remaining: st.remaining,
      });
    }
    return elements;
  };

  // 画面（ボタンなど）。探索フェーズなら今いる場所の画面
  let screen: ScreenV | undefined;
  if (sf && (sf.screen.elements.length || sf.screen.background || sf.screen.zoomable || sf.location)) {
    const board = sf.screen.moveCards || sf.screen.zoomable ? sf.screen : undefined;
    screen = {
      key: board ? sf.key : undefined,
      zoomable: board?.zoomable,
      gridSize: board?.moveCards ? board.gridSize : undefined,
      bg: url(sf.location ? sf.screen.background : (d.screenBg ?? sf.screen.background)),
      elements: toElements(sf.key, sf.screen.elements, board),
    };
  } else if (ph && d.screenBg) {
    screen = { bg: url(d.screenBg), elements: [] };
  }

  const poll = currentPoll(room);
  const vote = poll ? voteView(room, poll, me) : undefined;
  for (const option of vote?.options ?? []) if (option.charId) option.label = cast.get(option.charId)?.name ?? option.label;

  // 準備完了・進める
  const active = room.activePlayers();
  const meActive = active.some((p) => p.id === me.id);
  const readyEnabled =
    d.status === 'playing' &&
    !!ph &&
    meActive &&
    room.isComplete(ph) &&
    !(ph.kind === 'script' && d.script && !d.script.done) &&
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
      advanceLabel = ph.gmNextLabel || '次のフェーズへ';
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
      audio: sc.assets.filter((a) => a.kind === 'audio').map(({ id, name }) => ({ id, name })),
      vars,
      items: sc.items.map((it) => itemView(room, it.id, me)).filter((x): x is ItemV => !!x),
      triggers: (ph?.triggers ?? []).map((t) => ({ id: t.id, name: t.name, when: t.when, seconds: t.seconds, fired: fired.includes(t.id) })),
      hos: (sc.handouts ?? []).map((h) => ({ id: h.id, name: h.name, to: d.hos?.[h.id] ?? null })),
      call: gmCallView(room, me),
    };
  }

  const bgm = me.role === 'player' && d.groupBgm && Object.hasOwn(d.groupBgm, me.id) ? d.groupBgm[me.id] : d.bgm;
  const bgmUrl = bgm ? url(bgm) : undefined;
  const review: PlayView['review'] = [];
  if (d.status === 'ended' && d.revealAll) for (const h of d.readingHistory ?? []) {
    const phase = sc.phases.find((p) => p.id === h.phase);
    if (!phase) continue;
    const group = phase.readingGroups?.find((g) => g.id === h.group);
    const program = room.program(phase, h.group ?? '');
    const lines = h.shown.map((ip) => {
      const op = program.ops[ip];
      return op && 'text' in op && op.text ? (op.k === 'say' ? (op.char && cast.get(op.char)?.name) || op.name : '') + (txt(op.text) ?? '') : '';
    }).filter(Boolean);
    review.push({ id: JSON.stringify([h.phase, h.group]), name: group ? `${phase.name} ／ ${group.name}` : phase.name, lines });
  }
  const gate = d.gate;
  const chapter = d.chapter ? ph?.chapterTitle : undefined;
  const flow = ph?.progressFlow;
  const poolDisplay = room.pool()?.display;
  const hideTimer = !gmView && (poolDisplay === 'hidden' || (poolDisplay === 'present' && ph?.sceneMark !== 'present'));
  const banner = !flow?.startGate ? txt(ph?.startInstruction) : undefined;

  return {
    serverTime: Date.now(),
    room: {
      id: d.id,
      code: d.code,
      status: d.status,
      mode: d.mode,
      test: d.test,
      perspective: me === reader ? undefined : reader.id,
      guide: d.mode === 'gmless' ? txt(ph?.gmlessGuide) : undefined,
      pause: d.pause ? { by: d.pause.by, at: d.pause.at, kind: d.pause.kind, expiresAt: room.expiresAt() } : undefined,
      title: sc.meta.title,
      shortTitle: sc.meta.shortTitle,
      hashtag: sc.meta.hashtag,
      description: txt(sc.meta.description),
      cover: url(sc.meta.cover),
      titleBg: url(sc.look.titleBg ?? sc.meta.cover),
      titleLogo: url(sc.look.titleLogo),
      allowSpotlight: !!sc.meta.allowSpotlight && d.status === 'playing' && !d.gate && !d.pause && me.role !== 'spectator',
      spotlight: d.status === 'playing' && !d.pause && !d.gate && d.spotlight && d.spotlight.until > now
        && d.items[d.spotlight.item]?.public ? d.spotlight : undefined,
      programs: d.pause ? undefined : sc.look.programs?.filter(p => {
        if (!p.content.trim()) return false;
        if (p.place === 'title') return d.status === 'lobby';
        if (p.place === 'docs') return d.status !== 'lobby';
        return d.status === 'playing' && !d.gate && ph && p.phase === ph.id;
      }),
      logoMotion: sc.look.logoMotion,
      lobbyPosition: sc.look.lobbyPosition,
      accent: sc.look.accent,
      font: sc.look.font,
      textWindow: sc.look.textWindow,
      textSpeed: sc.look.textSpeed,
      theme: sc.look.theme,
      nextImage: url(sc.look.nextImage),
      endCard: d.status === 'ended' && sc.look.endCard ? { ...sc.look.endCard, background: url(sc.look.endCard.background) } : undefined,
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
            voice: !!d.discord.mainVoiceId,
            botReady: opts.botReady,
            mainVoiceUrl: d.discord.mainVoiceId && !d.call ? `https://discord.com/channels/${d.discord.guildId}/${d.discord.mainVoiceId}` : undefined,
            locVoice: !d.call && !!Object.keys(d.discord.locVoice ?? {}).length,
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
    characters: Array.from(cast.values(), (c) => ({
      id: c.id,
      name: c.name,
      kana: c.kana,
      color: c.color,
      portrait: url(c.portrait),
      face: url(c.face),
      characterSelectImage: ph?.kind === 'charSelect' ? url(c.characterSelectImage) : undefined,
      readingImage: url(c.readingImage),
      tokenImage: url(c.tokenImage),
      showInCast: c.showInCast,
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
          documents,
          name: ph.name,
          enteredAt: d.enteredAt,
          game: round && game && !round.closed && !d.gate ? {
            round:round.id, shared:game.mode === 'shared', done:round.finished.length, total:round.players.length,
            ...(gamePlayable ? {source:game.source,content:game.content} : {}),
          } : undefined,
          gmNextLabel: ph.gmNextLabel,
          startInstruction: banner,
          progressLabel: txt(ph.progressLabel),
          sceneMark: ph.sceneMark && SCENE_MARKS[ph.sceneMark],
          backgroundFit: ph.backgroundFit,
          backgroundScale: ph.backgroundScale,
          backgroundX: ph.backgroundX,
          backgroundY: ph.backgroundY,
          fade: flow?.fade,
          chapterTitle: chapter ? {
            title: txt(chapter.title) || ph.name,
            label: txt(chapter.label),
            image: url(chapter.imageRef),
            seconds: chapter.seconds ?? 3,
            hold: gate?.stage === 'chapter' && !gate.until,
          } : undefined,
          gate: gate ? {
            id: gate.id,
            by: gate.by,
            canConfirm: gate.by === 'gm' ? control : meActive && !gate.confirmed.includes(me.id),
            count: active.filter((m) => gate.confirmed.includes(m.id)).length,
            total: active.length,
            text: gate.stage === 'end' ? txt(flow?.endText) || '次の場面に進みます。'
              : gate.stage === 'timer' ? '準備ができたらタイマーを開始します。'
              : gate.stage === 'chapter' ? undefined : txt(flow?.startText || ph.startInstruction),
            label: gate.stage === 'end' ? flow?.endLabel || '確認しました'
              : gate.stage === 'timer' ? 'タイマー開始' : gate.stage === 'chapter' ? '始める' : flow?.startLabel || 'OK',
          } : undefined,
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
    readingGroups: gmView ? d.readings?.map(({ id, name, script }) => ({ id, name, done: script.done })) : undefined,
    review: review.length ? review : undefined,
    screen,
    hud: toElements('hud', room.hudScreen().elements),
    location,
    locations,
    moveMenu: ph?.kind === 'explore' ? ph.explore?.menu === true : undefined,
    vote,
    timer: hideTimer ? { running: false } : d.pause && d.timer.running && d.timer.endsAt
      ? { running: false, remaining: Math.max(0, d.timer.endsAt - d.pause.at), total: d.timer.total }
      : { ...d.timer },
    ready: { enabled: readyEnabled && !gate, mine: me.ready, count: active.filter((p) => p.ready).length, total: active.length },
    canAdvance: canAdvance && !gate && !(script && !script.done && script.lines.at(-1)?.mode === 'video'),
    advanceLabel,
    bgm: bgm && bgmUrl ? { id: bgm, url: bgmUrl, settings: room.audioSettings(bgm) } : null,
    call: callView(room, me),
    chat,
    log,
    gm,
  };
}
