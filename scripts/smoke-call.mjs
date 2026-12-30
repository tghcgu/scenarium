// DEV_LOGIN=1 のローカルサーバーで、GMだけ仮ログインし、他の3人はキャラを選んで通話する。
// 1人ずつ違う高さの音をマイクの代わりに流し、だれの画面でだれの音が鳴っているかを調べる。
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { baseURL, launchBrowser } from './qa-browser.mjs';

const TONES = { GM: 500, A: 800, B: 1300, C: 2100 };
const NAMES = Object.keys(TONES);
const dir = mkdtempSync(join(tmpdir(), 'scenarium-call-'));
const errors = [];
const warnings = [];
const page = {};
const browsers = [];

/** 2秒で一回りする、断続的な音 */
function tone(name) {
  const rate = 48000;
  const data = Buffer.alloc(44 + rate * 4);
  data.write('RIFF');
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(rate * 4, 40);
  for (let i = 0; i < rate * 2; i++)
    data.writeInt16LE(Math.round(9000 * Math.sin(2 * Math.PI * TONES[name] * i / rate) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * i / rate))), 44 + i * 2);
  const file = join(dir, name + '.wav');
  writeFileSync(file, data);
  return file;
}

// ---- ページの中で動く部分：受け取った声を全部聞き分ける
function ears(tones) {
  localStorage.getItem('nz:noise') ?? localStorage.setItem('nz:noise', '0'); // 確認用の音は「雑音」なので、消さずに送る
  const voices = [];
  window.Audio = new Proxy(window.Audio, { construct(target, args) {
    const audio = Reflect.construct(target, args);
    if (!args.length) voices.push(audio);
    return audio;
  } });
  let ctx;
  const taps = new Map();
  const tap = (stream) => {
    if (!taps.has(stream)) {
      ctx ??= new AudioContext({ sampleRate: 48000 });
      const a = ctx.createAnalyser();
      a.fftSize = 8192;
      a.smoothingTimeConstant = 0;
      ctx.createMediaStreamSource(stream).connect(a);
      taps.set(stream, a);
    }
    return taps.get(stream);
  };
  const heard = (a) => {
    const db = new Float32Array(a.frequencyBinCount);
    a.getFloatFrequencyData(db);
    return Object.keys(tones).filter((name) => {
      const bin = Math.round(tones[name] * a.fftSize / 48000);
      return Math.max(...db.slice(bin - 2, bin + 3)) > -65;
    });
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  /** 鳴っている声（played）と、届いてはいるが鳴らしていない声も含めた全部（arrived） */
  window.listen = async (ms) => {
    const played = new Set();
    const arrived = new Set();
    const until = performance.now() + ms;
    do {
      for (const v of voices) {
        if (!v.srcObject?.active) continue;
        for (const name of heard(tap(v.srcObject))) {
          arrived.add(name);
          if (!v.muted && !v.paused && v.volume > 0) played.add(name);
        }
      }
      await sleep(40);
    } while (performance.now() < until);
    return { played: [...played].sort(), arrived: [...arrived].sort() };
  };
  window.until = async (name, on) => {
    const start = performance.now();
    while (performance.now() - start < 10_000) {
      if ((await window.listen(0)).played.includes(name) === on) return Math.round(performance.now() - start);
      await sleep(10);
    }
    throw Error(name + 'の声が' + (on ? '聞こえません' : '消えません'));
  };
}

async function open(name) {
  const browser = await launchBrowser([
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${tone(name)}`, '--mute-audio',
  ]);
  browsers.push(browser);
  const ctx = await browser.newContext({ baseURL, viewport: { width: name === 'GM' ? 1390 : 1100, height: name === 'GM' ? 842 : 620 }, permissions: ['microphone'] });
  await ctx.addInitScript(ears, TONES);
  if (name === 'GM') {
    const login = await ctx.request.get('/api/auth/dev-login?name=GM' + Date.now().toString(36), { maxRedirects: 0 });
    assert.equal(login.status(), 302, 'ローカル環境で DEV_LOGIN=1 を設定してください');
  }
  page[name] = await watched(await ctx.newPage(), name);
}

async function watched(p, name) {
  p.on('pageerror', (e) => errors.push(name + ': ' + e.message));
  p.on('console', (m) => ['warning', 'error'].includes(m.type()) && warnings.push(name + ': ' + m.text()));
  p.on('dialog', (d) => d.accept());
  p.setDefaultTimeout(10_000);
  return p;
}

async function api(name, method, url, data) {
  const r = await page[name].context().request.fetch('/api' + url, { method, data });
  assert.ok(r.ok(), `${method} ${url} ${r.status()} ${(await r.text()).slice(0, 300)}`);
  const body = await r.json();
  assert.notEqual(body.ok, false, body.error);
  return body;
}

/** だれがだれの声を聞いているか。相手にしない人の声は、届いてもいないこと */
async function hears(what, expected) {
  const want = Object.fromEntries(Object.entries(expected).map(([k, v]) => [k, v.split('').join(',').replace('G,M', 'GM').split(',').filter(Boolean).sort()]));
  const start = Date.now();
  let got;
  for (let calm = 0; calm < 2;) {
    got = Object.fromEntries(await Promise.all(Object.keys(want).map(async (n) => [n, await page[n].evaluate(() => window.listen(500))])));
    const same = Object.keys(want).every((n) => String(got[n].played) === String(want[n]) && String(got[n].arrived) === String(want[n]));
    calm = same ? calm + 1 : 0;
    if (!same && Date.now() - start > 9_000) assert.fail(`${what}\n期待 ${JSON.stringify(want)}\n実際 ${JSON.stringify(got)}\n画面 ${JSON.stringify(await Promise.all(Object.keys(want).map((n) => page[n].evaluate(() => fetch(location.pathname.replace('/r/', '/api/rooms/') + '/state?v=-1&fx=-1').then((r) => r.json()).then(({ view }) => ({ me: view.me.name, loc: view.location?.name, call: view.call }))))), null, 1)}\n${warnings.join('\n')}`);
  }
  console.log(`${what}：${Object.entries(want).map(([n, v]) => `${n}←${v.join('') || 'なし'}`).join('　')}`);
}

const gm = (label) => page.GM.locator('.gm-block', { hasText: '通話' }).getByRole('button', { name: label, exact: true }).click();

async function play(id) {
  const path = '/scenarios/' + id;
  const { scenario: sc } = await api('GM', 'GET', path);
  sc.characters = ['A', 'B', 'C'].map((c) => ({ id: c, name: c, playable: true }));
  Object.assign(sc.meta, { playersMin: 3, playersMax: 3 });
  sc.locations = [
    { id: 'living', name: '居間', screen: { elements: [] }, initialCharacterIds: ['A'] },
    { id: 'study', name: '書斎', screen: { elements: [] }, initialCharacterIds: ['B', 'C'] },
  ];
  sc.phases = [
    { id: 'look', name: '探索', kind: 'explore', advance: 'gm', next: { type: 'next' }, explore: { locations: [], menu: true, showOthers: true } },
    { id: 'alone', name: '個別', kind: 'free', body: '読む', advance: 'gm', next: { type: 'next' }, discord: { voice: 'private', mute: 'keep' } },
    { id: 'talk', name: '議論', kind: 'free', body: '話す', advance: 'gm', next: { type: 'end' }, discord: { voice: 'main', mute: 'keep' } },
  ];
  await api('GM', 'PUT', path, sc);
  const { code } = await api('GM', 'POST', '/rooms', { scenarioId: id, mode: 'gm', call: 'site' });

  await Promise.all(NAMES.map(async (n) => {
    const p = page[n];
    await p.goto('/r/' + code);
    if (n !== 'GM') {
      await p.locator('button.seat').filter({ has: p.getByText(n, { exact: true }) }).click();
      await p.locator('.lobby').waitFor();
      const { view } = await api(n, 'GET', `/rooms/${code}/state?v=-1&fx=-1`);
      assert.equal(view.me.charId, n, '選んだ役で入室できません');
    }
    assert.equal(await p.getByRole('dialog').count(), 0);
    await p.locator('.hud-layer').getByText('通話に入る', { exact: true }).click();
    await p.getByRole('dialog').getByRole('button', { name: '通話に入る' }).click();
    await p.locator('.hud-layer').getByText('マイク：オン').waitFor();
  }));
  await hears('ロビーでは全員', { GM: 'ABC', A: 'GMBC', B: 'GMAC', C: 'GMAB' });

  const view = async () => (await api('GM', 'GET', `/rooms/${code}/state?v=-1&fx=-1`)).view;
  const { members } = await view();
  assert.deepEqual(members.filter((m) => m.role === 'player').map((m) => m.charId).sort(), ['A', 'B', 'C']);
  await page.GM.getByRole('button', { name: /ゲームを始める/ }).first().click();
  await page.A.locator('.loc-label', { hasText: '居間' }).waitFor();
  await hears('場所ごと（GMの画面は居間）', { GM: 'A', A: 'GM', B: 'C', C: 'B' });

  const near = page.B.evaluate(() => window.until('A', true));
  const far = page.C.evaluate(() => window.until('B', false));
  await page.B.locator('.move-menu').getByRole('button', { name: /居間/ }).click();
  console.log(`Bが居間へ移動：Aの声が聞こえるまで ${await near} ミリ秒、Cに聞こえなくなるまで ${await far} ミリ秒`);
  await hears('移動の後', { GM: 'AB', A: 'GMB', B: 'GMA', C: '' });

  await gm('書斎');
  await hears('GMが書斎を聞く', { GM: 'C', A: 'B', B: 'A', C: 'GM' });
  await gm('自分の画面に合わせる');
  await gm('全員を全体へ');
  await hears('全体に集合', { GM: 'ABC', A: 'GMBC', B: 'GMAC', C: 'GMAB' });
  await gm('全員ミュート');
  await page.A.locator('.hud-layer').getByText('ミュート中').waitFor();
  await hears('全員ミュート', { GM: '', A: 'GM', B: 'GM', C: 'GM' });
  await gm('ミュート解除');
  await page.A.locator('.hud-layer').getByText('マイク：オン').click();
  await hears('Aがマイクを切る', { GM: 'BC', A: 'GMBC', B: 'GMC', C: 'GMB' });
  await page.A.locator('.hud-layer').getByText('マイク：オフ').click();
  await gm('もとの分け方へ');
  await hears('もとの分け方', { GM: 'AB', A: 'GMB', B: 'GMA', C: '' });

  await page.GM.locator('.side').getByText('緊急停止', { exact: true }).click();
  await page.C.getByText('緊急停止中です').waitFor();
  await page.C.getByRole('button', { name: 'マイク：オン' }).waitFor();
  await hears('緊急停止中は全員', { GM: 'ABC', A: 'GMBC', B: 'GMAC', C: 'GMAB' });
  await page.GM.getByText('緊急停止を解除する').click();
  await hears('再開', { GM: 'AB', A: 'GMB', B: 'GMA', C: '' });

  await page.GM.locator('.side').getByRole('button', { name: /次のフェーズへ/ }).click();
  await hears('個室', { GM: '', A: '', B: '', C: '' });
  await page.GM.locator('.side').getByRole('button', { name: /次のフェーズへ/ }).click();
  await hears('議論', { GM: 'ABC', A: 'GMBC', B: 'GMAC', C: 'GMAB' });

  // 段階を変えても、つながったまま
  await page.A.locator('.hud-layer').getByText('設定', { exact: true }).click();
  const box = page.A.locator('.call-box');
  for (const [level, text] of [['弱', /換気扇/], ['中', /キーボード/], ['強', /こもります/]]) {
    await box.getByRole('button', { name: level, exact: true }).click();
    await page.A.waitForTimeout(300);
    await box.getByRole('button', { name: 'マイク：オン' }).waitFor();
    assert.match(await box.locator('.field-help').first().innerText(), text, level + 'をこの端末で使えていない');
  }
  await box.getByRole('button', { name: 'なし', exact: true }).click();
  await hears('ノイズキャンセルを全部切り替えた後', { GM: 'ABC', B: 'GMAC' });
  await page.A.keyboard.press('Escape');

  // 同じ人が別の画面で入り直すと、古い画面は抜ける
  const old = page.C;
  page.C = await watched(await old.context().newPage(), 'C');
  await page.C.goto('/r/' + code);
  await page.C.locator('.hud-layer').getByText('通話に入る', { exact: true }).click();
  await page.C.getByRole('dialog').getByRole('button', { name: '通話に入る' }).click();
  await old.getByText(/別の画面で通話に入った/).waitFor();
  await hears('Cが別の画面で入り直す', { GM: 'ABC', A: 'GMBC', B: 'GMAC', C: 'GMAB' });
  await page.C.close();
  await old.close();
  delete page.C;
  await hears('Cが画面を閉じる', { GM: 'AB', A: 'GMB', B: 'GMA' });
  assert.deepEqual((await view()).call.members.length, 3);

  // 読み込み直しても、また入ればつながる
  await page.B.reload();
  await page.B.locator('.hud-layer').getByText('通話に入る', { exact: true }).click();
  await page.B.getByRole('dialog').getByRole('button', { name: '通話に入る' }).click();
  await hears('Bが読み込み直す', { GM: 'AB', A: 'GMB', B: 'GMA' });

  // 自分だけ通話を退出・再参加しても他の2人はつながったまま。
  await page.A.locator('.hud-layer').getByText('設定', { exact: true }).click();
  await box.getByRole('button', { name: '通話から抜ける' }).click();
  await hears('Aが通話だけを退出', { GM: 'B', A: '', B: 'GM' });
  await box.getByRole('button', { name: '通話に入る' }).click();
  await hears('Aが通話に戻る', { GM: 'AB', A: 'GMB', B: 'GMA' });
  await page.A.keyboard.press('Escape');

  assert.equal(await page.GM.getByRole('button', { name: 'Discordで話す' }).count(), 0);
}

try {
  await Promise.all(NAMES.map(open));
  const { id } = await api('GM', 'POST', '/scenarios', { title: 'call' + Date.now(), template: 'blank' });
  try {
    await play(id);
    assert.deepEqual(errors, []);
    if (warnings.length) console.log('警告：\n' + [...new Set(warnings)].join('\n'));
  } finally {
    await api('GM', 'DELETE', '/scenarios/' + id);
  }
} finally {
  await Promise.all(browsers.map((b) => b.close()));
  rmSync(dir, { recursive: true, force: true });
}
