import { findAsset, type DocumentPage, type PhaseDocuments, type Scenario } from './scenario';

type Source = { id: string; name: string; text?: string; image?: string; pdf?: string; background?: string };

// 編集候補と部屋側の許可判定で同じ条件を使う。PCや持ち主を消しても全員向けには変わらない。
export function documentChoices(sc: Scenario, page: DocumentPage): Source[] {
  const common = page.kind === 'common';
  if (common && page.character) return [];
  if (!common && !sc.characters.some(c => c.playable && c.id === page.character)) return [];
  if (page.kind === 'handout') return (sc.handouts ?? []).filter(h => !h.char || h.char === page.character);
  return sc.items.filter(item => item.kind === 'material' &&
    (!item.initial || item.initial === 'public' || (!common && item.initial === page.character)));
}

export function documentIssues(sc: Scenario, config: PhaseDocuments) {
  const issues: string[] = [];
  if (config.showOwn === false && !config.pages.length) issues.push('この場面で見せる資料かHOを指定してください');
  if (config.paper && findAsset(sc.assets,config.paper)?.kind !== 'image') issues.push('用紙の画像が見つかりません');
  for (const [index,page] of config.pages.entries()) {
    if (!documentChoices(sc,page).some(s => s.id === page.ref))
      issues.push('資料の' + (index + 1) + '件目の表示先、資料の種類、持ち主を確認してください');
  }
  return issues;
}
