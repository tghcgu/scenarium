// シナリオの保存（D1）と素材（KV）
import type { Asset, Scenario, ScenarioListItem, ScenarioTemplate } from '../../shared/scenario';
import { createScenario, findAsset, newId, SCENARIO_FORMAT } from '../../shared/scenario';
import { validateScenario } from '../schema';
import type { User } from './auth';
import type { Env } from './env';
import { assetKey, detectMediaType, EXT_TYPES, extOf, mediaMap, mediaUrl } from './media';
import { SAMPLES, SAMPLES_VERSION } from './samples.gen';
import { b64ToBytes, bytesToB64, enc, HttpError, randomHex } from './util';

export interface ScenarioRow {
  id: string;
  owner_id: string;
  owner_name: string | null;
  visibility: string;
  summary: string;
  data: string;
  created_at: number;
  updated_at: number;
}

export const SYSTEM_OWNER = 'system';

interface StoredSummary {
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

export function canEdit(user: User, row: ScenarioRow, admin: boolean) {
  return row.owner_id === user.id || (admin && row.owner_id === SYSTEM_OWNER);
}

export function canPlay(user: User, row: ScenarioRow) {
  return row.visibility === 'public' || row.owner_id === user.id;
}

export async function getRow(env: Env, id: string): Promise<ScenarioRow> {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new HttpError(404, 'シナリオが見つかりません');
  const row = await env.DB.prepare('SELECT * FROM scenarios WHERE id = ?').bind(id).first<ScenarioRow>();
  if (!row) throw new HttpError(404, 'シナリオが見つかりません');
  return row;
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

export async function saveScenario(env: Env, sc: Scenario) {
  sc.updatedAt = Date.now();
  sc.format = SCENARIO_FORMAT;
  await env.DB.prepare('UPDATE scenarios SET data = ?, summary = ?, updated_at = ? WHERE id = ?')
    .bind(JSON.stringify(sc), JSON.stringify(summaryOf(sc)), sc.updatedAt, sc.id)
    .run();
}

// ---------------------------------------------------------------- サンプル
export async function ensureSamples(env: Env) {
  const flag = await env.DB.prepare('SELECT value FROM meta WHERE key = ?').bind('samples').first<{ value: string }>();
  if (flag?.value === SAMPLES_VERSION) return;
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
       ON CONFLICT(id) DO UPDATE SET data = excluded.data, summary = excluded.summary, updated_at = excluded.updated_at WHERE scenarios.owner_id = ?`,
    )
      .bind(sc.id, SYSTEM_OWNER, '謎卓サンプル', JSON.stringify(summaryOf(sc)), JSON.stringify(sc), now, now, SYSTEM_OWNER)
      .run();
    if (res.meta.changes) {
      for (const [file, a] of Object.entries(s.assets)) {
        const body = a.text != null ? enc.encode(a.text) : b64ToBytes(a.b64 ?? '');
        await env.MEDIA_KV.put(assetKey(s.id, file), body, { metadata: { type: a.type } });
      }
    }
  }
  await env.DB.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').bind('samples', SAMPLES_VERSION).run();
}

// ---------------------------------------------------------------- 一覧
export async function listScenarios(env: Env, user: User, admin: boolean): Promise<ScenarioListItem[]> {
  await ensureSamples(env);
  const { results } = await env.DB.prepare(
    "SELECT id, owner_id, owner_name, visibility, summary, updated_at FROM scenarios WHERE visibility = 'public' OR owner_id = ? ORDER BY (owner_id = ?) DESC, updated_at DESC LIMIT 300",
  )
    .bind(user.id, user.id)
    .all<Omit<ScenarioRow, 'data' | 'created_at'>>();
  const out: ScenarioListItem[] = [];
  for (const r of results) {
    const s = JSON.parse(r.summary) as StoredSummary;
    out.push({
      id: r.id,
      title: s.title,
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
      mine: r.owner_id === user.id,
      canEdit: r.owner_id === user.id || (admin && r.owner_id === SYSTEM_OWNER),
      ownerName: r.owner_name ?? undefined,
    });
  }
  return out;
}

export async function assetUrls(env: Env, sc: Scenario): Promise<Record<string, string>> {
  return Object.fromEntries(await mediaMap(env, sc));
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
  ]);
  for (const a of sc.assets) await env.MEDIA_KV.delete(assetKey(row.id, a.file));
}

export async function setVisibility(env: Env, row: ScenarioRow, visibility: 'private' | 'public') {
  await env.DB.prepare('UPDATE scenarios SET visibility = ? WHERE id = ?').bind(visibility, row.id).run();
}

// ---------------------------------------------------------------- 保存（エディター）
export async function saveFromEditor(env: Env, row: ScenarioRow, payload: unknown): Promise<Scenario> {
  const current = parseScenario(row);
  const r = validateScenario({ ...(payload as object), id: row.id });
  if (!r.ok) throw new HttpError(400, `保存できませんでした\n${r.errors.join('\n')}`);
  const sc = r.scenario;
  // 素材の一覧はアップロード／削除APIが正。ここでは名前の変更だけ受け付ける
  const sent = new Map(sc.assets.map((a) => [a.id, a]));
  sc.assets = current.assets.map((a) => {
    const p = sent.get(a.id);
    return p ? { ...a, name: p.name } : a;
  });
  await saveScenario(env, sc);
  return sc;
}

// ---------------------------------------------------------------- 読込・書き出し
export async function importJson(env: Env, user: User, input: unknown): Promise<Scenario> {
  if (!input || typeof input !== 'object') throw new HttpError(400, 'JSONの形式が正しくありません');
  const raw = structuredClone(input) as Record<string, unknown> & { assets?: Array<Record<string, unknown>> };
  const embedded = new Map<string, string>();
  for (const a of raw.assets ?? []) {
    if (typeof a.data === 'string') embedded.set(String(a.file), a.data);
    delete a.data;
  }
  raw.id = await newScenarioId(env);
  const r = validateScenario(raw);
  if (!r.ok) throw new HttpError(400, `JSONを読み込めませんでした\n${r.errors.join('\n')}`);
  const sc = r.scenario;
  for (const [file, dataUrl] of embedded) {
    const m = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
    if (!m || file.includes('..')) continue;
    await env.MEDIA_KV.put(assetKey(sc.id, file), b64ToBytes(m[2]), { metadata: { type: m[1] } });
  }
  await insertRow(env, sc, { id: user.id, name: user.name }, 'private');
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
export async function addAsset(env: Env, row: ScenarioRow, filename: string, body: ArrayBuffer, mime: string | null): Promise<Asset> {
  const t = detectMediaType(mime, filename);
  if (!t) throw new HttpError(400, '対応していないファイル形式です（画像: png/jpg/gif/webp/svg、音声: mp3/ogg/wav/m4a）');
  if (body.byteLength > 24 * 1024 * 1024) throw new HttpError(400, 'ファイルが大きすぎます（24MBまで）');
  const file = `assets/${newId('f')}${t.ext}`;
  await env.MEDIA_KV.put(assetKey(row.id, file), body, { metadata: { type: t.type } });
  const fresh = await getRow(env, row.id);
  const sc = parseScenario(fresh);
  let base = filename.replace(/\.[^.]+$/, '').trim() || '素材';
  const names = new Set(sc.assets.map((a) => a.name));
  if (names.has(base)) {
    let i = 2;
    while (names.has(`${base}_${i}`)) i++;
    base = `${base}_${i}`;
  }
  const asset: Asset = { id: newId('as'), name: base, kind: t.kind, file };
  sc.assets.push(asset);
  await saveScenario(env, sc);
  return asset;
}

export async function removeAsset(env: Env, row: ScenarioRow, assetId: string) {
  const sc = parseScenario(row);
  const a = sc.assets.find((x) => x.id === assetId);
  if (!a) return;
  sc.assets = sc.assets.filter((x) => x.id !== assetId);
  await saveScenario(env, sc);
  await env.MEDIA_KV.delete(assetKey(row.id, a.file));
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
  await saveScenario(env, r.scenario);
  return r.scenario;
}
