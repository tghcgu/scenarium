// シナリオと部屋の保存（data/ フォルダにJSONで保存）
import { randomBytes } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import type { Asset, Scenario, ScenarioTemplate } from '../shared/scenario';
import { createScenario, newId, SCENARIO_FORMAT } from '../shared/scenario';
import type { RoomData } from './engine/room';
import { validateScenario } from './schema';

export function writeJsonAtomic(file: string, data: unknown) {
  const json = JSON.stringify(data);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, json);
  try {
    renameSync(tmp, file);
  } catch {
    writeFileSync(file, json);
    try {
      unlinkSync(tmp);
    } catch {
      /* ignore */
    }
  }
}

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export const MEDIA_TYPES: Record<string, { ext: string; kind: 'image' | 'audio' }> = {
  'image/png': { ext: '.png', kind: 'image' },
  'image/jpeg': { ext: '.jpg', kind: 'image' },
  'image/gif': { ext: '.gif', kind: 'image' },
  'image/webp': { ext: '.webp', kind: 'image' },
  'image/avif': { ext: '.avif', kind: 'image' },
  'image/svg+xml': { ext: '.svg', kind: 'image' },
  'audio/mpeg': { ext: '.mp3', kind: 'audio' },
  'audio/mp3': { ext: '.mp3', kind: 'audio' },
  'audio/ogg': { ext: '.ogg', kind: 'audio' },
  'audio/wav': { ext: '.wav', kind: 'audio' },
  'audio/x-wav': { ext: '.wav', kind: 'audio' },
  'audio/wave': { ext: '.wav', kind: 'audio' },
  'audio/mp4': { ext: '.m4a', kind: 'audio' },
  'audio/x-m4a': { ext: '.m4a', kind: 'audio' },
  'audio/aac': { ext: '.aac', kind: 'audio' },
  'audio/webm': { ext: '.webm', kind: 'audio' },
  'audio/flac': { ext: '.flac', kind: 'audio' },
};

const EXT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.webm': 'audio/webm',
  '.flac': 'audio/flac',
};

export function detectMediaType(mime: string | undefined, filename: string): { ext: string; kind: 'image' | 'audio' } | null {
  const m = (mime ?? '').split(';')[0].trim().toLowerCase();
  if (MEDIA_TYPES[m]) return MEDIA_TYPES[m];
  const ext = path.extname(filename).toLowerCase();
  const t = EXT_TYPES[ext];
  return t ? MEDIA_TYPES[t] : null;
}

export interface HistoryEntry {
  ts: number;
  label?: string;
  title: string;
}

export class ScenarioStore {
  readonly dir: string;
  private cache = new Map<string, Scenario>();

  constructor(
    dataDir: string,
    private samplesDir: string,
  ) {
    this.dir = path.join(dataDir, 'scenarios');
    mkdirSync(this.dir, { recursive: true });
  }

  init() {
    this.installSamples();
    this.loadAll();
  }

  /** samples/ のシナリオを初回だけ data/ にコピー（消した物は戻さない） */
  private installSamples() {
    if (!existsSync(this.samplesDir)) return;
    const markerFile = path.join(this.dir, '.installed-samples.json');
    let installed: string[] = [];
    try {
      installed = JSON.parse(readFileSync(markerFile, 'utf8'));
    } catch {
      installed = [];
    }
    for (const name of readdirSync(this.samplesDir)) {
      const src = path.join(this.samplesDir, name);
      if (!statSync(src).isDirectory() || !existsSync(path.join(src, 'scenario.json'))) continue;
      if (installed.includes(name)) continue;
      const dst = path.join(this.dir, name);
      if (!existsSync(dst)) cpSync(src, dst, { recursive: true });
      installed.push(name);
    }
    writeFileSync(markerFile, JSON.stringify(installed));
  }

  private loadAll() {
    for (const id of readdirSync(this.dir)) {
      if (!ID_RE.test(id)) continue;
      const file = path.join(this.dir, id, 'scenario.json');
      if (!existsSync(file)) continue;
      try {
        const json = JSON.parse(readFileSync(file, 'utf8'));
        json.id = id;
        const r = validateScenario(json);
        if (r.ok) this.cache.set(id, r.scenario);
        else console.warn(`[scenario] ${id} を読み込めませんでした:`, r.errors.join(' / '));
      } catch (e) {
        console.warn(`[scenario] ${id} を読み込めませんでした:`, e);
      }
    }
  }

