// /api/* の振り分け
import type { ScenarioTemplate } from '../../shared/scenario';
import { localizeScenario } from '../../shared/texts';
import { GameError } from '../engine/room';
import { validateScenario } from '../schema';
import { discordBotReady, getUser, isBrowserGuest, newBrowserGuest, playSession, handleCallback, handleDevLogin, handleLogin, handleLogout, handleMe, isAdmin, requirePlayer, requireUser } from './auth';
import { withDiscordConfig } from './config';
import * as bot from './discord';
import type { Ctx } from './env';
import { handleInteraction } from './interactions';
import * as R from './rooms';
import * as S from './scenarios';
import { setupSave, setupStatus } from './setup';
import { errorResponse, hmac, HttpError, json, readJson, safeEqual, secretOf } from './util';

type Handler = (ctx: Ctx, p: Record<string, string>) => Promise<Response>;
const routes: { method: string; re: RegExp; h: Handler }[] = [];
function route(method: string, pattern: string, h: Handler) {
  routes.push({ method, re: new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), h });
}

async function editable(ctx: Ctx, id: string) {
  const user = await requireUser(ctx);
  const row = await S.getRow(ctx.env, id, user.id);
  const admin = await isAdmin(ctx.env, user);
  if (!S.canEdit(user, row, admin))
    throw new HttpError(403, row.visibility === 'public' ? 'このシナリオを編集する権限がありません（「複製」すると自分のシナリオとして編集できます）' : 'このシナリオを編集する権限がありません', 'forbidden');
  return { user, row, admin };
}

async function owned(ctx: Ctx, id: string) {
  const { user, row, admin } = await editable(ctx, id);
  if (!S.isOwner(user, row, admin)) throw new HttpError(403, '所有者だけが設定できます');
  return row;
}

// ---------------------------------------------------------------- ログイン
route('GET', '/api/auth/me', (ctx) => handleMe(ctx));
route('GET', '/api/auth/login', (ctx) => handleLogin(ctx));
route('GET', '/api/auth/callback', (ctx) => handleCallback(ctx));
route('POST', '/api/auth/logout', (ctx) => handleLogout(ctx));
route('GET', '/api/auth/dev-login', (ctx) => handleDevLogin(ctx));

// ---------------------------------------------------------------- 最初の設定（Discordアプリ）
route('GET', '/api/setup', async (ctx) => setupStatus({ ...ctx, env: await withDiscordConfig(ctx.env, true) }));
route('POST', '/api/setup', async (ctx) => setupSave({ ...ctx, env: await withDiscordConfig(ctx.env, true) }));

// ---------------------------------------------------------------- シナリオ
route('GET', '/api/scenarios', async (ctx) => {
  const user = await requireUser(ctx);
  return json(await S.listScenarios(ctx.env, user, await isAdmin(ctx.env, user)));
});

route('POST', '/api/scenarios', async (ctx) => {
  const user = await requireUser(ctx);
  const body = await readJson<{ title?: string; template?: string }>(ctx.request);
  const t = body.template === 'adv' || body.template === 'blank' ? body.template : 'murder';
  const sc = await S.createNew(ctx.env, user, String(body.title ?? '').slice(0, 200), t as ScenarioTemplate);
  return json({ id: sc.id, title: sc.meta.title });
});

route('POST', '/api/scenarios/import', async (ctx) => {
  const user = await requireUser(ctx);
  const sc = await S.importJson(ctx.env, user, await readJson(ctx.request));
  return json({ id: sc.id, title: sc.meta.title });
});

route('GET', '/api/scenarios/:id', async (ctx, p) => {
  const { row, user, admin } = await editable(ctx, p.id);
  if (ctx.request.headers.get('if-none-match') === String(row.updated_at))
    return json({ unchanged: true, visibility: row.visibility });
  const sc = S.parseScenario(row);
  return json({ scenario: { ...sc, updatedAt: row.updated_at }, assetUrls: await S.assetUrls(ctx.env, sc), visibility: row.visibility, mine: S.isOwner(user, row, admin) });
});

