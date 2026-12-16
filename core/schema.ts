// エディターから保存・読込されるシナリオの検証
import { z } from 'zod';
import type { Action, Condition, Scenario } from '../shared/scenario';
import { SCENARIO_FORMAT } from '../shared/scenario';

const VarValue = z.union([z.boolean(), z.number(), z.string()]);
const Cmp = z.enum(['truthy', 'falsy', '==', '!=', '>', '>=', '<', '<=']);

export const ConditionZ: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.object({ op: z.literal('var'), var: z.string(), cmp: Cmp.optional(), value: VarValue.optional(), char: z.string().optional() }),
    z.object({ op: z.literal('has'), item: z.string(), char: z.string().optional() }),
    z.object({ op: z.literal('vote'), phase: z.string(), option: z.string(), rank: z.number().int().positive().optional() }),
    z.object({ op: z.literal('voteCount'), phase: z.string(), option: z.string(), cmp: Cmp, value: z.number() }),
    z.object({ op: z.literal('voteOutcome'), phase: z.string(), decided: z.boolean() }),
    z.object({ op: z.literal('ballot'), phase: z.string(), char: z.string(), option: z.string() }),
    z.object({ op: z.literal('clicked'), element: z.string(), char: z.string().optional() }),
    z.object({ op: z.literal('visited'), phase: z.string() }),
    z.object({ op: z.literal('at'), location: z.string(), char: z.string().optional() }),
    z.object({ op: z.literal('mode'), mode: z.enum(['gm', 'gmless']) }),
    z.object({ op: z.literal('char'), char: z.string() }),
    z.object({ op: z.literal('hasHo'), handout: z.string(), char: z.string().optional() }),
    z.object({ op: z.literal('and'), conds: z.array(ConditionZ) }),
    z.object({ op: z.literal('or'), conds: z.array(ConditionZ) }),
    z.object({ op: z.literal('not'), cond: ConditionZ }),
  ]),
);

export const ActionZ: z.ZodType<Action> = z.lazy(() =>
  z.union([
    z.object({ do: z.literal('give'), item: z.string(), to: z.string() }),
    z.object({ do: z.literal('take'), item: z.string() }),
    z.object({ do: z.literal('reveal'), item: z.string() }),
    z.object({ do: z.literal('set'), var: z.string(), value: VarValue, char: z.string().optional() }),
    z.object({ do: z.literal('add'), var: z.string(), value: z.number(), char: z.string().optional() }),
    z.object({
      do: z.literal('show'),
      to: z.string(),
      title: z.string().optional(),
      text: z.string().optional(),
      image: z.string().optional(),
      item: z.string().optional(),
    }),
    z.object({ do: z.literal('goto'), phase: z.string() }),
    z.object({ do: z.literal('next') }),
    z.object({ do: z.literal('bgm'), asset: z.string().nullable() }),
    z.object({ do: z.literal('se'), asset: z.string(), to: z.string().optional() }),
    z.object({ do: z.literal('bg'), asset: z.string().nullable() }),
    z.object({ do: z.literal('log'), text: z.string() }),
    z.object({ do: z.literal('if'), cond: ConditionZ, then: z.array(ActionZ), else: z.array(ActionZ).optional() }),
    z.object({ do: z.literal('timer'), op: z.enum(['start', 'stop', 'add']), seconds: z.number().optional() }),
    z.object({ do: z.literal('timerPool'), pool: z.string(), op: z.enum(['add', 'set']), seconds: z.number().min(-604800).max(604800) }),
    z.object({ do: z.literal('move'), location: z.string(), who: z.string().optional() }),
    z.object({
      do: z.literal('discord'),
      voice: z.enum(['keep', 'main', 'private']).optional(),
      mute: z.enum(['keep', 'all', 'none']).optional(),
      message: z.string().optional(),
    }),
    z.object({ do: z.literal('handout'), handout: z.string(), to: z.string().optional() }),
    z.object({
      do: z.literal('cutin'),
      cutin: z.string().optional(),
      text: z.string().optional(),
      image: z.string().optional(),
      to: z.string().optional(),
    }),
    z.object({
      do: z.literal('random'),
      var: z.string(),
      kind: z.enum(['dice', 'lottery']),
      sides: z.number().int().min(2).max(1000).optional(),
      items: z.array(z.string()).optional(),
      char: z.string().optional(),
      show: z.boolean().optional(),
    }),
  ]),
);

