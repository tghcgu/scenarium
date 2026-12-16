// DEV_LOGIN=1 のローカルサーバーを起動してから node scripts/smoke-play.mjs [http://127.0.0.1:8788]
// Chromium が標準の場所にない場合は CHROMIUM_PATH を指定する。
import assert from 'node:assert/strict';
import { baseURL, launchBrowser } from './qa-browser.mjs';

const browser = await launchBrowser();
const ctx = await browser.newContext({ baseURL, viewport: { width: 1390, height: 842 } });
const p = await ctx.newPage();
const errors = [];
function monitor(page) {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  page.setDefaultTimeout(10_000);
}
monitor(p);

async function api(method, url, data) {
  const r = await ctx.request.fetch('/api' + url, { method, data });
  if (!r.ok()) throw Error(method + ' ' + url + ' ' + r.status() + ' ' + (await r.text()).slice(0, 500));
  return r.json();
}

async function checkPlay(path) {
  const { scenario } = await api('GET', path);
  scenario.characters = ['a', 'b'].map((id) => ({ id, name: id.toUpperCase(), playable: true, handout: '秘密' + id }));
  Object.assign(scenario.meta, { playersMin: 2, playersMax: 2, endRevealAll: true });
  Object.assign(scenario.phases[0], {
    name: '導入', timer: 120, body: '共通の話', advance: 'auto', narrator: 'anyone',
    readingGroups: scenario.characters.map((c) => ({
      id: c.id, name: c.name + 'グループ', characters: [c.id], body: c.name + 'の台本\n\n' + c.name + 'の続き',
    })),
  });
  scenario.phases.push({ id: 'end', kind: 'free', name: '終了場面', body: 'クリア', isEnding: true, advance: 'gm', next: { type: 'end' } });
  await api('PUT', path, scenario);
  await api('POST', path + '/visibility', { visibility: 'public' });
  const { key } = await api('GET', path + '/solo-key');
  assert.equal((await ctx.request.post('/api' + path + '/solo', { data: { key: 'bad' } })).status(), 403);
  const { code } = await api('POST', path + '/test', { phaseId: scenario.phases[0].id });
  await p.goto('/r/' + code);
  await p.locator('.multi-pane').first().getByText('Aの台本', { exact: true }).waitFor();
  await p.locator('.multi-pane').last().getByText('Bの台本', { exact: true }).waitFor();
  const bar = p.locator('.testbar');
  await bar.getByLabel('GMの有無').selectOption('gmless');
  await bar.getByText('＋1分', { exact: true }).click();
  await p.locator('.play-top .timer').filter({ hasText: /2:[4-5][0-9]/ }).waitFor();
  await bar.getByText(/スマホ/).click();
  const size = await p.locator('.test-phone .play-solo').evaluate((el) => [el.offsetWidth, el.offsetHeight]);
  assert.deepEqual(size, [844, 390]);
  await p.locator('.side').getByText('緊急停止', { exact: true }).click();
  await p.getByText('緊急停止中です').waitFor();
  await p.reload();
  await p.getByText('緊急停止を解除する').click();
  await bar.getByText(/次のフェーズ/).click();
  await p.locator('.play-top').getByText('終了場面').waitFor();
  console.log('会話グループ、スマホ表示、時間変更、緊急停止と復帰を確認');

  await p.goto('/solo/' + scenario.id + '#' + key);
  await p.getByText('最初から', { exact: true }).click();
  await p.locator('.stage').getByText(/ゲームを始める/).click();
  await bar.getByLabel('視点').selectOption({ index: 2 });
  await p.getByText('Bの台本', { exact: true }).first().waitFor();
  await p.reload();
  await p.getByText(/続きから/).click();
  await p.getByText('Bの台本', { exact: true }).first().waitFor();
  await bar.getByText(/次のフェーズ/).click();
  await bar.getByText(/エンディング一覧/).click();
  await p.getByText(/✓ 終了場面/).first().waitFor();
  console.log('1人用キー、視点の保存と復元、エンディングを確認');

  const { code: live } = await api('POST', '/rooms', { scenarioId: scenario.id, mode: 'gm' });
  const { key: watchKey } = await api('GET', '/rooms/' + live + '/watch-key');
  assert.equal((await ctx.request.get('/api/rooms/' + live + '/watch')).status(), 403);
  await api('POST', '/rooms/' + live + '/act', { a: { t: 'gm.start', force: true } });
  await p.goto('/r/' + live);
  await p.locator('.side').getByText('卓を中断する').click();
  await p.getByText('この卓は中断中です').waitFor();
  const visitor = await browser.newPage({ baseURL });
  monitor(visitor);
  await visitor.goto('/watch/' + live + '#' + watchKey);
  await visitor.getByText('この卓は中断中です').waitFor();
  assert.equal(await visitor.getByText('卓を再開する').count(), 0);
  await p.getByText('卓を再開する').click();
  await visitor.getByText('観戦専用').first().waitFor();
  assert.equal(await visitor.locator('.play-bottom button').count(), 0);
  await visitor.close();
  console.log('卓の中断、観戦リンクの認証と操作制限を確認');
}

