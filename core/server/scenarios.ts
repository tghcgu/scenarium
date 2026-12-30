// シナリオの保存（D1）と素材（KV）
import { APP_NAME } from '../../shared/brand';
import type { Asset, Scenario, ScenarioListItem, ScenarioTemplate } from '../../shared/scenario';
import { createScenario, findAsset, newId, SCENARIO_FORMAT } from '../../shared/scenario';
import { validateScenario } from '../schema';
import type { User } from './auth';
import type { Env } from './env';
import { assetKey, detectMediaType, EXT_TYPES, extOf, importedMediaType, MAX_ASSET_BYTES, mediaMap, mediaUrl } from './media';
import { SAMPLES, SAMPLES_VERSION } from './samples.gen';
import { b64ToBytes, bytesToB64, enc, hmac, HttpError, randomHex, secretOf } from './util';

export interface ScenarioRow {
  id: string;
  owner_id: string;
  owner_name: string | null;
  editor_id?: string | null;
  access_nonce?: string | null;
  visibility: string;
  summary: string;
  data: string;
  created_at: number;
  updated_at: number;
}

export const SYSTEM_OWNER = 'system';

interface StoredSummary {
  languages?: string[];
  title: string;
  shortTitle?: string;
  description?: string;
  author?: string;
  playersMin: number;
  playersMax: number;
  durationMin?: number;
  gmMode: 'gm' | 'gmless' | 'both';
  coverFile?: string;
  phaseCount: number;
}

function summaryOf(sc: Scenario): StoredSummary {
  const cover = findAsset(sc.assets, sc.meta.cover ?? sc.look.titleBg);
  return {
    title: sc.meta.title,
    languages: Object.entries(sc.translations ?? {}).filter(([, map]) => Object.values(map).some(t => t.trim())).map(([lang]) => lang),
    shortTitle: sc.meta.shortTitle,
    description: sc.meta.description,
    author: sc.meta.author,
    playersMin: sc.meta.playersMin,
    playersMax: sc.meta.playersMax,
    durationMin: sc.meta.durationMin,
    gmMode: sc.meta.gmMode,
    coverFile: cover?.file,
    phaseCount: sc.phases.length,
  };
}

export function parseScenario(row: ScenarioRow): Scenario {
  return JSON.parse(row.data) as Scenario;
}

export function isOwner(user: User, row: Pick<ScenarioRow, 'owner_id'>, admin: boolean) {
  return row.owner_id === user.id || (admin && row.owner_id === SYSTEM_OWNER);
}

export function canEdit(user: User, row: Pick<ScenarioRow, 'owner_id' | 'editor_id'>, admin: boolean) {
  return isOwner(user, row, admin) || row.editor_id === user.id;
}

export function canPlay(user: User, row: ScenarioRow) {
  return row.visibility === 'public' || row.owner_id === user.id || row.editor_id === user.id;
}

export async function getRow(env: Env, id: string, userId?: string): Promise<ScenarioRow> {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new HttpError(404, 'シナリオが見つかりません');
  const row = await env.DB.prepare(`SELECT s.*, e.user_id AS editor_id, k.value AS access_nonce FROM scenarios s
    LEFT JOIN meta k ON k.key = 'room-key:' || s.id
    LEFT JOIN scenario_editors e ON e.scenario_id = s.id AND e.user_id = ? WHERE s.id = ?`).bind(userId ?? null, id).first<ScenarioRow>();
  if (!row) throw new HttpError(404, 'シナリオが見つかりません');
  return row;
}

// 作成キーは作品JSON・保存履歴・複製先・既存の部屋に含めない。
export async function creationKey(env: Env, row: ScenarioRow) {
  if (!row.access_nonce) return null;
  return hmac(secretOf(env), 'create-room\n' + row.id + '\n' + row.access_nonce, 22);
}

export async function changeKey(env: Env, row: ScenarioRow, enabled: boolean) {
  const key = 'room-key:' + row.id;
  if (!enabled) {
    await env.DB.prepare('DELETE FROM meta WHERE key = ?').bind(key).run();
    return null;
  }
  const nonce = randomHex(16);
  await env.DB.prepare('INSERT OR REPLACE INTO meta (key,value) VALUES (?,?)').bind(key,nonce).run();
  return creationKey(env,{...row,access_nonce:nonce});
}

async function newScenarioId(env: Env): Promise<string> {
  for (;;) {
    const id = `sc-${randomHex(4)}`;
    const hit = await env.DB.prepare('SELECT 1 FROM scenarios WHERE id = ?').bind(id).first();
    if (!hit) return id;
  }
}

