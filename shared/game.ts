import type { PhaseGame } from './scenario';

export function webGameUrl(content:string) {
  try {
    const url = new URL(content);
    if (url.protocol === 'https:' && !url.username && !url.password) return url;
  } catch { /* 編集中 */ }
}

export function gameIssues(game: PhaseGame) {
  const messages:string[] = [];
  if (game.source === 'url' && !webGameUrl(game.content)) messages.push('外部ゲームのHTTPS URLを指定してください');
  if (game.source === 'html' && !game.content.trim()) messages.push('プログラムが空です');
  if (game.mode === 'single' && !game.character) messages.push('遊ぶキャラクターを指定してください');
  if (!game.results.length) messages.push('結果が未登録です');
  const codes = new Set<string>();
  for (const result of game.results) {
    if (!result.code.trim() || result.code === 'skip' || codes.has(result.code)) messages.push('結果名は空欄・重複・予約語 skip を避けてください');
    codes.add(result.code);
  }
  return messages;
}
