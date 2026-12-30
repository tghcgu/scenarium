// Discordの作者アカウントと、遊ぶためのブラウザセッション
import { apiBase, inviteUrlFor } from './config';
import type { Ctx, Env } from './env';
import { b64url, b64urlDecode, enc, hmac, HttpError, isLocalhost, json, parseCookies, randomHex, safeEqual, secretOf, serializeCookie, textOf } from './util';

export interface User {
  id: string; // DiscordのユーザーID、またはブラウザ用のランダムなID
  name: string;
  avatar?: string;
  /** ブラウザ専用の参加者・主催者。作品編集・管理の権限はない。 */
  guest?: boolean;
}

const SESSION = 'nz_session';
const PLAY_SESSION = 'sc_play';
const OAUTH = 'nz_oauth';
const SESSION_DAYS = 30;

function secure(req: Request) {
  return new URL(req.url).protocol === 'https:';
}

export async function makeSession(env: Env, user: User): Promise<string> {
  const payload = b64url(enc.encode(JSON.stringify({ ...user, exp: Date.now() + SESSION_DAYS * 86400_000 })));
  const sig = await hmac(secretOf(env), `session\n${payload}`);
  return `${payload}.${sig}`;
}

async function readSession(ctx: Ctx, raw?: string): Promise<User | null> {
  if (!raw || !ctx.env.APP_SECRET) return null;
  const [payload, sig] = raw.split('.');
  if (!payload || !sig) return null;
  const expected = await hmac(ctx.env.APP_SECRET, `session\n${payload}`);
  if (!safeEqual(sig, expected)) return null;
  try {
    const data = JSON.parse(textOf(b64urlDecode(payload))) as User & { exp: number };
    if (!data.id || data.exp < Date.now()) return null;
    return { id: data.id, name: data.name, avatar: data.avatar, ...(data.guest === true ? { guest: true } : {}) };
  } catch {
    return null;
  }
}

export function isBrowserGuest(user: User | null): boolean {
  return user?.guest === true && user.id.startsWith('web-');
}

// 作者としてログインしても、その前に遊んだ席のCookieを上書きしない。
export async function getUser(ctx: Ctx): Promise<User | null> {
  const cookies = parseCookies(ctx.request.headers.get('cookie'));
  const author = await readSession(ctx, cookies[SESSION]);
  if (author && !author.guest) return author;
  const player = await readSession(ctx, cookies[PLAY_SESSION]);
  return isBrowserGuest(player) ? player : author;
}

export function newBrowserGuest(): User {
  return { id: 'web-' + randomHex(20), name: '参加者', guest: true };
}

/** Discordでログインした人だけ（シナリオの作成・編集、管理） */
export async function requireUser(ctx: Ctx): Promise<User> {
  const u = await getUser(ctx);
  if (!u || u.guest) throw new HttpError(401, 'Discordでログインしてください', 'login');
  return u;
}

/** 部屋で遊ぶ人（ブラウザ参加者を含む） */
export async function requirePlayer(ctx: Ctx): Promise<User> {
  const u = await getUser(ctx);
  if (!u) throw new HttpError(401, '部屋に入り直してください', 'entry');
  return u;
}

/** ブラウザ用には参加専用の署名済みCookieだけを発行する。 */
export async function playSession(ctx: Ctx, user: User, body: unknown): Promise<Response> {
  if (!isBrowserGuest(user)) throw new HttpError(403, 'この参加方法は利用できません');
  const session = await makeSession(ctx.env, user);
  return json(body, 200, { 'set-cookie': serializeCookie(PLAY_SESSION, session, { maxAge: SESSION_DAYS * 86400, secure: secure(ctx.request) }) });
}

export function avatarUrl(id: string, avatar?: string | null) {
  if (avatar) return `https://cdn.discordapp.com/avatars/${id}/${avatar}.png?size=128`;
  let n = 0;
  try {
    n = Number((BigInt(id) >> 22n) % 6n);
  } catch {
    n = 0;
  }
  return `https://cdn.discordapp.com/embed/avatars/${n}.png`;
}

export function discordLoginReady(env: Env) {
  return !!(env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET && env.APP_SECRET);
}

export function discordBotReady(env: Env) {
  return !!(env.DISCORD_CLIENT_ID && env.DISCORD_TOKEN && env.DISCORD_PUBLIC_KEY);
}

export function devLoginAllowed(ctx: Ctx) {
  return ctx.env.DEV_LOGIN === '1' && isLocalhost(ctx.request);
}

// ---------------------------------------------------------------- 管理者
let ownerCache: { ids: string[]; at: number; name?: string } | null = null;

/** Discordアプリの今の名前（後から名前を変えても、10分ほどで表示が追いつく） */
export function currentAppName(env: Env) {
  return ownerCache?.name ?? env.DISCORD_APP_NAME ?? null;
}

/** Discordアプリを設定し直した時に呼ぶ（持ち主＝管理者を取り直す） */
export function resetOwnerCache() {
  ownerCache = null;
}

export async function adminIds(env: Env): Promise<Set<string>> {
  const ids = new Set((env.ADMIN_DISCORD_IDS ?? '').split(/[,\s]+/).filter(Boolean));
  if (env.DISCORD_TOKEN && (!ownerCache || Date.now() - ownerCache.at > 10 * 60_000)) {
    try {
      const res = await fetch(`${apiBase(env)}/oauth2/applications/@me`, { headers: { Authorization: `Bot ${env.DISCORD_TOKEN}` } });
      if (res.ok) {
        const app = (await res.json()) as { name?: string; owner?: { id: string }; team?: { members?: { user: { id: string } }[] } };
        const list = [app.owner?.id, ...(app.team?.members ?? []).map((m) => m.user.id)].filter((x): x is string => !!x);
        ownerCache = { ids: list, at: Date.now(), name: app.name };
      }
    } catch {
      /* 取れなければ設定値だけ */
    }
  }
  for (const id of ownerCache?.ids ?? []) ids.add(id);
  return ids;
}