async function insertRow(env: Env, sc: Scenario, owner: { id: string; name: string | null }, visibility: 'private' | 'public') {
  const now = Date.now();
  sc.updatedAt = now;
  sc.format = SCENARIO_FORMAT;
  return env.DB.prepare('INSERT INTO scenarios (id, owner_id, owner_name, visibility, summary, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(sc.id, owner.id, owner.name, visibility, JSON.stringify(summaryOf(sc)), JSON.stringify(sc), now, now)
    .run();
}

function conflict(): never {
  throw new HttpError(409, '他の画面で変更されました。手元の内容を控えてから最新版を開いてください。', 'conflict');
}

export function checkRevision(row: ScenarioRow, expected: unknown) {
  if (expected == null || Number(expected) !== row.updated_at) conflict();
}

async function saveScenario(env: Env, sc: Scenario, revision: number) {
  sc.updatedAt = Math.max(Date.now(), revision + 1);
  sc.format = SCENARIO_FORMAT;
  const result = await env.DB.prepare('UPDATE scenarios SET data = ?, summary = ?, updated_at = ? WHERE id = ? AND updated_at = ?')
    .bind(JSON.stringify(sc), JSON.stringify(summaryOf(sc)), sc.updatedAt, sc.id, revision)
    .run();
  if (!result.meta.changes) conflict();
}

// ---------------------------------------------------------------- サンプル
export async function ensureSamples(env: Env) {
  const flag = await env.DB.prepare('SELECT value FROM meta WHERE key = ?').bind('samples').first<{ value: string }>();
  if (flag?.value === SAMPLES_VERSION) return;
  const files: { key: string; type: string; body: Uint8Array }[] = [];
  for (const s of SAMPLES) {
    const r = validateScenario(s.scenario);
    if (!r.ok) {
      console.warn('[samples] 読み込めません', s.id, r.errors);
      continue;
    }
    const sc = r.scenario;
    const now = Date.now();
    sc.updatedAt = now;
    sc.format = SCENARIO_FORMAT;
    // 新しいサンプルは追加し、既にあるサンプル（system の持ち物のときだけ）は同梱の最新版に置き換える
    const res = await env.DB.prepare(
      `INSERT INTO scenarios (id, owner_id, owner_name, visibility, summary, data, created_at, updated_at) VALUES (?, ?, ?, 'public', ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET owner_name = excluded.owner_name, data = excluded.data, summary = excluded.summary, updated_at = excluded.updated_at WHERE scenarios.owner_id = ?`,
    )
      .bind(sc.id, SYSTEM_OWNER, APP_NAME + 'サンプル', JSON.stringify(summaryOf(sc)), JSON.stringify(sc), now, now, SYSTEM_OWNER)
      .run();
    if (res.meta.changes) {
      for (const [file, a] of Object.entries(s.assets)) {
        files.push({ key: assetKey(s.id, file), type: a.type, body: a.text != null ? enc.encode(a.text) : b64ToBytes(a.b64 ?? '') });
      }
    }
  }
  // 素材は50個ほどあり、1つずつ保存すると一覧が出るまで20秒かかるので、まとめて保存する。
  // 保存できない物があっても一覧は出し、次に一覧を開いた時にやり直す。
  const saved = await Promise.allSettled(files.map((a) => env.MEDIA_KV.put(a.key, a.body, { metadata: { type: a.type } })));
  if (saved.some((r) => r.status === 'rejected')) return;
  await env.DB.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').bind('samples', SAMPLES_VERSION).run();
}

// ---------------------------------------------------------------- 一覧
export async function listScenarios(env: Env, user: User | null, admin: boolean): Promise<ScenarioListItem[]> {
  await ensureSamples(env);
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.owner_id, s.owner_name, s.visibility, s.summary, s.updated_at, e.user_id AS editor_id, k.value AS access_nonce
      FROM scenarios s LEFT JOIN scenario_editors e ON s.id = e.scenario_id AND e.user_id = ?
      LEFT JOIN meta k ON k.key = 'room-key:' || s.id
      WHERE s.visibility = 'public' OR s.owner_id = ? OR e.user_id IS NOT NULL
      ORDER BY (s.owner_id = ?) DESC, (e.user_id IS NOT NULL) DESC, s.updated_at DESC${user ? ' LIMIT 300' : ''}`,
  )
    .bind(user?.id ?? null, user?.id ?? null, user?.id ?? null)
    .all<Omit<ScenarioRow, 'data' | 'created_at'>>();
  const out: ScenarioListItem[] = [];
  for (const r of results) {
    const s = JSON.parse(r.summary) as StoredSummary;
    // プレイ用一覧には、公開中かつ作成の手段がある作品だけを返す。
    if (!user && (r.visibility !== 'public' || (s.gmMode === 'gm' && !r.access_nonce))) continue;
    out.push({
      id: r.id,
      title: s.title,
      languages: s.languages,
      shortTitle: s.shortTitle,
      description: s.description,
      author: s.author,
      playersMin: s.playersMin,
      playersMax: s.playersMax,
      durationMin: s.durationMin,
      gmMode: s.gmMode,
      cover: s.coverFile ? await mediaUrl(env, r.id, s.coverFile) : undefined,
      updatedAt: r.updated_at,
      phaseCount: s.phaseCount,
      visibility: r.visibility === 'public' ? 'public' : 'private',
      mine: r.owner_id === user?.id,
      canEdit: !!user && canEdit(user, r, admin),
      shared: !!user && r.editor_id === user.id,
      keyRequired: !!r.access_nonce,
      ownerName: user ? r.owner_name ?? undefined : undefined,
    });
  }
  return out;
}

export async function assetUrls(env: Env, sc: Scenario): Promise<Record<string, string>> {
  return Object.fromEntries(await mediaMap(env, sc));
}

// 部屋の本文や参加者の名前は読み出さず、テスト卓を除いて集計する。
export async function statistics(env: Env, id: string) {
  const filter = ' FROM rooms WHERE scenario_id = ? AND test = 0';
  const queries = [
    `SELECT count(*) AS total, count(json_extract(data,'$.startedAt')) AS started,
       count(CASE WHEN status='ended' THEN 1 END) AS completed, count(guild_id) AS discord,
       avg(CASE WHEN status='ended' THEN json_extract(data,'$.endedAt') - json_extract(data,'$.startedAt') END) AS duration` + filter,
    `SELECT coalesce(json_extract(data,'$.endingPhase'), '') AS id, count(*) AS count` + filter + " AND status='ended' GROUP BY 1",
    `SELECT json_extract(data,'$.scenario.phases[' || json_extract(data,'$.phaseIndex') || '].id') AS id, count(*) AS count`
       + filter + " AND status='playing' AND json_extract(data,'$.phaseIndex') >= 0 GROUP BY 1",
    `SELECT (SELECT count(*) FROM json_each(rooms.data,'$.members') m WHERE json_extract(m.value,'$.role')='player') AS id,
       count(*) AS count` + filter + " AND status!='lobby' GROUP BY 1",
  ];
  const [summary, endings, active, players] = await env.DB.batch(queries.map(q => env.DB.prepare(q).bind(id)));
  return { ...summary.results[0] as Record<string, number>, endings: endings.results, active: active.results, players: players.results };
}

// ---------------------------------------------------------------- 作成・複製・削除
export async function createNew(env: Env, user: User, title: string, template: ScenarioTemplate): Promise<Scenario> {
  const sc = createScenario(await newScenarioId(env), title || '新しいシナリオ', template);
  await insertRow(env, sc, { id: user.id, name: user.name }, 'private');
  return sc;
}

async function copyAssets(env: Env, fromId: string, toId: string, assets: Asset[]) {
  for (const a of assets) {
    const obj = await env.MEDIA_KV.getWithMetadata<{ type?: string }>(assetKey(fromId, a.file), 'arrayBuffer');
    if (obj.value) await env.MEDIA_KV.put(assetKey(toId, a.file), obj.value, { metadata: obj.metadata ?? {} });
  }
}

export async function duplicate(env: Env, user: User, row: ScenarioRow): Promise<Scenario> {
  const src = parseScenario(row);
  const sc = structuredClone(src);
  sc.id = await newScenarioId(env);
  sc.meta.title = `${sc.meta.title}（コピー）`;
  await copyAssets(env, src.id, sc.id, src.assets);
  await insertRow(env, sc, { id: user.id, name: user.name }, 'private');
  return sc;
}

export async function remove(env: Env, row: ScenarioRow) {
  const sc = parseScenario(row);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM scenarios WHERE id = ?').bind(row.id),
    env.DB.prepare('DELETE FROM scenario_history WHERE scenario_id = ?').bind(row.id),
    env.DB.prepare('DELETE FROM meta WHERE key = ?').bind('room-key:' + row.id),
  ]);
  for (const a of sc.assets) await env.MEDIA_KV.delete(assetKey(row.id, a.file));
}

export async function setVisibility(env: Env, row: ScenarioRow, visibility: 'private' | 'public') {
  await env.DB.prepare('UPDATE scenarios SET visibility = ? WHERE id = ?').bind(visibility, row.id).run();
}

// ---------------------------------------------------------------- 保存（エディター）
export async function saveFromEditor(env: Env, row: ScenarioRow, payload: unknown): Promise<Scenario> {
  checkRevision(row, (payload as Scenario | null)?.updatedAt);
  const current = parseScenario(row);
  const r = validateScenario({ ...(payload as object), id: row.id });
  if (!r.ok) throw new HttpError(400, `保存できませんでした\n${r.errors.join('\n')}`);
  const sc = r.scenario;
  // ファイルの実体・種別は素材APIで管理。表示名と再生設定は編集可。
  const sent = new Map(sc.assets.map((a) => [a.id, a]));
  sc.assets = current.assets.map((a) => {
    const p = sent.get(a.id);
    return p ? { ...p, id: a.id, kind: a.kind, file: a.file } : a;
  });
  await saveScenario(env, sc, row.updated_at);
  return sc;
}

// ---------------------------------------------------------------- 読込・書き出し
function prepareAssets(sc: Scenario) {
  const files = new Set<string>();
  const uploads: { key:string; type:string; base64:string }[] = [];
  for (const asset of sc.assets as (Asset & { data?: unknown })[]) {
    const { file, data } = asset;
    const label = '素材「' + asset.name + '」';
    const key = assetKey(sc.id, file);
    if (file.includes('..') || /[\\:?#%\u0000-\u001f\u007f\ud800-\udfff]/u.test(file) ||
        file.split('/').some(part => !part.trim() || part === '.') || enc.encode(key).length > 512) {
      throw new HttpError(400, label + 'のファイル名が正しくありません。相対パスで指定してください');
    }
    if (files.has(file)) throw new HttpError(400, label + 'のファイル名が重複しています');
    files.add(file);
    // 素材なしで書き出したJSONにもファイル名と種別は含まれる。
    const header = typeof data === 'string' && /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,/i.exec(data);
    const type = importedMediaType(asset, header ? header[1] : undefined);
    if (!type) throw new HttpError(400, label + 'の形式を確認してください。画像・音声・動画・PDFの種別と拡張子を合わせてください');
    if (data === undefined) continue;
    if (typeof data !== 'string' || !header) throw new HttpError(400, label + 'のデータ形式が正しくありません');
    delete asset.data;
    // 全件を検査してから1件ずつ復号する。展開済みの素材をまとめてメモリに持たない。
    const base64 = data.slice(header[0].length);
    if (base64.length > Math.ceil(MAX_ASSET_BYTES / 3) * 4) throw new HttpError(400, label + 'が大きすぎます（24MBまで）');
    const body = base64.replace(/={1,2}$/, '');
    if (!body || body.length % 4 === 1 || (body.length !== base64.length && base64.length % 4 !== 0) || /[^a-zA-Z0-9+/]/.test(body)) {
      throw new HttpError(400, label + 'のBase64データが正しくありません');
    }
    uploads.push({ key, type, base64 });
  }
  return uploads;
}

export async function importJson(env: Env, user: User, input: unknown): Promise<Scenario> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'JSONの形式が正しくありません');
  const r = validateScenario({ ...input, id:'import' });
  if (!r.ok) throw new HttpError(400, `JSONを読み込めませんでした\n${r.errors.join('\n')}`);
  const sc = r.scenario;
  sc.id = await newScenarioId(env);
  const uploads = prepareAssets(sc);
  const saved: string[] = [];
  try {
    for (const { key, type, base64 } of uploads) {
      let bytes: Uint8Array;
      try { bytes = b64ToBytes(base64); }
      catch { throw new HttpError(400, '素材のBase64データが正しくありません'); }
      await env.MEDIA_KV.put(key, bytes, { metadata: { type } });
      saved.push(key);
    }
    await insertRow(env, sc, { id: user.id, name: user.name }, 'private');
  } catch (error) {
    await Promise.allSettled(saved.map(key => env.MEDIA_KV.delete(key)));
    throw error;
  }
  return sc;
}

export async function exportJson(env: Env, row: ScenarioRow, withAssets: boolean): Promise<unknown> {
  const sc = parseScenario(row) as Scenario & { assets: Array<Asset & { data?: string }> };
  if (!withAssets) return sc;
  for (const a of sc.assets) {
    const obj = await env.MEDIA_KV.getWithMetadata<{ type?: string }>(assetKey(row.id, a.file), 'arrayBuffer');
    if (!obj.value) continue;
    const type = obj.metadata?.type ?? EXT_TYPES[extOf(a.file)] ?? 'application/octet-stream';
    a.data = `data:${type};base64,${bytesToB64(new Uint8Array(obj.value))}`;
  }
  return sc;
}

// ---------------------------------------------------------------- 素材
export async function addAsset(env: Env, row: ScenarioRow, filename: string, body: ArrayBuffer, mime: string | null) {
  const t = detectMediaType(mime, filename);
  if (!t) throw new HttpError(400, '対応していないファイル形式です。画像・音声・動画・PDFを選んでください');
  if (body.byteLength > MAX_ASSET_BYTES) throw new HttpError(400, 'ファイルが大きすぎます（24MBまで）');
  const file = `assets/${newId('f')}${t.ext}`;
  await env.MEDIA_KV.put(assetKey(row.id, file), body, { metadata: { type: t.type } });
  const sc = parseScenario(row);
  let base = filename.replace(/\.[^.]+$/, '').trim() || '素材';
  const names = new Set(sc.assets.map((a) => a.name));
  if (names.has(base)) {
    let i = 2;
    while (names.has(`${base}_${i}`)) i++;
    base = `${base}_${i}`;
  }
  const asset: Asset = { id: newId('as'), name: base, kind: t.kind, file };
  sc.assets.push(asset);
  try {
    await saveScenario(env, sc, row.updated_at);
  } catch (e) {
    if (e instanceof HttpError && e.status === 409) await env.MEDIA_KV.delete(assetKey(row.id, file));
    throw e;
  }
  return { asset, updatedAt: sc.updatedAt, url: await mediaUrl(env, row.id, file) };
}

export async function removeAsset(env: Env, row: ScenarioRow, assetId: string) {
  const sc = parseScenario(row);
  const a = sc.assets.find((x) => x.id === assetId);
  if (!a) return row.updated_at;
  sc.assets = sc.assets.filter((x) => x.id !== assetId);
  await saveScenario(env, sc, row.updated_at);
  await env.MEDIA_KV.delete(assetKey(row.id, a.file));
  return sc.updatedAt;
}

// ---------------------------------------------------------------- 保存履歴
export async function snapshot(env: Env, row: ScenarioRow, label?: string) {
  await env.DB.prepare('INSERT INTO scenario_history (scenario_id, ts, label, data) VALUES (?, ?, ?, ?)').bind(row.id, Date.now(), label ?? null, row.data).run();
  await env.DB.prepare(
    'DELETE FROM scenario_history WHERE scenario_id = ? AND id NOT IN (SELECT id FROM scenario_history WHERE scenario_id = ? ORDER BY ts DESC LIMIT 30)',
  )
    .bind(row.id, row.id)
    .run();
}

export async function history(env: Env, id: string) {
  const { results } = await env.DB.prepare(
    "SELECT ts, label, json_extract(data, '$.meta.title') AS title FROM scenario_history WHERE scenario_id = ? ORDER BY ts DESC LIMIT 30",
  )
    .bind(id)
    .all<{ ts: number; label: string | null; title: string | null }>();
  return results.map((r) => ({ ts: r.ts, label: r.label ?? undefined, title: r.title ?? '' }));
}

export async function restore(env: Env, row: ScenarioRow, ts: number): Promise<Scenario> {
  const h = await env.DB.prepare('SELECT data FROM scenario_history WHERE scenario_id = ? AND ts = ?').bind(row.id, ts).first<{ data: string }>();
  if (!h) throw new HttpError(404, '保存履歴が見つかりません');
  const r = validateScenario({ ...JSON.parse(h.data), id: row.id });
  if (!r.ok) throw new HttpError(400, `復元できませんでした\n${r.errors.join('\n')}`);
  await snapshot(env, row, '復元する前の状態');
  // 素材は今ある物を正とする
  const current = parseScenario(row);
  const known = new Set(current.assets.map((a) => a.id));
  r.scenario.assets = [...r.scenario.assets.filter((a) => known.has(a.id)), ...current.assets.filter((a) => !r.scenario.assets.some((x) => x.id === a.id))];
  await saveScenario(env, r.scenario, row.updated_at);
  return r.scenario;
}