route('GET', '/api/scenarios/:id/editors', async (ctx, p) => {
  const row = await owned(ctx, p.id);
  const { results } = await ctx.env.DB.prepare('SELECT user_id FROM scenario_editors WHERE scenario_id = ? ORDER BY user_id')
    .bind(row.id).all<{ user_id: string }>();
  return json(results.map(r => r.user_id));
});

route('POST', '/api/scenarios/:id/editors', async (ctx, p) => {
  const row = await owned(ctx, p.id);
  const { id, remove } = await readJson<{ id: string; remove?: boolean }>(ctx.request);
  if (typeof id !== 'string' || (!/^\d{15,22}$/.test(id) && !(/^dev-[\w-]{1,40}$/.test(id) && row.owner_id.startsWith('dev-'))) || row.owner_id === id)
    throw new HttpError(400, '共同制作者のDiscordユーザーIDを指定してください');
  await ctx.env.DB.prepare(remove === true
    ? 'DELETE FROM scenario_editors WHERE scenario_id = ? AND user_id = ?'
    : 'INSERT OR IGNORE INTO scenario_editors(scenario_id, user_id) VALUES (?, ?)').bind(row.id, id).run();
  return json({ ok: true });
});

route('GET', '/api/scenarios/:id/stats', async (ctx, p) => {
  await editable(ctx, p.id);
  return json(await S.statistics(ctx.env, p.id));
});

route('GET', '/api/scenarios/:id/creation-key', async (ctx, p) => {
  const row = await owned(ctx, p.id);
  return json({ key:await S.creationKey(ctx.env,row) });
});

route('POST', '/api/scenarios/:id/creation-key', async (ctx, p) => {
  const row = await owned(ctx, p.id);
  const { enabled } = await readJson<{ enabled:boolean }>(ctx.request);
  if (typeof enabled !== 'boolean') throw new HttpError(400,'キーを使うか指定してください');
  return json({ key:await S.changeKey(ctx.env,row,enabled) });
});

route('PUT', '/api/scenarios/:id', async (ctx, p) => {
  const { row } = await editable(ctx, p.id);
  const sc = await S.saveFromEditor(ctx.env, row, await readJson(ctx.request));
  return json({ ok: true, updatedAt: sc.updatedAt, assets: sc.assets, assetUrls: await S.assetUrls(ctx.env, sc) });
});

route('DELETE', '/api/scenarios/:id', async (ctx, p) => {
  const user = await requireUser(ctx);
  const row = await S.getRow(ctx.env, p.id);
  const admin = await isAdmin(ctx.env, user);
  if (!(row.owner_id === user.id || (admin && row.owner_id === S.SYSTEM_OWNER))) throw new HttpError(403, '削除できるのは作者だけです');
  await S.remove(ctx.env, row);
  return json({ ok: true });
});

route('POST', '/api/scenarios/:id/duplicate', async (ctx, p) => {
  const user = await requireUser(ctx);
  const row = await S.getRow(ctx.env, p.id, user.id);
  if (!S.canPlay(user, row) || (row.access_nonce && !S.canEdit(user,row,await isAdmin(ctx.env,user))))
    throw new HttpError(403, 'このシナリオは複製できません');
  const sc = await S.duplicate(ctx.env, user, row);
  return json({ id: sc.id, title: sc.meta.title });
});

route('POST', '/api/scenarios/:id/visibility', async (ctx, p) => {
  const row = await owned(ctx, p.id);
  const body = await readJson<{ visibility?: string }>(ctx.request);
  await S.setVisibility(ctx.env, row, body.visibility === 'public' ? 'public' : 'private');
  return json({ ok: true });
});

route('GET', '/api/scenarios/:id/export', async (ctx, p) => {
  const { row } = await editable(ctx, p.id);
  const withAssets = new URL(ctx.request.url).searchParams.get('assets') === '1';
  const data = await S.exportJson(ctx.env, row, withAssets);
  return new Response(JSON.stringify(data, null, 2), { headers: { 'content-type': 'application/json; charset=utf-8' } });
});