const Id = z.string().min(1).max(80);
const VoteZ = z.looseObject({
  title: z.string().optional(),
  question: z.string(),
  subtitle: z.string().optional(),
  layout: z.enum(['horizontal', 'vertical']).optional(),
  options: z.union([z.literal('characters'), z.literal('free'), z.array(z.object({
    id: Id, label: z.string(), condition: ConditionZ.nullable().optional(),
  }))]),
  tie: z.enum(['gm', 'random', 'none']),
  tieRules: z.array(z.union([
    z.object({ type: z.literal('runoff'), maxRounds: z.number().int().min(1).max(10) }),
    z.object({ type: z.literal('characterBallot'), characterId: z.string() }),
    z.object({ type: z.enum(['candidateGroup', 'candidatePriority']), candidateIds: z.array(Id), label: z.string().optional() }),
    z.object({ type: z.literal('allow') }),
  ])).optional(),
  showVoters: z.boolean(),
  allowSelf: z.boolean().optional(),
  allowAbstain: z.boolean().optional(),
  minSelections: z.number().int().min(1).max(100).optional(),
  multiple: z.number().int().min(1).max(100).optional(),
  eligibleCharacterIds: z.array(Id).optional(),
  ineligibleVisibility: z.enum(['hidden', 'view']).optional(),
  voteWeights: z.record(Id, z.union([z.literal(1), z.literal(1.5), z.literal(2), z.literal(3), z.literal(4), z.literal(5)])).optional(),
  resultVisibility: z.enum(['counts', 'winner', 'hidden']).optional(),
  deadlineSeconds: z.number().int().min(0).max(86400).optional(),
  timeoutOption: z.string().optional(),
  autoAdvance: z.boolean().optional(),
  resultFlagId: z.string().optional(),
  storeRank: z.number().int().min(1).max(100).optional(),
  resultRules: z.array(z.object({
    id: Id, mode: z.enum(['winner', 'ballot']), voterId: z.string().optional(), choiceId: z.string(),
    flagId: z.string(), operation: z.enum(['set', 'add', 'subtract']), value: z.number(),
  })).optional(),
  resultCutin: z.string().optional(),
});
const Pct = z.number().min(-50).max(150);

const ElementZ = z.looseObject({
  arrangement: z.object({ group: z.string(), order: z.number() }).optional(),
  pinned: z.boolean().optional(),
  movable: z.boolean().optional(),
  id: Id,
  type: z.enum(['button', 'image', 'text', 'item', 'panel', 'character', 'input', 'system', 'status']),
  status: z.object({
    characters: z.array(Id).optional(),
    vertical: z.boolean().optional(),
    variableIds: z.array(Id).optional(),
    cards: z.enum(['none','all','takeOut','tab']).optional(),
    tab: z.string().optional(),
    meetingLocations: z.array(Id).optional(),
  }).optional(),
  sys: z.enum(['docs', 'chars', 'notes', 'log', 'chat', 'tutorial', 'settings', 'ready', 'advance', 'voice', 'timer', 'progress']).optional(),
  milestones: z.array(z.object({ phase: z.string(), label: z.string() })).optional(),
  name: z.string().optional(),
  x: Pct,
  y: Pct,
  w: z.number().min(0.5).max(200),
  h: z.number().min(0.5).max(200),
  label: z.string().optional(),
  sub: z.string().optional(),
  asset: z.string().optional(),
  item: z.string().optional(),
  character: z.string().optional(),
  asToken: z.boolean().optional(),
  style: z
    .looseObject({
      bg: z.string().optional(),
      fg: z.string().optional(),
      size: z.number().optional(),
      radius: z.number().optional(),
      opacity: z.number().optional(),
      border: z.string().optional(),
      align: z.enum(['left', 'center', 'right']).optional(),
      shadow: z.boolean().optional(),
    })
    .optional(),
  visibleTo: z.array(z.string()).optional(),
  showIf: ConditionZ.nullable().optional(),
  enableIf: ConditionZ.nullable().optional(),
  once: z.enum(['none', 'perChar', 'global']).optional(),
  hideWhenDone: z.boolean().optional(),
  cost: z.object({ var: z.string(), amount: z.number() }).nullable().optional(),
  gives: z.array(z.string()).optional(),
  deck: z.object({
    mode: z.enum(['order','random','choose']),
    dealer: z.boolean().optional(), remove: z.boolean().optional(),
    limit: z.number().int().min(1).max(999).optional(),
    reveal: z.enum(['private','public']).optional(),
  }).optional(),
  inspect: z.boolean().optional(),
  onClick: z.array(ActionZ).optional(),
  answers: z.array(z.string()).optional(),
  answerGroups: z.array(z.object({ answers: z.array(z.string()), actions: z.array(ActionZ) })).optional(),
  onWrong: z.array(ActionZ).optional(),
});

