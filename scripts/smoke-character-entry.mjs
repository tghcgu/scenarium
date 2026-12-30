// ローカルのサーバーで node scripts/smoke-character-entry.mjs [http://127.0.0.1:8788]
// 同梱の公開作品は主催・参加ともログイン不要。最後の非公開作品は作者の検証にだけ DEV_LOGIN=1 を使う。
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { baseURL, launchBrowser } from './qa-browser.mjs';

const dir = new URL('../samples/', import.meta.url);
const samples = readdirSync(dir, { withFileTypes: true })
  .filter((item) => item.isDirectory())
  .map((item) => JSON.parse(readFileSync(new URL(item.name + '/scenario.json', dir), 'utf8')));
const browser = await launchBrowser();
const errors = [];

async function participant() {
  const p = await browser.newPage({ baseURL });
  p.setDefaultTimeout(15_000);
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('request', (r) => {
    const { pathname } = new URL(r.url());
    if (/^\/api\/(auth\/(login|dev-login)|discord\/)/.test(pathname)) errors.push(pathname);
  });
  return p;
}

async function api(p, path, data, method = data ? 'POST' : 'GET') {
  const r = await p.request.fetch('/api' + path, { method, data });
  assert.ok(r.ok(), path + ' ' + r.status() + ' ' + (await r.text()).slice(0, 250));
  const result = await r.json();
  assert.notEqual(result.ok, false, result.error);
  return result;
}

async function checkRoom(host, sc) {
  const chars = sc.characters.filter((c) => c.playable);
  const ui = sc.id === 'sample-kieta-genkou';
  let code;
  if (ui) {
    await host.getByRole('button', { name: '部屋を作る', exact: true }).click();
    const card = host.getByRole('dialog').locator('.sc-card').filter({ has: host.getByText(sc.meta.title, { exact: true }) });
    await card.getByRole('button', { name: 'この作品で遊ぶ' }).click({ timeout: 45_000 });
    await host.getByRole('button', { name: '作成して入室' }).click();
    await host.waitForURL(/\/r\/[A-Z0-9]+$/);
    code = new URL(host.url()).pathname.split('/').pop();
  } else {
    ({ code } = await api(host, '/play/rooms', { scenarioId: sc.id, mode: 'gmless' }));
  }
  const room = '/rooms/' + code;
  const view = async (p) => (await api(p, room + '/state?v=-1&fx=-1')).view;
  const entry = await api(host, room + '/entry');
  assert.equal(entry.mode, 'gmless');
  assert.deepEqual(entry.characters.map((c) => c.id).sort(), chars.map((c) => c.id).sort());
  assert.ok(entry.characters.every((c) => !('handout' in c || 'goals' in c)));
  const players = [host];
  for (let i = 1; i < sc.meta.playersMax; i++) players.push(await participant());

  for (const [i, p] of players.entries()) {
    if (i === 0 && !chars.length) continue;
    const ch = chars[i];
    if (ui || (!chars.length && i === 1)) {
      if (i === 2) {
        await p.goto('/');
        await p.getByLabel('部屋コード', { exact: true }).fill(code.toLowerCase());
        await p.getByRole('button', { name: '部屋に参加', exact: true }).click();
        await p.waitForURL('/r/' + code);
      } else if (i !== 0) await p.goto('/r/' + code);
      const seat = (c) => p.locator('button.seat').filter({ hasText: c.name });
      const select = ch ? seat(ch) : p.getByRole('button', { name: 'この部屋に参加する' });
      await select.waitFor();
      assert.equal(await p.locator('input[type=text], input:not([type])').count(), 0);
      if (i === 2 && ch) {
        assert.ok(await seat(chars[1]).isDisabled());
        const clash = await p.request.post('/api' + room + '/character', { data: { charId: chars[1].id } });
        assert.ok([400, 409].includes(clash.status()), '同じキャラが別のブラウザで選べます');
      }
      await select.click();
      await p.locator('.lobby').waitFor();
      if (ui && i === 0) {
        const original = p.viewportSize();
        await p.setViewportSize({ width: 390, height: 844 });
        const voice = p.locator('.hud-layer').getByText('通話に入る', { exact: true });
        assert.ok(await voice.evaluate(el => el.scrollWidth <= el.clientWidth), 'スマホで通話ボタンの文字が切れています');
        const title = await p.locator('.lobby-title').boundingBox();
        const button = await voice.boundingBox();
        assert.ok(title.y >= button.y + button.height, '通話ボタンとタイトルが重なっています');
        assert.ok(await p.locator('.lobby').evaluate(el => el.scrollHeight <= el.clientHeight), 'スマホで開始操作が隠れています');
        await p.setViewportSize(original);
      }
      if (i === 1) {
        const before = await view(p);
        await p.reload();
        await p.locator('.lobby').waitFor();
        assert.equal((await view(p)).me.memberId, before.me.memberId);
      }
    } else {
      await api(p, room + '/character', { charId: ch?.id ?? '' });
    }
  }

  const extra = await participant();
  const full = await api(extra, room + '/entry');
  assert.ok(full.full, '定員に達した後に空席があります');
  const denied = await extra.request.post('/api' + room + '/character', { data: { charId: chars[0]?.id ?? '' } });
  assert.ok([400, 403, 409].includes(denied.status()), '満席の部屋に参加できます');
  await extra.close();
  const seats = await Promise.all(players.map(view));
  assert.equal(new Set(seats.map((v) => v.me.memberId)).size, players.length);
  for (const [i, v] of seats.entries()) {
    assert.equal(v.me.role, 'player');
    assert.equal(v.me.host, i === 0);
    assert.equal(v.me.charId, chars[i]?.id);
    assert.equal(v.members.length, players.length);
    assert.ok(v.call, 'ブラウザ通話が無効です');
  }
  await api(host, room + '/act', { a: { t: 'gm.start' } });
  for (const p of players) {
    const v = await view(p);
    assert.equal(v.room.status, 'playing');
    assert.deepEqual(v.handouts.map((h) => h.charId), v.me.charId ? [v.me.charId] : []);
  }
  console.log(sc.meta.title, players.length + '人で参加・開始を確認');
  await Promise.all(players.slice(1).map((p) => p.close()));
  if (ui) await host.goto('/');
  return code;
}

