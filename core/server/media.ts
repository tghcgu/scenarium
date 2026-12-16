// 素材（画像・音声）は KV に保存し、推測できない署名付きURLでだけ配る
import type { Asset, Scenario } from '../../shared/scenario';
import { findAsset } from '../../shared/scenario';
import type { Ctx, Env } from './env';
import { hmac, safeEqual, secretOf } from './util';

export const assetKey = (scenarioId: string, file: string) => `a/${scenarioId}/${file}`;
export const MAX_ASSET_BYTES = 24 * 1024 * 1024;

export const MEDIA_TYPES: Record<string, { ext: string; kind: Asset['kind'] }> = {
  'application/pdf': { ext: '.pdf', kind: 'pdf' },
  'video/mp4': { ext: '.mp4', kind: 'video' },
  'video/webm': { ext: '.webm', kind: 'video' },
  'video/ogg': { ext: '.ogv', kind: 'video' },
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

export const EXT_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.ogv': 'video/ogg',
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

export function extOf(name: string) {
  const m = /\.[A-Za-z0-9]+$/.exec(name);
  return m ? m[0].toLowerCase() : '';
}

export function detectMediaType(mime: string | null, filename: string) {
  const m = (mime ?? '').split(';')[0].trim().toLowerCase();
  if (Object.hasOwn(MEDIA_TYPES, m)) return { ...MEDIA_TYPES[m], type: m === 'audio/mp3' ? 'audio/mpeg' : m };
  const t = EXT_TYPES[extOf(filename)];
  return t ? { ...MEDIA_TYPES[t], type: t } : null;
}

/** 取り込みでは指定されたMIMEが不明でも拡張子から補完しない。WebMは音声と動画で拡張子が同じ。 */
export function importedMediaType(asset: Asset, mime?: string) {
  const fileType = detectMediaType(null, asset.file);
  if (!fileType) return null;
  if (mime === undefined && asset.kind === 'video' && fileType.ext === '.webm') mime = 'video/webm';
  const type = mime === undefined ? fileType : detectMediaType(mime, '');
  return type?.kind === asset.kind && type.ext === fileType.ext ? type.type : null;
}

async function sign(env: Env, scenarioId: string, file: string) {
  return hmac(secretOf(env), `media\n${scenarioId}\n${file}`, 24);
}

export async function mediaUrl(env: Env, scenarioId: string, file: string) {
  const encoded = file.split('/').map(encodeURIComponent).join('/');
  return `/media/${encodeURIComponent(scenarioId)}/${await sign(env, scenarioId, file)}/${encoded}`;
}

// 同じシナリオの素材URLは使い回す（Workerのメモリ内キャッシュ）
const mapCache = new Map<string, Map<string, string>>();

/** シナリオの全素材の署名付きURL（asset.id → URL） */
export async function mediaMap(env: Env, sc: Scenario): Promise<Map<string, string>> {
  const key = `${sc.id}|${sc.assets.map((a) => `${a.id}:${a.file}`).join(',')}`;
  const hit = mapCache.get(key);
  if (hit) return hit;
  const map = new Map<string, string>();
  for (const a of sc.assets) map.set(a.id, await mediaUrl(env, sc.id, a.file));
  if (mapCache.size > 200) mapCache.clear();
  mapCache.set(key, map);
  return map;
}

export function resolveMedia(map: Map<string, string>, sc: Scenario, ref: string | null | undefined): string | undefined {
  if (!ref) return undefined;
  if (/^https?:\/\//.test(ref)) return ref;
  const a = findAsset(sc.assets, ref);
  return a ? map.get(a.id) : undefined;
}

/** GET /media/<シナリオID>/<署名>/<ファイル> */
export async function handleMedia(ctx: Ctx): Promise<Response> {
  const url = new URL(ctx.request.url);
  const parts = url.pathname.split('/').filter(Boolean); // media, id, sig, ...file
  if (parts.length < 4 || parts[0] !== 'media') return new Response('not found', { status: 404 });
  const scenarioId = decodeURIComponent(parts[1]);
  const sig = parts[2];
  const file = parts.slice(3).map(decodeURIComponent).join('/');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(scenarioId) || file.includes('..')) return new Response('not found', { status: 404 });
  const expected = await sign(ctx.env, scenarioId, file);
  if (!safeEqual(sig, expected)) return new Response('forbidden', { status: 403 });
  const obj = await ctx.env.MEDIA_KV.getWithMetadata<{ type?: string }>(assetKey(scenarioId, file), 'arrayBuffer');
  if (!obj.value) return new Response('not found', { status: 404 });
  return new Response(obj.value, {
    headers: {
      'content-type': obj.metadata?.type ?? EXT_TYPES[extOf(file)] ?? 'application/octet-stream',
      'cache-control': 'private, max-age=604800, immutable',
      'content-security-policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; media-src 'self'",
      'x-content-type-options': 'nosniff',
    },
  });
}