const ScreenZ = z.looseObject({
  background: z.string().optional(),
  elements: z.array(ElementZ),
  zoomable: z.boolean().optional(),
  moveCards: z.boolean().optional(),
  gridSize: z.number().min(1).max(25).optional(),
});

const NextZ = z.union([
  z.object({ type: z.literal('next') }),
  z.object({ type: z.literal('goto'), phase: z.string() }),
  z.object({ type: z.literal('branch'), branches: z.array(z.object({ cond: ConditionZ, phase: z.string() })), else: z.string() }),
  z.object({ type: z.literal('end') }),
]);

const PhaseZ = z.looseObject({
  documents: z.object({
    pages: z.array(z.object({
      kind: z.enum(['common','material','handout']), ref: z.string().max(80), character: z.string().max(80).optional(),
    })).max(100),
    showOwn: z.boolean().optional(), showReady: z.boolean().optional(), showFaces: z.boolean().optional(),
    paper: z.string().optional(), inset: z.number().min(2).max(40).optional(),
  }).optional(),
  game: z.object({
    source:z.enum(['url','html']), content:z.string().max(100000),
    mode:z.enum(['each','single','shared']), character:z.string().optional(), scoreVar:z.string().optional(),
    results:z.array(z.object({ code:z.string().max(80), actions:z.array(ActionZ) })).max(50),
    onTimeout:z.array(ActionZ).optional(), onSkip:z.array(ActionZ).optional(),
  }).optional(),
  boardSetId: Id.optional(),
  id: Id,
  name: z.string(),
  kind: z.enum(['script', 'charSelect', 'handout', 'board', 'explore', 'vote', 'free']),
  body: z.string().optional(),
  guide: z.string().optional(),
  gmlessGuide: z.string().optional(),
  readingGroups: z.array(z.object({
    id: Id, name: z.string(), body: z.string(),
    characters: z.array(Id).optional(), locations: z.array(Id).optional(), bgm: Id.nullable().optional(),
  })).max(48).optional(),
  timer: z.number().min(0).max(86400).optional(),
  timerPoolId: Id.optional(),
  timerStartsAfterReady: z.boolean().optional(),
  timerStartBy: z.enum(['gm', 'all', 'auto']).optional(),
  autoAdvanceOnTimeout: z.boolean().optional(),
  startInstruction: z.string().optional(),
  progressLabel: z.string().optional(),
  skipIfUnassigned: Id.optional(),
  sceneMark: z.enum(['search', 'debate', 'vote', 'reading', 'present', 'rest']).optional(),
  chapterTitle: z.object({
    label: z.string().max(40).optional(),
    title: z.string().max(80).optional(),
    imageRef: z.string().optional(),
    seconds: z.number().min(1).max(30).optional(),
    voiceRef: z.string().optional(),
    holdForGm: z.boolean().optional(),
  }).optional(),
  progressFlow: z.object({
    startGate: z.boolean().optional(),
    startText: z.string().optional(),
    startLabel: z.string().optional(),
    endGate: z.boolean().optional(),
    endText: z.string().optional(),
    endLabel: z.string().optional(),
    fade: z.boolean().optional(),
    gmOnly: z.boolean().optional(),
  }).optional(),
  introCloseBy: z.enum(['gm', 'all', 'auto']).optional(),
  gmNextLabel: z.string().max(40).optional(),
  startCutin: z.string().optional(),
  seId: z.string().optional(),
  endSeId: z.string().optional(),
  stopBgmOnExit: z.boolean().optional(),
  inheritPreviousBackground: z.boolean().optional(),
  backgroundFit: z.enum(['contain', 'cover']).optional(),
  backgroundScale: z.number().min(20).max(300).optional(),
  backgroundX: z.number().min(0).max(100).optional(),
  backgroundY: z.number().min(0).max(100).optional(),
  advance: z.enum(['gm', 'ready', 'timer', 'auto']),
  narrator: z.enum(['gm', 'anyone', 'char', 'host']).optional(),
  narratorChar: z.string().optional(),
  bgm: z.string().nullable().optional(),
  isEnding: z.boolean().optional(),
  endingName: z.string().optional(),
  screen: ScreenZ.optional(),
  explore: z
    .looseObject({ locations: z.array(z.string()), start: z.string().optional(), menu: z.boolean(), showOthers: z.boolean() })
    .optional(),
  vote: VoteZ.optional(),
  voteIds: z.array(Id).optional(),
  next: NextZ,
  onEnter: z.array(ActionZ).optional(),
  onExit: z.array(ActionZ).optional(),
  discord: z
    .looseObject({ voice: z.enum(['keep', 'main', 'private']), mute: z.enum(['keep', 'all', 'none']), message: z.string().optional() })
    .optional(),
  triggers: z
    .array(
      z.looseObject({
        id: Id,
        name: z.string(),
        when: z.enum(['elapsed', 'remaining', 'cue']),
        seconds: z.number().min(0).max(86400).optional(),
        cond: ConditionZ.nullable().optional(),
        actions: z.array(ActionZ),
      }),
    )
    .optional(),
});