  list(): Scenario[] {
    return [...this.cache.values()].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  }

  get(id: string): Scenario | undefined {
    return this.cache.get(id);
  }

  scenarioDir(id: string): string {
    if (!ID_RE.test(id)) throw new Error('不正なシナリオIDです');
    return path.join(this.dir, id);
  }

  /** シナリオフォルダ内のファイルの絶対パス（フォルダの外は拒否） */
  filePath(id: string, file: string): string | null {
    const base = this.scenarioDir(id);
    const abs = path.resolve(base, file);
    if (!abs.startsWith(base + path.sep)) return null;
    return abs;
  }

  save(sc: Scenario) {
    sc.updatedAt = Date.now();
    sc.format = SCENARIO_FORMAT;
    const dir = this.scenarioDir(sc.id);
    mkdirSync(path.join(dir, 'assets'), { recursive: true });
    writeJsonAtomic(path.join(dir, 'scenario.json'), sc);
    this.cache.set(sc.id, sc);
  }

  newScenarioId(): string {
    let id: string;
    do id = `sc-${randomBytes(4).toString('hex')}`;
    while (this.cache.has(id) || existsSync(path.join(this.dir, id)));
    return id;
  }

  create(title: string, template: ScenarioTemplate): Scenario {
    const sc = createScenario(this.newScenarioId(), title || '新しいシナリオ', template);
    this.save(sc);
    return sc;
  }

  duplicate(id: string): Scenario | undefined {
    const src = this.cache.get(id);
    if (!src) return undefined;
    const nid = this.newScenarioId();
    const srcAssets = path.join(this.scenarioDir(id), 'assets');
    const dstDir = this.scenarioDir(nid);
    mkdirSync(dstDir, { recursive: true });
    if (existsSync(srcAssets)) cpSync(srcAssets, path.join(dstDir, 'assets'), { recursive: true });
    const sc = structuredClone(src);
    sc.id = nid;
    sc.meta.title = `${sc.meta.title}（コピー）`;
    this.save(sc);
    return sc;
  }

  delete(id: string) {
    rmSync(this.scenarioDir(id), { recursive: true, force: true });
    this.cache.delete(id);
  }

  /** JSON読込。素材が data URL で埋め込まれていればファイルに戻す */
  importScenario(input: unknown): { ok: true; scenario: Scenario } | { ok: false; errors: string[] } {
    if (!input || typeof input !== 'object') return { ok: false, errors: ['JSONの形式が正しくありません'] };
    const raw = structuredClone(input) as Record<string, unknown> & { id?: string; assets?: Array<Record<string, unknown>> };
    const embedded = new Map<string, string>();
    for (const a of raw.assets ?? []) {
      if (typeof a.data === 'string') embedded.set(String(a.file), a.data);
      delete a.data;
    }
    const wantedId = typeof raw.id === 'string' && ID_RE.test(raw.id) && !this.cache.has(raw.id) ? raw.id : this.newScenarioId();
    raw.id = wantedId;
    const r = validateScenario(raw);
    if (!r.ok) return r;
    const sc = r.scenario;
    const dir = this.scenarioDir(sc.id);
    mkdirSync(path.join(dir, 'assets'), { recursive: true });
    for (const [file, dataUrl] of embedded) {
      const m = /^data:[^;]+;base64,(.+)$/.exec(dataUrl);
      const abs = this.filePath(sc.id, file);
      if (m && abs) {
        mkdirSync(path.dirname(abs), { recursive: true });
        writeFileSync(abs, Buffer.from(m[1], 'base64'));
      }
    }
    this.save(sc);
    return { ok: true, scenario: sc };
  }

