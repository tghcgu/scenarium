// HTTP API（シナリオの編集・部屋の作成・素材の配信・画面の配信）
import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Scenario, ScenarioSummary, ScenarioTemplate } from '../shared/scenario';
import { config } from './config';
import { GameError } from './engine/room';
import { editorKey, mediaUrl, scenarioScope, verifyMedia } from './media';
import type { RoomManager } from './rooms';
import { validateScenario } from './schema';
import type { ScenarioStore } from './store';

/** 自分のPCから直接来たリクエストか（トンネル経由・プロキシ経由は外部扱い） */
function isLocal(req: Request) {
  const ra = req.socket.remoteAddress ?? '';
  const local = ra === '127.0.0.1' || ra === '::1' || ra === '::ffff:127.0.0.1';
  const h = req.headers;
  const forwarded = h['x-forwarded-for'] || h['cf-connecting-ip'] || h['forwarded'] || h['x-real-ip'] || h['cf-ray'];
  return local && !forwarded;
}

function editorAuthed(req: Request) {
  if (isLocal(req)) return true;
  if (!config.editorPassword) return false;
  return req.headers['x-editor-key'] === editorKey(config.editorPassword);
}

function requireEditor(req: Request, res: Response, next: NextFunction) {
  if (editorAuthed(req)) return next();
  res.status(401).json({
    error: 'editor_auth',
    message: config.editorPassword
      ? 'エディターのパスワードが必要です'
      : '外部からエディターを使うには .env に EDITOR_PASSWORD を設定してください',
  });
}

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const loginFailures = new Map<string, number[]>();