const Percent = z.number().min(0).max(100);
const Coordinate = z.number().min(-200).max(200);
const Degrees = z.number().min(-1080).max(1080);
const LayerSize = z.number().min(1).max(300);
const CutinPartZ = z.object({
  id: Id,
  kind: z.enum(['text','image','shape']),
  text: z.string().max(1000).optional(),
  image: z.string().optional(),
  shape: z.enum(['rect','ellipse','diamond','slash']).optional(),
  color: z.string().max(64).optional(),
  size: z.number().min(1).max(50).optional(),
  x: Coordinate, y: Coordinate, w: LayerSize, h: LayerSize,
  rotate: Degrees.optional(),
  opacity: Percent.optional(),
  motion: z.enum(['none','fade','slide','rise','pop','flash','custom']).optional(),
  keys: z.array(z.object({
    at: Percent, x: Coordinate.optional(), y: Coordinate.optional(), rotate: Degrees.optional(),
    opacity: Percent.optional(), scale: z.number().min(0).max(500).optional(),
  })).max(12).optional(),
});

export const ScenarioZ = z.looseObject({
  boardSets: z.array(z.object({ id: Id, name: z.string(), screen: ScreenZ })).optional(),
  translations: z.partialRecord(z.enum(['en','ko','zh-TW']), z.record(z.string(), z.string())).optional(),
  format: z.string(),
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  updatedAt: z.number().optional(),
  meta: z.looseObject({
    title: z.string().max(200),
    shortTitle: z.string().optional(),
    hashtag: z.string().optional(),
    description: z.string().optional(),
    author: z.string().optional(),
    playersMin: z.number().int().min(1).max(50),
    playersMax: z.number().int().min(1).max(50),
    durationMin: z.number().optional(),
    gmMode: z.enum(['gm', 'gmless', 'both']),
    endRevealAll: z.boolean().optional(),
    allowSpotlight: z.boolean().optional(),
    cover: z.string().optional(),
  }),
  look: z.looseObject({
    programs: z.array(z.object({
      id: Id, label: z.string().max(40), place: z.enum(['title','docs','overlay']),
      phase: z.string().optional(), content: z.string().max(100000),
    })).max(8).optional(),
    theme: z.enum(['ink','paper','ocean','rose','forest','mono']).optional(),
    nextImage: z.string().optional(),
    endCard: z.object({
      shape: z.enum(['wide','portrait','square','photo']), background: z.string().optional(),
      showCast: z.boolean().optional(), showEnding: z.boolean().optional(), showDate: z.boolean().optional(),
    }).optional(),
    titleBg: z.string().optional(),
    titleLogo: z.string().optional(),
    logoMotion: z.enum(['none', 'fade', 'slide', 'zoom', 'shine', 'reveal']).optional(),
    lobbyPosition: z.enum(['top', 'center', 'bottom']).optional(),
    titleBgm: z.string().optional(),
    accent: z.string().optional(),
    font: z.enum(['gothic', 'mincho']).optional(),
    textWindow: z.enum(['dark', 'light', 'glass']).optional(),
    textUnit: z.enum(['line', 'paragraph']).optional(),
    autoSprite: z.boolean().optional(),
    maxSprites: z.number().int().min(1).max(8).optional(),
    textSpeed: z.number().min(0).max(200).optional(),
  }),
  assets: z.array(z.looseObject({
    id: Id, name: z.string(), kind: z.enum(['image', 'audio', 'video', 'pdf']), file: z.string(),
    volume: z.number().min(0).max(100).optional(),
    fadeIn: z.number().min(0).max(60).optional(),
    fadeOut: z.number().min(0).max(60).optional(),
    loop: z.boolean().optional(),
    allowSkip: z.boolean().optional(),
  })),
  timerPools: z.array(z.object({
    id: Id,
    name: z.string(),
    initialSeconds: z.number().int().min(0).max(604800),
    expiryEffects: z.array(ActionZ).optional(),
    expirySe: z.string().optional(),
    display: z.enum(['always', 'present', 'hidden']).optional(),
  })).optional(),
  characters: z.array(
    z.looseObject({
      id: Id,
      name: z.string(),
      kana: z.string().optional(),
      aliases: z.array(z.string()).optional(),
      color: z.string().optional(),
      portrait: z.string().optional(),
      characterSelectImage: z.string().optional(),
      speakingImage: z.string().optional(),
      idleImage: z.string().optional(),
      readingImage: z.string().optional(),
      tokenImage: z.string().optional(),
      showInCast: z.boolean().optional(),
      gmPriority: z.boolean().optional(),
      standing: z.object({ x: z.number().min(0).max(100), bottom: z.number().min(-200).max(80), scale: z.number().min(20).max(220) }).optional(),
      variants: z.array(z.object({
        id: Id, condition: ConditionZ, name: z.string().optional(), image: z.string().optional(), face: z.string().optional(),
        readingImage: z.string().optional(), tokenImage: z.string().optional(),
      })).optional(),
      missions: z.array(z.object({
        id: Id, title: z.string(), description: z.string().optional(), score: z.number(), condition: ConditionZ,
      })).optional(),
      face: z.string().optional(),
      sprites: z.array(z.object({ name: z.string(), asset: z.string() })).optional(),
      profile: z.string().optional(),
      handout: z.string().optional(),
      goals: z.string().optional(),
      playable: z.boolean(),
      reader: z.string().optional(),
    }),
  ),
  items: z.array(
    z.looseObject({
      id: Id,
      name: z.string(),
      kind: z.enum(['info', 'item', 'material']),
      text: z.string().optional(),
      image: z.string().optional(),
      initial: z.string().optional(),
      revealable: z.boolean().optional(),
      transferable: z.boolean().optional(),
      showable: z.boolean().optional(),
      frontImage: z.string().optional(),
      confirmMessage: z.string().optional(),
      helpHidden: z.string().optional(),
      helpRevealed: z.string().optional(),
      hoverImage: z.boolean().optional(),
      exclusive: z.boolean().optional(),
      takeOut: z.boolean().optional(),
      acquireCondition: ConditionZ.nullable().optional(),
      acquireCost: z.object({ flagId: z.string(), amount: z.number().int().positive() }).optional(),
      lockedMessage: z.string().optional(),
      ownerMode: z.enum(['finder', 'none']).optional(),
      revealMode: z.enum(['private', 'public', 'target']).optional(),
      targetId: z.string().optional(),
      tab: z.string().optional(),
      clueActions: z.array(z.object({
        id: Id, label: z.string(), publicOnly: z.boolean().optional(), condition: ConditionZ.nullable().optional(),
        actions: z.array(ActionZ),
        hotspot: z.object({
          x: z.number().min(0).max(1), y: z.number().min(0).max(1),
          width: z.number().min(0.01).max(1), height: z.number().min(0.01).max(1),
          priority: z.number().int().optional(), presentationMode: z.enum(['visible', 'invisible', 'image']).optional(),
          imageId: z.string().optional(),
        }).optional(),
      })).optional(),
    }),
  ),
  variables: z.array(
    z.looseObject({
      id: Id,
      name: z.string(),
      type: z.enum(['flag', 'number', 'text']),
      initial: VarValue,
      perCharacter: z.boolean().optional(),
      visible: z.boolean().optional(),
    }),
  ),
  phases: z.array(PhaseZ),
  votes: z.array(VoteZ.extend({ id: Id })).optional(),
  hud: z.looseObject({ background: z.string().optional(), elements: z.array(ElementZ) }).optional(),
  locations: z
    .array(
      z.looseObject({
        id: Id,
        name: z.string(),
        description: z.string().optional(),
        screen: ScreenZ,
        voice: z.boolean().optional(),
        voiceGroup: z.string().max(50).optional(),
        hidden: z.boolean().optional(),
        capacity: z.number().int().positive().optional(),
        allowedCharacterIds: z.array(Id).optional(),
        initialCharacterIds: z.array(Id).optional(),
        showIf: ConditionZ.nullable().optional(),
        onEnter: z.array(ActionZ).optional(),
      }),
    )
    .optional(),
  handouts: z
    .array(z.looseObject({ id: Id, name: z.string(), char: z.string().optional(), text: z.string(), atStart: z.boolean().optional(),
      pdf: z.string().optional(), background: z.string().optional() }))
    .optional(),
  cutins: z
    .array(
      z.looseObject({
        id: Id,
        name: z.string(),
        style: z.enum(['band', 'slash', 'card', 'center', 'layers']),
        layers: z.array(CutinPartZ).max(16).optional(),
        text: z.string().optional(),
        image: z.string().optional(),
        se: z.string().optional(),
        color: z.string().optional(),
        fg: z.string().optional(),
        seconds: z.number().min(0.3).max(30).optional(),
      }),
    )
    .optional(),
});