route('POST', '/api/scenarios/:id/assets', async (ctx, p) => {
  const { row } = await editable(ctx, p.id);
  S.checkRevision(row, ctx.request.headers.get('if-match'));
  let name = 'file';
  try {
    name = decodeURIComponent(ctx.request.headers.get('x-filename') ?? 'file');
  } catch {
    /* そのまま */
  }
  const body = await ctx.request.arrayBuffer();
  if (!body.byteLength) throw new HttpError(400, 'ファイルが空です');
  return json(await S.addAsset(ctx.env, row, name, body, ctx.request.headers.get('content-type')));
});

route('DELETE', '/api/scenarios/:id/assets/:assetId', async (ctx, p) => {
  const { row } = await editable(ctx, p.id);
  S.checkRevision(row, ctx.request.headers.get('if-match'));
  return json({ ok: true, updatedAt: await S.removeAsset(ctx.env, row, p.assetId) });
});

route('GET', '/api/scenarios/:id/history', async (ctx, p) => {
  await editable(ctx, p.id);
  return json(await S.history(ctx.env, p.id));
});

route('POST', '/api/scenarios/:id/snapshot', async (ctx, p) => {
  const { row } = await editable(ctx, p.id);
  const body = await readJson<{ label?: string }>(ctx.request);
  await S.snapshot(ctx.env, row, String(body.label ?? '').slice(0, 100) || undefined);
  return json({ ok: true });
});

route('POST', '/api/scenarios/:id/restore', async (ctx, p) => {
  const { row } = await editable(ctx, p.id);
  S.checkRevision(row, ctx.request.headers.get('if-match'));
  const body = await readJson<{ ts?: number }>(ctx.request);
  const sc = await S.restore(ctx.env, row, Number(body.ts));
  return json({ scenario: sc, assetUrls: await S.assetUrls(ctx.env, sc) });
});

// 1人用のデータには全員の秘密を含む。通常のプレイ用URLとは独立したキーで渡す。
function soloKey(ctx: Ctx, row: S.ScenarioRow) {
  return hmac(secretOf(ctx.env), `solo\n${row.id}\n${row.owner_id}\n${row.created_at}`, 24);
}

route('GET', '/api/scenarios/:id/solo-key', async (ctx, p) => {
  const { row, user, admin } = await editable(ctx, p.id);
  if (!S.isOwner(user, row, admin) || row.visibility !== 'public') throw new HttpError(403, '公開中の作品の作者だけがキーを取得できます');
  return json({ key: await soloKey(ctx, row) });
});

route('POST', '/api/scenarios/:id/solo', async (ctx, p) => {
  const row = await S.getRow(ctx.env, p.id);
  if (row.visibility !== 'public') throw new HttpError(403, '公開されていない作品です');
  const { key } = await readJson<{ key?: string }>(ctx.request);
  if (row.owner_id !== S.SYSTEM_OWNER && !safeEqual(String(key ?? ''), await soloKey(ctx, row)))
    throw new HttpError(403, '作者から受け取った1人用キーを入力してください');
  const sc = S.parseScenario(row);
  return json({ scenario: sc, assetUrls: await S.assetUrls(ctx.env, sc) });
});

route('POST', '/api/scenarios/:id/test', async (ctx, p) => {
  const { row, user } = await editable(ctx, p.id);
  const body = await readJson<{ scenario?: unknown; phaseId?: string; line?: number; language?: string }>(ctx.request);
  let sc = S.parseScenario(row);
  if (body.scenario) {
    const r = validateScenario({ ...(body.scenario as object), id: row.id });
    if (!r.ok) throw new HttpError(400, `シナリオに問題があります\n${r.errors.join('\n')}`);
    r.scenario.assets = sc.assets;
    sc = r.scenario;
  }
  const { code } = await R.createRoom(ctx, {
    sc: localizeScenario(sc, body.language),
    scenarioId: row.id,
    mode: 'gm',
    host: user,
    test: true,
    allowGuests: false,
    startPhase: body.phaseId ? String(body.phaseId) : undefined,
    line: body.line ? Number(body.line) : undefined,
  });
  return json({ code });
});

