import type { Scenario } from './scenario';

export const LANGUAGES = { en: 'English', ko: '한국어', 'zh-TW': '繁體中文' } as const;
export type Language = keyof typeof LANGUAGES;
export const mediaTextKey = (id:string) => 'assets/' + encodeURIComponent(id);

interface TextField {
  key: string;
  label: string;
  value: string;
  set: (text: string) => void;
}

// 配列番号より固定IDを優先し、並べ替えても訳が違う人物に移らないようにする。
// 条件、アクションの引数、参照用の名前や正解そのものは置換しない。
export function textFields(sc: Scenario) {
  const fields: TextField[] = [];
  const labels: Record<string, string> = {
    title:'タイトル', shortTitle:'略称', description:'説明', profile:'紹介', handout:'HO', goals:'目標',
    text:'本文', body:'本文', label:'表示名', sub:'補足', question:'質問', guide:'GMガイド', gmlessGuide:'進行ガイド',
    endingName:'結末', startInstruction:'開始案内', progressLabel:'進行表示', startText:'開始文', endText:'終了文',
    startLabel:'開始ボタン', endLabel:'終了ボタン', gmNextLabel:'次へ', message:'通知', confirmMessage:'確認文',
    lockedMessage:'調べられない時', helpHidden:'調べる前の説明', helpRevealed:'調べた後の説明', prompt:'案内', subtitle:'補足',
  };
  function walk(value: unknown, path: string[], title: string) {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach((o, i) => walk(o, [...path, o?.id ?? i], o?.name || title + ' ' + (i + 1)));
      return;
    }
    const obj = value as Record<string, unknown>;
    for (const [k, v] of Object.entries(obj)) {
      if (['translations','assets','variables','cond','showIf','enableIf','when','answerGroups'].includes(k)) continue;
      const p = [...path, k];
      if (typeof v === 'string' && v && Object.hasOwn(labels,k)) {
        // item/variable IDs in conditions or handout delivery actions are references.
        if (k === 'handout' && !('playable' in obj)) continue;
        if (k === 'title' && 'question' in obj) continue; // 投票名はタグや条件の参照先
        fields.push({ key:p.map(encodeURIComponent).join('/'), label:title + ' ／ ' + labels[k], value:v, set:text => { obj[k] = text; } });
      } else if (v && typeof v === 'object') walk(v,p,title);
    }
  }
  walk(sc, [], '作品');
  return fields;
}

export function localizeScenario(sc: Scenario, language?: string) {
  const map = language && Object.hasOwn(LANGUAGES,language) && sc.translations?.[language as Language];
  if (map) {
    const assets = new Map(sc.assets.map(a => [a.id, a]));
    sc.assets = sc.assets.map(a => {
      const target = assets.get(map[mediaTextKey(a.id)]);
      if (!target || target.id === a.id || target.kind !== a.kind) return a;
      return {...a, sourceFile:a.file, file:target.file};
    });
    for (const vote of [...sc.phases.flatMap((p) => p.vote ? [p.vote] : []), ...(sc.votes ?? [])]) {
      vote.sourceQuestion = vote.question;
      if (Array.isArray(vote.options)) for (const option of vote.options) option.sourceLabel = option.label;
    }
  }
  if (map) for (const field of textFields(sc)) {
    const translation = map[field.key];
    if (translation?.trim()) field.set(translation);
  }
  // 作品は部屋ごとに複製済み。別の言語の本文は部屋に入れない。
  delete sc.translations;
  return sc;
}
