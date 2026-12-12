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
    z.object({ op: z.literal('vote'), phase: z.string(), option: z.string() }),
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
const Pct = z.number().min(-50).max(150);

const ElementZ = z.looseObject({
  id: Id,
  type: z.enum(['button', 'image', 'text', 'item', 'panel', 'character', 'input', 'system']),
  sys: z.enum(['docs', 'chars', 'notes', 'log', 'chat', 'settings', 'ready', 'advance', 'voice', 'timer']).optional(),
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
  onClick: z.array(ActionZ).optional(),
  answers: z.array(z.string()).optional(),
  onWrong: z.array(ActionZ).optional(),
});

const NextZ = z.union([
  z.object({ type: z.literal('next') }),
  z.object({ type: z.literal('goto'), phase: z.string() }),
  z.object({ type: z.literal('branch'), branches: z.array(z.object({ cond: ConditionZ, phase: z.string() })), else: z.string() }),
  z.object({ type: z.literal('end') }),
]);

const PhaseZ = z.looseObject({
  id: Id,
  name: z.string(),
  kind: z.enum(['script', 'charSelect', 'handout', 'board', 'explore', 'vote', 'free']),
  body: z.string().optional(),
  guide: z.string().optional(),
  timer: z.number().min(0).max(86400).optional(),
  advance: z.enum(['gm', 'ready', 'timer', 'auto']),
  narrator: z.enum(['gm', 'anyone', 'char', 'host']).optional(),
  narratorChar: z.string().optional(),
  bgm: z.string().nullable().optional(),
  isEnding: z.boolean().optional(),
  endingName: z.string().optional(),
  screen: z.looseObject({ background: z.string().optional(), elements: z.array(ElementZ) }).optional(),
  explore: z
    .looseObject({ locations: z.array(z.string()), start: z.string().optional(), menu: z.boolean(), showOthers: z.boolean() })
    .optional(),
  vote: z
    .looseObject({
      question: z.string(),
      options: z.union([z.literal('characters'), z.array(z.object({ id: Id, label: z.string() }))]),
      tie: z.enum(['gm', 'random', 'none']),
      showVoters: z.boolean(),
    })
    .optional(),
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

export const ScenarioZ = z.looseObject({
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
    cover: z.string().optional(),
  }),
  look: z.looseObject({
    titleBg: z.string().optional(),
    titleBgm: z.string().optional(),
    accent: z.string().optional(),
    font: z.enum(['gothic', 'mincho']).optional(),
    textWindow: z.enum(['dark', 'light', 'glass']).optional(),
    textUnit: z.enum(['line', 'paragraph']).optional(),
    autoSprite: z.boolean().optional(),
    maxSprites: z.number().int().min(1).max(8).optional(),
    textSpeed: z.number().min(0).max(200).optional(),
  }),
  assets: z.array(z.looseObject({ id: Id, name: z.string(), kind: z.enum(['image', 'audio']), file: z.string() })),
  characters: z.array(
    z.looseObject({
      id: Id,
      name: z.string(),
      kana: z.string().optional(),
      aliases: z.array(z.string()).optional(),
      color: z.string().optional(),
      portrait: z.string().optional(),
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
  hud: z.looseObject({ background: z.string().optional(), elements: z.array(ElementZ) }).optional(),
  locations: z
    .array(
      z.looseObject({
        id: Id,
        name: z.string(),
        description: z.string().optional(),
        screen: z.looseObject({ background: z.string().optional(), elements: z.array(ElementZ) }),
        voice: z.boolean().optional(),
        hidden: z.boolean().optional(),
        showIf: ConditionZ.nullable().optional(),
        onEnter: z.array(ActionZ).optional(),
      }),
    )
    .optional(),
  handouts: z
    .array(z.looseObject({ id: Id, name: z.string(), char: z.string().optional(), text: z.string(), atStart: z.boolean().optional() }))
    .optional(),
  cutins: z
    .array(
      z.looseObject({
        id: Id,
        name: z.string(),
        style: z.enum(['band', 'slash', 'card', 'center']),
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
  dup('キャラクター', sc.characters.map((c) => c.id));
  dup('情報・アイテム', sc.items.map((i) => i.id));
  dup('変数', sc.variables.map((v) => v.id));
  dup('素材', sc.assets.map((a) => a.id));
  dup('場所', (sc.locations ?? []).map((l) => l.id));
  dup('HO', (sc.handouts ?? []).map((h) => h.id));
  dup('カットイン', (sc.cutins ?? []).map((c) => c.id));
  for (const p of sc.phases) dup(`フェーズ「${p.name}」の時間で動く処理`, (p.triggers ?? []).map((t) => t.id));
  sc.locations ??= [];
  if (errors.length) return { ok: false, errors };
  return { ok: true, scenario: sc };
}