// ---------------------------------------------------------------- 部屋
// 作品を管理するAPIは従来の認証のまま。ブラウザには公開用の概要と本人の部屋だけを返す。
route('GET', '/api/play/scenarios', async (ctx) => json(await S.listScenarios(ctx.env, null, false)));
route('GET', '/api/play/rooms', async (ctx) => {
  const user = await getUser(ctx);
  return json(user && isBrowserGuest(user) ? await R.myRooms(ctx.env, user) : []);
});

route('GET', '/api/rooms', async (ctx) => {
  const user = await requireUser(ctx);
  const gmOnly = new URL(ctx.request.url).searchParams.get('role') === 'gm';
  return json(await R.myRooms(ctx.env, user, gmOnly));
});

route('POST', '/api/play/rooms', (ctx) => openTable(ctx, true));
route('POST', '/api/rooms', (ctx) => openTable(ctx, false));

async function openTable(ctx: Ctx, browser: boolean) {
  const signed = browser ? await getUser(ctx) : await requireUser(ctx);
  if (browser && signed && !signed.guest) throw new HttpError(403, 'ログイン中の作品一覧から部屋を作ってください');
  const user = signed && (!browser || isBrowserGuest(signed)) ? signed : newBrowserGuest();
  const body = await readJson<{ scenarioId?: string; mode?: string; guildId?: string; language?: string; key?:string; call?: string }>(ctx.request);
  const row = await S.getRow(ctx.env, String(body.scenarioId ?? ''), browser ? undefined : user.id);
  if (browser ? row.visibility !== 'public' : !S.canPlay(user, row)) throw new HttpError(403, 'このシナリオは遊べません（非公開です）');
  const sc = localizeScenario(S.parseScenario(row), body.language);
  const mode = body.mode === 'gmless' || (browser && !body.mode) ? 'gmless' : 'gm';
  if (browser || !S.canEdit(user, row, await isAdmin(ctx.env, user))) {
    const key = await S.creationKey(ctx.env,row);
    if (key && !safeEqual(key,String(body.key ?? ''))) throw new HttpError(403,'部屋作成キーを確認してください');
    if (!key && mode === 'gm') throw new HttpError(403,'GMありの部屋を作る権限がありません');
  }
  if (mode === 'gm' && sc.meta.gmMode === 'gmless') throw new HttpError(400,'このシナリオはGMレス専用です');
  if (mode === 'gmless' && sc.meta.gmMode === 'gm') throw new HttpError(400, 'このシナリオはGMが必要です');
  const { code } = await R.createRoom(ctx, { sc, scenarioId: row.id, mode, host: user, allowGuests: true, call: true });
  if (browser) return playSession(ctx, user, { code });
  // Discord連携は認証済みの主催者が指定したときだけ。
  let discord: string | undefined;
  let discordError: string | undefined;
  if (body.guildId && discordBotReady(ctx.env)) {
    try {
      discord = await R.prepareDiscord(ctx, code, user, String(body.guildId));
    } catch (e) {
      discordError = (e as Error).message;
    }
  }
  return json({ code, discord, discordError });
}

route('GET', '/api/rooms/:code', async (ctx, p) => {
  const user = await requirePlayer(ctx);
  return R.roomInfo(ctx, p.code.toUpperCase(), user);
});

route('POST', '/api/rooms/:code/join', async (ctx, p) => {
  const user = await requirePlayer(ctx);
  const body = await readJson<{ spectator?: boolean }>(ctx.request);
  return R.roomJoin(ctx, p.code.toUpperCase(), user, !!body.spectator);
});

route('GET', '/api/rooms/:code/watch-key', async (ctx, p) => R.watchLink(ctx, p.code.toUpperCase(), await requireUser(ctx)));
route('GET', '/api/rooms/:code/watch', async (ctx, p) => {
  const q = new URL(ctx.request.url).searchParams;
  return R.roomState(ctx, p.code.toUpperCase(), null, { v: Number(q.get('v') ?? -1), fx: Number(q.get('fx') ?? -1), as: q.get('as') ?? undefined });
});