export async function isAdmin(env: Env, user: User | null) {
  if (!user || user.guest) return false;
  if (user.id.startsWith('dev-')) return user.id === 'dev-admin';
  return (await adminIds(env)).has(user.id);
}

// ---------------------------------------------------------------- ハンドラー
function safeReturn(path: string | null) {
  return path && path.startsWith('/') && !path.startsWith('//') ? path : '/';
}

export async function handleLogin(ctx: Ctx): Promise<Response> {
  const url = new URL(ctx.request.url);
  if (!discordLoginReady(ctx.env)) throw new HttpError(503, 'Discordログインがまだ設定されていません（管理者向け：設定用のリンクから設定してください）');
  const state = randomHex(16);
  const ret = safeReturn(url.searchParams.get('return'));
  const redirect = `${url.origin}/api/auth/callback`;
  const auth = new URL('https://discord.com/oauth2/authorize');
  auth.searchParams.set('response_type', 'code');
  auth.searchParams.set('client_id', ctx.env.DISCORD_CLIENT_ID!);
  auth.searchParams.set('scope', 'identify');
  auth.searchParams.set('redirect_uri', redirect);
  auth.searchParams.set('state', state);
  auth.searchParams.set('prompt', 'none');
  return new Response(null, {
    status: 302,
    headers: {
      location: auth.toString(),
      'set-cookie': serializeCookie(OAUTH, `${state}|${ret}`, { maxAge: 600, secure: secure(ctx.request) }),
    },
  });
}

export async function handleCallback(ctx: Ctx): Promise<Response> {
  const url = new URL(ctx.request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const saved = parseCookies(ctx.request.headers.get('cookie'))[OAUTH] ?? '';
  const [savedState, ret] = saved.split('|');
  if (url.searchParams.get('error')) return redirectHome(ctx, '/?login=cancelled');
  if (!code || !state || !savedState || !safeEqual(state, savedState)) throw new HttpError(400, 'ログインの確認に失敗しました。もう一度お試しください');
  const tokenRes = await fetch(`${apiBase(ctx.env)}/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: ctx.env.DISCORD_CLIENT_ID!,
      client_secret: ctx.env.DISCORD_CLIENT_SECRET!,
      grant_type: 'authorization_code',
      code,
      redirect_uri: `${url.origin}/api/auth/callback`,
    }),
  });
  if (!tokenRes.ok) throw new HttpError(400, 'Discordとの連携に失敗しました（リダイレクトURLの登録を確認してください）');
  const token = (await tokenRes.json()) as { access_token: string };
  const meRes = await fetch(`${apiBase(ctx.env)}/users/@me`, { headers: { Authorization: `Bearer ${token.access_token}` } });
  if (!meRes.ok) throw new HttpError(400, 'Discordのユーザー情報を取得できませんでした');
  const me = (await meRes.json()) as { id: string; username: string; global_name?: string | null; avatar?: string | null };
  const user: User = { id: me.id, name: me.global_name || me.username, avatar: avatarUrl(me.id, me.avatar) };
  const session = await makeSession(ctx.env, user);
  const headers = new Headers({ location: safeReturn(ret) });
  headers.append('set-cookie', serializeCookie(SESSION, session, { maxAge: SESSION_DAYS * 86400, secure: secure(ctx.request) }));
  headers.append('set-cookie', serializeCookie(OAUTH, '', { maxAge: 0, secure: secure(ctx.request) }));
  return new Response(null, { status: 302, headers });
}

function redirectHome(_ctx: Ctx, to: string) {
  return new Response(null, { status: 302, headers: { location: to } });
}

export async function handleLogout(ctx: Ctx): Promise<Response> {
  return json({ ok: true }, 200, { 'set-cookie': serializeCookie(SESSION, '', { maxAge: 0, secure: secure(ctx.request) }) });
}

/** ローカル開発用の仮ログイン（DEV_LOGIN=1 かつ localhost の時だけ） */
export async function handleDevLogin(ctx: Ctx): Promise<Response> {
  if (!devLoginAllowed(ctx)) throw new HttpError(404, 'not found');
  const url = new URL(ctx.request.url);
  const name = (url.searchParams.get('name') || 'テスト').slice(0, 32);
  const id = url.searchParams.get('id') || `dev-${name}`;
  const user: User = { id: id.startsWith('dev-') ? id : `dev-${id}`, name };
  const session = await makeSession(ctx.env, user);
  const ret = safeReturn(url.searchParams.get('return'));
  return new Response(null, { status: 302, headers: { location: ret, 'set-cookie': serializeCookie(SESSION, session, { maxAge: 86400, secure: false }) } });
}

export async function handleMe(ctx: Ctx): Promise<Response> {
  const user = await getUser(ctx);
  const env = ctx.env;
  const origin = new URL(ctx.request.url).origin;
  const admin = await isAdmin(env, user);
  return json({
    user,
    admin,
    devLogin: devLoginAllowed(ctx),
    discord: {
      loginReady: discordLoginReady(env),
      botReady: discordBotReady(env),
      appSecretReady: !!env.APP_SECRET,
      clientId: env.DISCORD_CLIENT_ID ?? null,
      redirectUrl: `${origin}/api/auth/callback`,
      interactionsUrl: `${origin}/api/discord/interactions`,
      inviteUrl: env.DISCORD_CLIENT_ID ? inviteUrlFor(env.DISCORD_CLIENT_ID) : null,
      appName: currentAppName(env),
    },
  });
}
