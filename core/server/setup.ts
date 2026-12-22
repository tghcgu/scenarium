// セットアップ画面（/setup）：Botのトークンと Client Secret を貼るだけで、Discord連携を設定する
// 残りの値（アプリID・Public Key）はトークンから取得し、Interactions Endpoint URL とコマンドも自動で登録する
import { currentAppName, devLoginAllowed, getUser, isAdmin, resetOwnerCache } from './auth';
import { apiBase, checkSetupToken, clearSetupToken, DISCORD_API, inviteUrlFor, saveDiscordConfig } from './config';
import { registerCommands } from './discord';
import type { Ctx, Env } from './env';
import { HttpError, isLocalhost, json, readJson } from './util';

interface DApp {
  id: string;
  name: string;
  icon?: string | null;
  verify_key: string;
  redirect_uris?: string[];
  interactions_endpoint_url?: string | null;
}

function urls(ctx: Ctx) {
  const origin = new URL(ctx.request.url).origin;
  return { origin, redirectUrl: `${origin}/api/auth/callback`, interactionsUrl: `${origin}/api/discord/interactions` };
}

async function canSetup(ctx: Ctx, k: string | null | undefined) {
  if (devLoginAllowed(ctx)) return true;
  if (await checkSetupToken(ctx.env, k)) return true;
  return isAdmin(ctx.env, await getUser(ctx));
}

export async function setupStatus(ctx: Ctx): Promise<Response> {
  const env = ctx.env;
  const k = new URL(ctx.request.url).searchParams.get('k');
  const user = await getUser(ctx);
  const configured = !!(env.DISCORD_CLIENT_ID && env.DISCORD_TOKEN && env.DISCORD_PUBLIC_KEY && env.DISCORD_CLIENT_SECRET);
  const appId = env.DISCORD_CLIENT_ID ?? null;
  return json({
    configured,
    source: env.DISCORD_SOURCE ?? null,
    appName: currentAppName(env),
    appId,
    canSetup: !!env.APP_SECRET && (await canSetup(ctx, k)),
    appSecretReady: !!env.APP_SECRET,
    loggedIn: !!user,
    inviteUrl: appId ? inviteUrlFor(appId) : null,
    ...urls(ctx),
  });
}

async function call<T>(env: Env, token: string, method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await fetch(apiBase(env) + path, {
    method,
    headers: { Authorization: `Bot ${token}`, 'User-Agent': 'DiscordBot (scenarium, 0.2)', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { message: text };
  }
  return { ok: res.ok, status: res.status, data: data as T };
}

export async function setupSave(ctx: Ctx): Promise<Response> {
  const env = ctx.env;
  const body = await readJson<{ k?: string; token?: string; clientSecret?: string }>(ctx.request);
  if (!env.APP_SECRET) throw new HttpError(500, 'APP_SECRET が設定されていません（Cloudflare Pages の設定で追加してください）');
  if (!(await canSetup(ctx, body.k))) throw new HttpError(403, '設定用のリンクが無効か、期限切れです。新しいリンクを作ってください（npm run setup）');
  if (env.DISCORD_SOURCE === 'env') throw new HttpError(409, 'Cloudflareの環境変数（DISCORD_TOKEN など）で設定されているため、この画面では変更できません');

  const token = String(body.token ?? '')
    .trim()
    .replace(/^Bot\s+/i, '');
  const secret = String(body.clientSecret ?? '').trim();
  if (token.length < 50 || !token.includes('.')) throw new HttpError(400, 'Botのトークンの形が違います。「Bot」→「Reset Token」で出た長い値を貼ってください');
  if (secret.length < 16) throw new HttpError(400, 'Client Secret を貼ってください（「OAuth2」→「Reset Secret」）');

  // 1. トークンからアプリの情報（ID・Public Key）を取る
  const appRes = await call<DApp>(env, token, 'GET', '/applications/@me');
  if (appRes.status === 401) throw new HttpError(400, 'Botのトークンが違います。「Bot」→「Reset Token」で出た値をもう一度コピーして貼ってください');
  if (!appRes.ok || !appRes.data.id || !appRes.data.verify_key) throw new HttpError(502, `Discordからアプリの情報を取れませんでした（${appRes.status}）`);
  const app = appRes.data;

  // 2. Client Secret が合っているか確かめる
  const tokenRes = await fetch(`${apiBase(env)}/oauth2/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${app.id}:${secret}`)}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'identify' }),
  });
  if (tokenRes.status === 401) throw new HttpError(400, 'Client Secret が違います。「OAuth2」→「Reset Secret」で出た値を、同じアプリのものか確かめて貼ってください');

  // 3. 保存（ここからこのサイトはこのアプリを使う）
  await saveDiscordConfig(env, { clientId: app.id, publicKey: app.verify_key, appName: app.name, token, clientSecret: secret });
  resetOwnerCache();
  const env2: Env = { ...env, DISCORD_CLIENT_ID: app.id, DISCORD_PUBLIC_KEY: app.verify_key, DISCORD_TOKEN: token, DISCORD_CLIENT_SECRET: secret, DISCORD_SOURCE: 'setup' };
  const { redirectUrl, interactionsUrl } = urls(ctx);
  // 本物のDiscordからは localhost に届かないので、ローカルでは Interactions を登録しない
  const unreachable = isLocalhost(ctx.request) && apiBase(env) === DISCORD_API;

  // 4. ログインの戻り先（Redirects）。今の一覧が分かる時だけ、足して登録してみる
  let redirect: 'ok' | 'manual' = 'manual';
  const current = Array.isArray(app.redirect_uris) ? app.redirect_uris : null;
  if (current?.includes(redirectUrl)) redirect = 'ok';
  else if (current) {
    try {
      const r = await call<DApp>(env, token, 'PATCH', '/applications/@me', { redirect_uris: [...current, redirectUrl] });
      if (r.ok && r.data.redirect_uris?.includes(redirectUrl)) redirect = 'ok';
    } catch {
      /* 手で登録してもらう */
    }
  }

  // 5. Interactions Endpoint URL（ボタン・コマンドを受け取る）。Discordがこのサイトに確認の通信をする
  let interactions: 'ok' | 'skipped' | 'failed' = 'skipped';
  let interactionsError: string | undefined;
  if (!unreachable) {
    if (app.interactions_endpoint_url === interactionsUrl) interactions = 'ok';
    else {
      const r = await call<{ message?: string }>(env, token, 'PATCH', '/applications/@me', { interactions_endpoint_url: interactionsUrl });
      interactions = r.ok ? 'ok' : 'failed';
      if (!r.ok) interactionsError = JSON.stringify(r.data).slice(0, 300);
    }
  }

  // 6. スラッシュコマンド（/game）
  let commands: 'ok' | 'failed' = 'ok';
  try {
    await registerCommands(env2);
  } catch {
    commands = 'failed';
  }

  if (body.k) await clearSetupToken(env);
  return json({ ok: true, appId: app.id, appName: app.name, inviteUrl: inviteUrlFor(app.id), redirectUrl, redirect, interactionsUrl, interactions, interactionsError, commands });
}