  /** 素材込みJSON（素材を data URL で埋め込む） */
  exportWithAssets(id: string): unknown {
    const sc = this.cache.get(id);
    if (!sc) return undefined;
    const copy = structuredClone(sc) as Scenario & { assets: Array<Asset & { data?: string }> };
    for (const a of copy.assets) {
      const abs = this.filePath(id, a.file);
      if (!abs || !existsSync(abs)) continue;
      const type = EXT_TYPES[path.extname(abs).toLowerCase()] ?? 'application/octet-stream';
      a.data = `data:${type};base64,${readFileSync(abs).toString('base64')}`;
    }
    return copy;
  }

  addAsset(id: string, originalName: string, buf: Buffer, mime: string | undefined): Asset {
    const sc = this.cache.get(id);
    if (!sc) throw new Error('シナリオが見つかりません');
    const type = detectMediaType(mime, originalName);
    if (!type) throw new Error('対応していないファイル形式です（画像: png/jpg/gif/webp/svg、音声: mp3/ogg/wav/m4a）');
    const fileName = `${newId('f')}${type.ext}`;
    const dir = path.join(this.scenarioDir(id), 'assets');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, fileName), buf);
    let base = path.basename(originalName, path.extname(originalName)).trim() || '素材';
    const names = new Set(sc.assets.map((a) => a.name));
    if (names.has(base)) {
      let i = 2;
      while (names.has(`${base}_${i}`)) i++;
      base = `${base}_${i}`;
    }
    const asset: Asset = { id: newId('as'), name: base, kind: type.kind, file: `assets/${fileName}` };
    sc.assets.push(asset);
    this.save(sc);
    return asset;
  }

  removeAsset(id: string, assetId: string) {
    const sc = this.cache.get(id);
    if (!sc) return;
    const a = sc.assets.find((x) => x.id === assetId);
    if (!a) return;
    sc.assets = sc.assets.filter((x) => x.id !== assetId);
    const abs = this.filePath(id, a.file);
    if (abs && existsSync(abs)) rmSync(abs, { force: true });
    this.save(sc);
  }

  snapshot(id: string, label?: string) {
    const sc = this.cache.get(id);
    if (!sc) return;
    const dir = path.join(this.scenarioDir(id), 'history');
    mkdirSync(dir, { recursive: true });
    writeJsonAtomic(path.join(dir, `${Date.now()}.json`), { label, scenario: sc });
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .sort();
    while (files.length > 30) rmSync(path.join(dir, files.shift()!), { force: true });
  }

  history(id: string): HistoryEntry[] {
    const dir = path.join(this.scenarioDir(id), 'history');
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f) => /^\d+\.json$/.test(f))
      .sort()
      .reverse()
      .map((f) => {
        try {
          const j = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
          return { ts: Number(f.replace('.json', '')), label: j.label, title: j.scenario?.meta?.title ?? '' };
        } catch {
          return { ts: Number(f.replace('.json', '')), title: '(読めません)' };
        }
      });
  }

  restore(id: string, ts: number): { ok: true; scenario: Scenario } | { ok: false; errors: string[] } {
    const file = path.join(this.scenarioDir(id), 'history', `${Math.floor(ts)}.json`);
    if (!existsSync(file)) return { ok: false, errors: ['保存履歴が見つかりません'] };
    const j = JSON.parse(readFileSync(file, 'utf8'));
    const r = validateScenario({ ...j.scenario, id });
    if (!r.ok) return r;
    this.snapshot(id, '復元する前の状態');
    this.save(r.scenario);
    return r;
  }
}

export class RoomStore {
  readonly dir: string;
  constructor(dataDir: string) {
    this.dir = path.join(dataDir, 'rooms');
    mkdirSync(this.dir, { recursive: true });
  }
  loadAll(): RoomData[] {
    const out: RoomData[] = [];
    for (const f of readdirSync(this.dir)) {
      if (!/^[a-f0-9]+\.json$/.test(f)) continue;
      try {
        out.push(JSON.parse(readFileSync(path.join(this.dir, f), 'utf8')));
      } catch (e) {
        console.warn(`[room] ${f} を読み込めませんでした`, e);
      }
    }
    return out;
  }
  save(d: RoomData) {
    writeJsonAtomic(path.join(this.dir, `${d.id}.json`), d);
  }
  delete(id: string) {
    if (!/^[a-f0-9]+$/.test(id)) return;
    rmSync(path.join(this.dir, `${id}.json`), { force: true });
  }
}