// 非公開作品にGMが招待し、対象の役だけが開始時にPDF・画像・本文を受け取る。
async function checkHandouts(host) {
  const a = await participant();
  const b = await participant();
  const { id } = await api(host, '/scenarios', { title: '資料の配布確認', template: 'blank' });
  const path = '/scenarios/' + id;
  try {
    const pdf = await a.pdf();
    const png = await a.screenshot({ clip: { x: 0, y: 0, width: 16, height: 16 } });
    const upload = async (name, type, data) => {
      const { scenario } = await api(host, path);
      const result = await host.request.post('/api' + path + '/assets', {
        data, headers: { 'x-filename': name, 'content-type': type, 'if-match': String(scenario.updatedAt) },
      });
      assert.ok(result.ok(), name + ' の追加に失敗しました');
      return (await result.json()).asset.id;
    };
    const file = await upload('letter.pdf', 'application/pdf', pdf);
    const background = await upload('photo.png', 'image/png', png);
    const { scenario } = await api(host, path);
    Object.assign(scenario.meta, { playersMin: 2, playersMax: 2, gmMode: 'gm' });
    scenario.characters = ['a', 'b'].map((id) => ({ id, name: id.toUpperCase(), playable: true }));
    scenario.phases = [{ id: 'read', name: '資料', kind: 'free', advance: 'gm', next: { type: 'end' } }];
    scenario.handouts = [{ id: 'letter', name: '手紙', text: 'Aだけの秘密', char: 'a', atStart: true, pdf: file, background }];
    await api(host, path, scenario, 'PUT');
    const { code } = await api(host, '/rooms', { mode: 'gm', scenarioId: id, call: 'site' });
    const room = '/rooms/' + code;
    const entry = await api(a, room + '/entry');
    assert.doesNotMatch(JSON.stringify(entry), /Aだけの秘密|\.png|\.pdf/);
    await Promise.all([api(a, room + '/character', { charId: 'a' }), api(b, room + '/character', { charId: 'b' })]);
    const state = async (p) => (await api(p, room + '/state?v=-1&fx=-1')).view;
    assert.equal((await state(a)).hos.length, 0);
    await api(host, room + '/act', { a: { t: 'gm.start' } });
    const [mine, other] = await Promise.all([state(a), state(b)]);
    assert.equal(mine.hos.length, 1);
    const [letter] = mine.hos;
    assert.ok(letter.given);
    assert.equal(letter.text, 'Aだけの秘密');
    assert.deepEqual(other.hos, []);
    for (const [url, data] of [[letter.pdf, pdf], [letter.background, png]]) {
      assert.match(url, /^\/media\//);
      assert.ok(!JSON.stringify(other).includes(url), '他の役への応答に個人用の素材URLが含まれます');
      const media = await a.request.get(url);
      assert.equal(media.status(), 200);
      assert.ok((await media.body()).equals(data), '受け取った素材の内容が違います');
    }
    assert.doesNotMatch(JSON.stringify(other), /Aだけの秘密/);
    console.log('GMありでキャラ別のPDF・画像・HOの自動配布を確認');
  } finally {
    await api(host, path, undefined, 'DELETE');
    await Promise.all([a.close(), b.close()]);
  }
}

try {
  const host = await participant();
  assert.equal((await api(host, '/auth/me')).user, null);
  await host.goto('/');
  const listed = await api(host, '/play/scenarios');
  assert.ok(samples.some((s) => s.id === 'sample-kieta-genkou'));
  const codes = [];
  for (const sc of samples) {
    assert.ok(listed.some((s) => s.id === sc.id), sc.meta.title + ' が公開作品にありません');
    codes.push(await checkRoom(host, sc));
  }
  const { user } = await api(host, '/auth/me');
  assert.ok(user.guest && user.id.startsWith('web-'), '主催者がブラウザ参加者ではありません');
  const recent = await api(host, '/play/rooms');
  assert.deepEqual(recent.map((r) => r.code).sort(), codes.sort(), 'ブラウザで作成した部屋の履歴が一致しません');
  const management = await host.request.get('/api/scenarios');
  assert.ok([401, 403].includes(management.status()), 'ブラウザ参加者に管理画面の権限があります');
  await host.close();

  // 作品を用意する作者のセッションを、通常プレイの検証と分ける。
  const author = await participant();
  const login = await author.request.get('/api/auth/dev-login?name=author' + Date.now().toString(36), { maxRedirects: 0 });
  assert.equal(login.status(), 302, '資料配布テストにはローカルで DEV_LOGIN=1 を設定してください');
  await checkHandouts(author);
  await author.close();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