export function createApp(deps: { scenarios: ScenarioStore; rooms: RoomManager }) {
  const { scenarios, rooms } = deps;
  const app = express();
  app.disable('x-powered-by');

  // ---------------- 素材（署名付きURL）
  app.get('/media/:scope/:sig/*file', (req, res) => {
    const scope = String(req.params.scope);
    const sig = String(req.params.sig);
    const fp = (req.params as Record<string, unknown>).file;
    const file = Array.isArray(fp) ? fp.join('/') : String(fp ?? '');
    if (!verifyMedia(scope, file, sig)) return res.status(403).end();
    const m = /^s\.([A-Za-z0-9_-]{1,64})$/.exec(scope);
    if (!m) return res.status(404).end();
    let abs: string | null = null;
    try {
      abs = scenarios.filePath(m[1], file);
    } catch {
      abs = null;
    }
    if (!abs || !existsSync(abs)) return res.status(404).end();
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; media-src 'self'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(abs);
  });

  app.use('/api', express.json({ limit: '80mb' }));

  // ---------------- 設定
  app.get('/api/config', (req, res) => {
    res.json({
      publicUrl: config.publicUrl,
      discord: { enabled: !!config.discordToken, ready: !!rooms.bridge?.ready, inviteUrl: rooms.bridge?.inviteUrl },
      editor: { local: isLocal(req), passwordSet: !!config.editorPassword, authed: editorAuthed(req) },
    });
  });

  app.post('/api/editor/login', (req, res) => {
    const ip = req.ip ?? 'unknown';
    const now = Date.now();
    const fails = (loginFailures.get(ip) ?? []).filter((t) => now - t < 10 * 60 * 1000);
    if (fails.length >= 10) return res.status(429).json({ error: 'しばらく待ってからやり直してください' });
    const pw = String(req.body?.password ?? '');
    if (!config.editorPassword || pw !== config.editorPassword) {
      fails.push(now);
      loginFailures.set(ip, fails);
      return setTimeout(() => res.status(401).json({ error: 'パスワードが違います' }), 600);
    }
    loginFailures.delete(ip);
    res.json({ key: editorKey(config.editorPassword) });
  });

  // ---------------- シナリオ
  const summary = (sc: Scenario): ScenarioSummary => ({
    id: sc.id,
    title: sc.meta.title,
    shortTitle: sc.meta.shortTitle,
    description: sc.meta.description,
    author: sc.meta.author,
    playersMin: sc.meta.playersMin,
    playersMax: sc.meta.playersMax,
    durationMin: sc.meta.durationMin,
    gmMode: sc.meta.gmMode,
    cover: rooms.resolveMedia(sc, sc.meta.cover ?? sc.look.titleBg),
    updatedAt: sc.updatedAt,
    phaseCount: sc.phases.length,
  });
  const assetUrls = (sc: Scenario) => Object.fromEntries(sc.assets.map((a) => [a.id, mediaUrl(scenarioScope(sc.id), a.file)]));
  const getSc = (req: Request, res: Response): Scenario | undefined => {
    const sc = scenarios.get(String(req.params.id));
    if (!sc) res.status(404).json({ error: 'シナリオが見つかりません' });
    return sc;
  };

  app.get('/api/scenarios', (_req, res) => {
    res.json(scenarios.list().map(summary));
  });

  app.post('/api/scenarios', requireEditor, (req, res) => {
    const t = String(req.body?.template ?? 'murder');
    const template: ScenarioTemplate = t === 'adv' || t === 'blank' ? t : 'murder';
    const sc = scenarios.create(String(req.body?.title ?? '').slice(0, 200), template);
    res.json(summary(sc));
  });

  app.post('/api/scenarios/import', requireEditor, (req, res) => {
    const r = scenarios.importScenario(req.body);
    if (!r.ok) return res.status(400).json({ error: 'JSONを読み込めませんでした', errors: r.errors });
    res.json(summary(r.scenario));
  });

  app.get('/api/scenarios/:id', requireEditor, (req, res) => {
    const sc = getSc(req, res);
    if (!sc) return;
    res.json({ scenario: sc, assetUrls: assetUrls(sc) });
  });

  app.put('/api/scenarios/:id', requireEditor, (req, res) => {
    const existing = getSc(req, res);
    if (!existing) return;
    const r = validateScenario({ ...req.body, id: existing.id });
    if (!r.ok) return res.status(400).json({ error: '保存できませんでした', errors: r.errors });
    const sc = r.scenario;
    // 素材の一覧は「アップロード／削除API」が正なので、古い画面からの保存で消えないようにまとめる
    const payloadIds = new Set(sc.assets.map((a) => a.id));
    sc.assets = [
      ...sc.assets.filter((a) => {
        const abs = scenarios.filePath(sc.id, a.file);
        return !!abs && existsSync(abs);
      }),
      ...existing.assets.filter((a) => !payloadIds.has(a.id)),
    ];
    scenarios.save(sc);
    res.json({ ok: true, updatedAt: sc.updatedAt, assets: sc.assets, assetUrls: assetUrls(sc) });
  });

  app.delete('/api/scenarios/:id', requireEditor, (req, res) => {
    const sc = getSc(req, res);
    if (!sc) return;
    scenarios.delete(sc.id);
    res.json({ ok: true });
  });

  app.post('/api/scenarios/:id/duplicate', requireEditor, (req, res) => {
    const sc = scenarios.duplicate(String(req.params.id));
    if (!sc) return res.status(404).json({ error: 'シナリオが見つかりません' });
    res.json(summary(sc));
  });

  app.get('/api/scenarios/:id/export', requireEditor, (req, res) => {
    const sc = getSc(req, res);
    if (!sc) return;
    const withAssets = req.query.assets === '1';
    const data = withAssets ? scenarios.exportWithAssets(sc.id) : sc;
    const name = `${sc.meta.title || sc.id}${withAssets ? '_素材込み' : ''}.json`;
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.type('application/json').send(JSON.stringify(data, null, 2));
  });

  app.post('/api/scenarios/:id/assets', requireEditor, express.raw({ type: () => true, limit: '60mb' }), (req, res) => {
    const sc = getSc(req, res);
    if (!sc) return;
    let name = 'file';
    try {
      name = decodeURIComponent(String(req.headers['x-filename'] ?? 'file'));
    } catch {
      /* そのまま */
    }
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'ファイルが空です' });
    try {
      const asset = scenarios.addAsset(sc.id, name, req.body, req.headers['content-type']);
      res.json({ asset, url: mediaUrl(scenarioScope(sc.id), asset.file) });
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : 'アップロードに失敗しました' });
    }
  });

  app.delete('/api/scenarios/:id/assets/:assetId', requireEditor, (req, res) => {
    const sc = getSc(req, res);
    if (!sc) return;
    scenarios.removeAsset(sc.id, String(req.params.assetId));
    res.json({ ok: true });
  });

  app.get('/api/scenarios/:id/history', requireEditor, (req, res) => {
    const sc = getSc(req, res);
    if (!sc) return;
    res.json(scenarios.history(sc.id));
  });

  app.post('/api/scenarios/:id/snapshot', requireEditor, (req, res) => {
    const sc = getSc(req, res);
    if (!sc) return;
    scenarios.snapshot(sc.id, String(req.body?.label ?? '').slice(0, 100) || undefined);
    res.json({ ok: true });
  });

  app.post('/api/scenarios/:id/restore', requireEditor, (req, res) => {
    const sc = getSc(req, res);
    if (!sc) return;
    const r = scenarios.restore(sc.id, Number(req.body?.ts));
    if (!r.ok) return res.status(400).json({ error: '復元できませんでした', errors: r.errors });
    res.json({ scenario: r.scenario, assetUrls: assetUrls(r.scenario) });
  });

  // テストプレイ：自分がGMになり、各キャラに仮想プレイヤーを置いた部屋を作る
  app.post('/api/scenarios/:id/test', requireEditor, (req, res) => {
    let sc = getSc(req, res);
    if (!sc) return;
    if (req.body?.scenario) {
      const r = validateScenario({ ...req.body.scenario, id: sc.id });
      if (!r.ok) return res.status(400).json({ error: 'シナリオに問題があります', errors: r.errors });
      sc = r.scenario;
    }
    const room = rooms.create(sc, { mode: 'gm', test: true, allowGuests: false });
    const tester = room.addMember({ name: 'テスター', role: 'gm', host: true });
    for (const c of sc.characters.filter((x) => x.playable)) {
      room.addMember({ name: `${c.name}役`, role: 'player', virtual: true, charId: c.id });
    }
    if (req.body?.phaseId) {
      try {
        room.gmGoto(tester, String(req.body.phaseId), req.body.line ? Number(req.body.line) : undefined);
      } catch (e) {
        if (e instanceof GameError) return res.status(400).json({ error: e.message });
        throw e;
      }
    }
    res.json({ code: room.d.code, token: tester.token });
  });

  // ---------------- 部屋
  app.post('/api/rooms', (req, res) => {
    const sc = scenarios.get(String(req.body?.scenarioId ?? ''));
    if (!sc) return res.status(404).json({ error: 'シナリオが見つかりません' });
    const mode = req.body?.mode === 'gmless' ? 'gmless' : 'gm';
    if (mode === 'gm' && !editorAuthed(req))
      return res.status(401).json({ error: 'editor_auth', message: 'GMありの部屋を作るにはエディターの権限が必要です（GMはすべての秘密を見られるため）' });
    if (mode === 'gmless' && sc.meta.gmMode === 'gm') return res.status(400).json({ error: 'このシナリオはGMが必要です' });
    const room = rooms.create(sc, { mode, allowGuests: true });
    const name = String(req.body?.name ?? '').trim() || (mode === 'gm' ? 'GM' : 'ホスト');
    const m = room.addMember({ name, role: mode === 'gm' ? 'gm' : 'player', host: true });
    res.json({ code: room.d.code, token: m.token });
  });

  app.get('/api/rooms/:code', (req, res) => {
    const room = rooms.getByCode(String(req.params.code));
    if (!room) return res.status(404).json({ error: '部屋が見つかりません（コードを確認してください）' });
    const sc = room.sc;
    res.json({
      code: room.d.code,
      title: sc.meta.title,
      description: sc.meta.description,
      status: room.d.status,
      mode: room.d.mode,
      allowGuests: room.d.allowGuests && !room.d.test,
      cover: rooms.resolveMedia(sc, sc.meta.cover ?? sc.look.titleBg),
      playersMin: sc.meta.playersMin,
      playersMax: sc.meta.playersMax,
      memberCount: room.d.members.filter((m) => !m.virtual).length,
      test: room.d.test,
      discord: !!room.d.discord,
    });
  });

  app.post('/api/rooms/:code/join', (req, res) => {
    const room = rooms.getByCode(String(req.params.code));
    if (!room) return res.status(404).json({ error: '部屋が見つかりません' });
    if (room.d.test) return res.status(403).json({ error: 'テストプレイの部屋には入れません' });
    if (!room.d.allowGuests) return res.status(403).json({ error: 'この部屋はDiscordの「参加する」ボタンから入ってください' });
    const spectator = !!req.body?.spectator;
    const m = room.addMember({ name: String(req.body?.name ?? ''), role: spectator ? 'spectator' : 'player' });
    res.json({ token: m.token });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not found' });
  });

  // ---------------- 画面（ビルド済みの場合）
  if (existsSync(config.distDir)) {
    app.use(express.static(config.distDir, { index: false, maxAge: '1h' }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/socket.io') || req.path.startsWith('/media')) return next();
      let html: string;
      try {
        html = readFileSync(path.join(config.distDir, 'index.html'), 'utf8');
      } catch {
        return next();
      }
      // Discordにリンクを貼った時のプレビュー
      const m = /^\/r\/([A-Za-z0-9]{4,8})/.exec(req.path);
      const room = m ? rooms.getByCode(m[1]) : undefined;
      if (room) {
        const title = `${room.sc.meta.title} の卓`;
        const desc = (room.sc.meta.description || 'ブラウザとDiscordで遊ぶマーダーミステリー・ADV').slice(0, 150);
        html = html.replace(
          /<title>[^<]*<\/title>/,
          `<title>${esc(title)} | 謎卓</title><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:type" content="website">`,
        );
      }
      res.type('html').send(html);
    });
  } else {
    app.get('/', (_req, res) => {
      res
        .type('html')
        .send(
          '<meta charset="utf-8"><body style="font-family:sans-serif;padding:2em;line-height:1.8">画面がまだビルドされていません。<br>開発中は <a href="http://localhost:5173">http://localhost:5173</a> を開くか、<code>npm run build</code> を実行してから開き直してください。</body>',
        );
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const e = err as { type?: string; status?: number };
    if (e?.type === 'entity.too.large') return res.status(413).json({ error: 'ファイルが大きすぎます' });
    console.error('[http] エラー', err);
    res.status(e?.status ?? 500).json({ error: 'サーバーでエラーが発生しました' });
  });

  return app;
}