export function validateScenario(input: unknown): { ok: true; scenario: Scenario } | { ok: false; errors: string[] } {
  const r = ScenarioZ.safeParse(input);
  if (!r.success) {
    return {
      ok: false,
      errors: r.error.issues.slice(0, 20).map((i) => `${i.path.join('.') || '(全体)'}: ${i.message}`),
    };
  }
  const sc = r.data as unknown as Scenario;
  if (!sc.format) sc.format = SCENARIO_FORMAT;
  // IDの重複チェック
  const errors: string[] = [];
  const dup = (label: string, ids: string[]) => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) errors.push(`${label}のID「${id}」が重複しています`);
      seen.add(id);
    }
  };
  dup('フェーズ', sc.phases.map((p) => p.id));
  dup('投票', [...sc.phases.filter((p) => p.kind === 'vote' && p.vote), ...(sc.votes ?? [])].map((v) => v.id));
  for (const vote of [...sc.phases.flatMap((p) => p.vote ? [p.vote] : []), ...(sc.votes ?? [])]) {
    if (Array.isArray(vote.options)) dup('投票候補', vote.options.map((o) => o.id));
  }
  for (const it of sc.items) dup('カードの処理', (it.clueActions ?? []).map((a) => a.id));
  for (const p of sc.phases) dup(`「${p.name}」の会話グループ`, (p.readingGroups ?? []).map((g) => g.id));
  dup('キャラクター', sc.characters.map((c) => c.id));
  for (const c of sc.characters) {
    dup(`キャラ「${c.name}」の表示変更`, (c.variants ?? []).map((v) => v.id));
    dup(`キャラ「${c.name}」のミッション`, (c.missions ?? []).map((m) => m.id));
  }
  dup('情報・アイテム', sc.items.map((i) => i.id));
  dup('変数', sc.variables.map((v) => v.id));
  dup('素材', sc.assets.map((a) => a.id));
  dup('場所', (sc.locations ?? []).map((l) => l.id));
  dup('HO', (sc.handouts ?? []).map((h) => h.id));
  dup('カットイン', (sc.cutins ?? []).map((c) => c.id));
  dup('盤面セット', (sc.boardSets ?? []).map(s => s.id));
  for (const set of sc.boardSets ?? []) dup('盤面セット「' + set.name + '」の要素', set.screen.elements.map(el => el.id));
  for (const c of sc.cutins ?? []) dup(`「${c.name}」の部品`, (c.layers ?? []).map(l => l.id));
  dup('時間プール', (sc.timerPools ?? []).map((p) => p.id));
  for (const p of sc.phases) dup(`フェーズ「${p.name}」の時間で動く処理`, (p.triggers ?? []).map((t) => t.id));
  sc.locations ??= [];
  if (errors.length) return { ok: false, errors };
  return { ok: true, scenario: sc };
}
