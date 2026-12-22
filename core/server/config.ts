// Discordアプリの設定。Cloudflareの環境変数（DISCORD_TOKEN があればそちらを全部使う）か、
// セットアップ画面（/setup）で保存した値（D1。トークンと Client Secret は APP_SECRET で暗号化）を使う
import type { Env } from './env';
import { b64url, b64urlDecode, enc, secretOf, textOf } from './util';

export const DISCORD_API = 'https://discord.com/api/v10';

/** Discord API の場所。ローカル開発（DEV_LOGIN=1）だけ、テスト用に差し替えられる */
export function apiBase(env: Env) {
  return env.DEV_LOGIN === '1' && env.DISCORD_API_BASE ? env.DISCORD_API_BASE.replace(/\/$/, '') : DISCORD_API;
}

/** Botをサーバーに招待するURL（必要な権限つき） */
export function inviteUrlFor(clientId: string) {
  return `https://discord.com/oauth2/authorize?client_id=${clientId}&scope=bot+applications.commands&permissions=292670480`;
}

interface Stored {
  v: 1;
  clientId: string;
  publicKey: string;
  appName?: string;
  token: string; // 暗号化
  clientSecret: string; // 暗号化
  updatedAt: number;
}

type DiscordValues = Pick<Env, 'DISCORD_CLIENT_ID' | 'DISCORD_PUBLIC_KEY' | 'DISCORD_TOKEN' | 'DISCORD_CLIENT_SECRET'> & { appName?: string };

const META_KEY = 'discord';
let cache: { at: number; value: DiscordValues | null } | null = null;

// ---------------------------------------------------------------- 暗号化（AES-GCM）
let keyCache: { secret: string; key: CryptoKey } | null = null;
async function aesKey(env: Env): Promise<CryptoKey> {
  const secret = secretOf(env);
  if (keyCache?.secret === secret) return keyCache.key;
  const raw = await crypto.subtle.digest('SHA-256', enc.encode(`scenarium-discord-config\n${secret}`));
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  keyCache = { secret, key };
  return key;
}

async function seal(env: Env, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), enc.encode(plain)));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return b64url(out);
}

async function unseal(env: Env, sealed: string): Promise<string> {
  const buf = b64urlDecode(sealed);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, await aesKey(env), buf.slice(12));
  return textOf(new Uint8Array(pt));
}

// ---------------------------------------------------------------- 読み込み
async function loadStored(env: Env, fresh: boolean): Promise<DiscordValues | null> {
  // 設定済みなら1分、未設定なら5秒だけ覚えておく（毎回D1を読まないように）
  if (!fresh && cache && Date.now() - cache.at < (cache.value ? 60_000 : 5_000)) return cache.value;
  let value: DiscordValues | null = null;
  const row = await env.DB.prepare('SELECT value FROM meta WHERE key = ?').bind(META_KEY).first<{ value: string }>();
  if (row?.value) {
    try {
      const s = JSON.parse(row.value) as Stored;
      value = {
        DISCORD_CLIENT_ID: s.clientId,
        DISCORD_PUBLIC_KEY: s.publicKey,
        DISCORD_TOKEN: await unseal(env, s.token),
        DISCORD_CLIENT_SECRET: await unseal(env, s.clientSecret),
        appName: s.appName,
      };
    } catch (e) {
      // APP_SECRET を変えた時など。設定し直してもらう
      console.warn('[config] 保存されたDiscord設定を読めません', e);
      value = null;
    }
  }
  cache = { at: Date.now(), value };
  return value;
}

/** Discordの値を埋めた env を返す（環境変数が優先。無ければセットアップ画面で保存した値） */
export async function withDiscordConfig(env: Env, fresh = false): Promise<Env> {
  if (env.DISCORD_SOURCE === 'env') return env;
  if (env.DISCORD_SOURCE !== 'setup' && env.DISCORD_TOKEN) return { ...env, DISCORD_SOURCE: 'env' };
  // セットアップ画面で保存した値を使う（すでに埋めた env が来たら、埋めた値を外して読み直す）
  const base: Env = {
    ...env,
    DISCORD_CLIENT_ID: undefined,
    DISCORD_PUBLIC_KEY: undefined,
    DISCORD_TOKEN: undefined,
    DISCORD_CLIENT_SECRET: undefined,
    DISCORD_APP_NAME: undefined,
    DISCORD_SOURCE: undefined,
  };
  if (!base.APP_SECRET) return base;
  let stored: DiscordValues | null = null;
  try {
    stored = await loadStored(base, fresh);
  } catch (e) {
    console.warn('[config] 読み込みに失敗', e);
  }
  if (!stored) return base;
  return {
    ...base,
    DISCORD_CLIENT_ID: stored.DISCORD_CLIENT_ID,
    DISCORD_PUBLIC_KEY: stored.DISCORD_PUBLIC_KEY,
    DISCORD_TOKEN: stored.DISCORD_TOKEN,
    DISCORD_CLIENT_SECRET: stored.DISCORD_CLIENT_SECRET,
    DISCORD_APP_NAME: stored.appName,
    DISCORD_SOURCE: 'setup',
  };
}

export async function saveDiscordConfig(env: Env, v: { clientId: string; publicKey: string; appName?: string; token: string; clientSecret: string }) {
  const stored: Stored = {
    v: 1,
    clientId: v.clientId,
    publicKey: v.publicKey,
    appName: v.appName,
    token: await seal(env, v.token),
    clientSecret: await seal(env, v.clientSecret),
    updatedAt: Date.now(),
  };
  await env.DB.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').bind(META_KEY, JSON.stringify(stored)).run();
  cache = {
    at: Date.now(),
    value: { DISCORD_CLIENT_ID: v.clientId, DISCORD_PUBLIC_KEY: v.publicKey, DISCORD_TOKEN: v.token, DISCORD_CLIENT_SECRET: v.clientSecret, appName: v.appName },
  };
}

// ---------------------------------------------------------------- 設定用のリンク（npm run setup が作る、1回だけ使える鍵）
const SETUP_KEY = 'setup_token';

async function sha256hex(s: string) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function checkSetupToken(env: Env, k: string | null | undefined): Promise<boolean> {
  if (!k || k.length < 16) return false;
  const row = await env.DB.prepare('SELECT value FROM meta WHERE key = ?').bind(SETUP_KEY).first<{ value: string }>();
  if (!row?.value) return false;
  try {
    const t = JSON.parse(row.value) as { hash: string; exp: number };
    return t.exp > Date.now() && t.hash === (await sha256hex(k));
  } catch {
    return false;
  }
}

export async function clearSetupToken(env: Env) {
  await env.DB.prepare('DELETE FROM meta WHERE key = ?').bind(SETUP_KEY).run();
}