route('GET', '/api/rooms/:code/state', async (ctx, p) => {
  const user = await requirePlayer(ctx);
  const q = new URL(ctx.request.url).searchParams;
  const peer = q.get('call');
  return R.roomState(ctx, p.code.toUpperCase(), user, {
    v: Number(q.get('v') ?? -1), fx: Number(q.get('fx') ?? -1), as: q.get('as') ?? undefined,
    call: peer ? { peer, seen: Number(q.get('sig')) || 0, ack: q.has('ack') } : undefined,
  });
});

route('POST', '/api/rooms/:code/call', async (ctx, p) => R.roomCall(ctx, p.code.toUpperCase(), await requirePlayer(ctx), await readJson(ctx.request)));

route('POST', '/api/rooms/:code/act', async (ctx, p) => {
  const user = await requirePlayer(ctx);
  return R.roomAct(ctx, p.code.toUpperCase(), user, await readJson(ctx.request));
});

// 招待URLではキャラを選んで参加。席の所有者やDiscord IDは入力させない。
route('GET', '/api/rooms/:code/entry', (ctx, p) => R.roomEntry(ctx, p.code.toUpperCase()));
route('POST', '/api/rooms/:code/character', async (ctx, p) => {
  const body = await readJson<{ charId?: unknown }>(ctx.request);
  if (typeof body?.charId !== 'string') throw new HttpError(400, 'キャラクターを選んでください');
  return R.roomCharacter(ctx, p.code.toUpperCase(), body.charId);
});

// GM：参加者を先に登録しておく
route('GET', '/api/rooms/:code/discord-search', async (ctx, p) => {
  const user = await requireUser(ctx);
  return R.roomDiscordSearch(ctx, p.code.toUpperCase(), user, new URL(ctx.request.url).searchParams.get('q') ?? '');
});

route('POST', '/api/rooms/:code/players', async (ctx, p) => {
  const user = await requireUser(ctx);
  const body = await readJson<{ discordId?: string }>(ctx.request);
  return R.roomAddPlayer(ctx, p.code.toUpperCase(), user, String(body.discordId ?? ''));
});

// ---------------------------------------------------------------- Discord
route('POST', '/api/discord/interactions', (ctx) => handleInteraction(ctx));

route('POST', '/api/discord/register', async (ctx) => {
  const user = await requireUser(ctx);
  if (!(await isAdmin(ctx.env, user))) throw new HttpError(403, '管理者だけが操作できます');
  await bot.registerCommands(ctx.env);
  return json({ ok: true });
});

route('GET', '/api/discord/guilds', async (ctx) => {
  const user = await requireUser(ctx);
  if (!discordBotReady(ctx.env)) throw new HttpError(503, 'Discord Botが設定されていません');
  return json(await bot.manageableGuilds(ctx.env, user.id));
});

route('GET', '/api/discord/guilds/:id/channels', async (ctx, p) => {
  const user = await requireUser(ctx);
  if (!discordBotReady(ctx.env)) throw new HttpError(503, 'Discord Botが設定されていません');
  await bot.memberPermissions(ctx.env, p.id, user.id).catch(() => {
    throw new HttpError(403, 'そのサーバーのメンバーではありません');
  });
  return json(await bot.textChannels(ctx.env, p.id));
});

export async function handleApi(ctx: Ctx): Promise<Response> {
  const url = new URL(ctx.request.url);
  // Discordの値（環境変数か、セットアップ画面で保存した値）を env に埋める
  ctx = { ...ctx, env: await withDiscordConfig(ctx.env) };
  for (const r of routes) {
    if (r.method !== ctx.request.method) continue;
    const m = r.re.exec(url.pathname);
    if (!m) continue;
    try {
      return await r.h(ctx, m.groups ?? {});
    } catch (e) {
      if (e instanceof GameError) return json({ error: e.message }, 400);
      return errorResponse(e);
    }
  }
  return json({ error: 'not found' }, 404);
}