// WAV 16-bit PCM、モノラルの短い確認音。ネットからの音声取得や再生APIのモックは使わない。
function tone(seconds = 1.8) {
  const rate = 16000;
  const frames = Math.round(seconds * rate);
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++)
    wav.writeInt16LE(Math.round(1800 * Math.sin(2 * Math.PI * 440 * i / rate)), 44 + i * 2);
  return wav;
}

async function checkVoice(path) {
  const { scenario } = await api('GET', path);
  const upload = await ctx.request.post('/api' + path + '/assets', {
    headers: { 'content-type': 'audio/wav', 'x-filename': 'tone.wav', 'if-match': String(scenario.updatedAt) },
    data: tone(),
  });
  assert.ok(upload.ok(), '音声素材の追加失敗 ' + upload.status());
  const { scenario: sc } = await api('GET', path);
  sc.characters = sc.characters.slice(0, 1);
  sc.meta.playersMin = 1;
  sc.look.textSpeed = 0;
  sc.phases = [{
    id: 'voice', name: '音声テスト', kind: 'script', narrator: 'anyone', advance: 'gm',
    next: { type: 'end' },
    body: 'A「読み上げ中<ボイス:tone>」\n\n自動送り後\n\nA「スキップ可<ボイス:tone|途中で次へ>」\n\nスキップ後\n\nA「流し続ける<ボイス:tone|流し続ける>」\n\n継続中',
  }];
  const { code } = await api('POST', path + '/test', { scenario: sc });
  // 生成された実際の Audio 要素を記録し、再生イベント、時間、停止を調べる。
  await p.addInitScript(() => {
    window.sounds = [];
    window.Audio = new Proxy(window.Audio, { construct(target, args) {
      const audio = Reflect.construct(target, args);
      if (args.length) window.sounds.push(audio);
      return audio;
    } });
  });
  await p.goto('/r/' + code);
  await p.getByLabel('視点').selectOption({ index: 1 });
  await p.locator('.play-top .me-chip').getByText('プレイヤー').waitFor();
  await p.locator('.stage').getByText(/ゲームを始める/).click();
  const text = p.locator('.textwin-body');
  const playing = (index) => p.waitForFunction((i) => window.sounds[i]?.currentTime > 0.05 && !window.sounds[i].paused, index);
  await playing(0);
  assert.ok(await p.locator('.play-bottom .btn-primary').isDisabled());
  await text.click();
  await p.waitForTimeout(150);
  assert.match(await text.innerText(), /読み上げ中/);
  await text.getByText('自動送り後', { exact: true }).first().waitFor();
  assert.ok(await p.evaluate(() => window.sounds[0].ended && window.sounds[0].currentTime > 1.6));
  await text.click();
  await playing(1);
  await text.click();
  await text.getByText('スキップ後', { exact: true }).first().waitFor();
  assert.ok(await p.evaluate(() => window.sounds[1].paused && !window.sounds[1].ended));
  await text.click();
  await playing(2);
  await text.click();
  await text.getByText('継続中', { exact: true }).first().waitFor();
  assert.ok(await p.evaluate(() => !window.sounds[2].paused));
  await p.waitForFunction(() => window.sounds[2].ended);
  assert.match(await text.innerText(), /継続中/);
  console.log('実音声の待機、自動送り、途中停止、流し続ける動作を確認');
}

try {
  const name = 'playtest' + Date.now();
  const login = await ctx.request.get('/api/auth/dev-login?name=' + name, { maxRedirects: 0 });
  assert.equal(login.status(), 302, 'ローカル環境で DEV_LOGIN=1 を設定してください');
  const { id } = await api('POST', '/scenarios', { title: name, template: 'blank' });
  const path = '/scenarios/' + id;
  try {
    await checkPlay(path);
    await checkVoice(path);
    assert.deepEqual(errors, []);
  } finally {
    await api('DELETE', path);
  }
} finally {
  await browser.close();
}
