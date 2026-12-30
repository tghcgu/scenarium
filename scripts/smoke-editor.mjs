// ローカル専用。テスト用の非公開作品を作る。実際のDiscord接続は使わない。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { baseURL, launchBrowser } from './qa-browser.mjs';

const browser = await launchBrowser();
const errors = [];
try {
  const a = await browser.newContext({baseURL});
  const b = await browser.newContext({baseURL});
  const page = await a.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror',error => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button',{name:'部屋に参加',exact:true}).waitFor();
  await page.getByRole('button',{name:'部屋を作る',exact:true}).waitFor();
  assert.equal(await page.locator('main p, main img, main section').count(),0,'トップに紹介文や体験版が残っています');
  assert.equal(await page.getByRole('dialog').count(),0);
  assert.equal(await page.getByText('Discordでログイン').count(),0);
  await page.getByRole('button',{name:'作者ログイン'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'仮ログイン',exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({state:'detached'});
  await page.goto('/about');
  await page.getByText('手紙を調べる',{exact:false}).first().click();
  await page.getByText('管理人に聞く',{exact:false}).first().click();
  await page.getByText('推理する',{exact:false}).first().click();
  await page.getByRole('button',{name:'いた',exact:true}).click();
  await page.getByText('正解。',{exact:false}).first().waitFor();
  await page.setViewportSize({width:390,height:844});
  for (const path of ['/','/guide','/guide/ai']) {
    await page.goto(path);
    await page.locator('main').waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true,'横はみ出し '+path);
  }
  const ai = await (await a.request.get('/guide/ai.txt')).text();
  assert.ok(ai.includes('export interface Scenario {'));
  const example = JSON.parse(ai.split('```json')[1].split('```')[0]);
  assert.ok((await (await a.request.get('/api/auth/me')).json()).devLogin);
  const session = Date.now().toString();
  const editId = 'dev-edit'+session;
  const login = async (c,name) => {
    const res = await c.request.get('/api/auth/dev-login?name='+name);
    assert.ok(res.ok());
  };
  await login(a,'owner'+session);
  await login(b,'edit'+session);
  const create = await a.request.post('/api/scenarios/import',{data:example});
  assert.equal(create.status(),200,await create.text());
  const {id} = await create.json();
  const path = '/api/scenarios/'+id;
  const get = async c => (await (await c.request.get(path)).json()).scenario;
  const before = await get(a);
  assert.equal((await b.request.get(path)).status(),403);
  assert.ok((await a.request.post(path+'/editors',{data:{id:editId}})).ok());
  assert.equal((await b.request.post(path+'/visibility',{data:{visibility:'public'}})).status(),403);
  const shared = await (await b.request.get('/api/scenarios')).json();
  assert.ok(shared.find(s => s.id===id && s.shared && s.canEdit && !s.mine));
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/edit/'+id);
  await page.getByText('シナリオの設定',{exact:true}).last().waitFor();
  const remote = await get(b);
  remote.meta.title='共同制作テスト';
  const saved = await b.request.put(path,{data:remote});
  assert.equal(saved.status(),200,await saved.text());
  const stale = await a.request.put(path,{data:before});
  assert.equal(stale.status(),409);
  await page.locator('.ed-title').getByText('共同制作テスト',{exact:true}).or(page.locator('.ed-title',{hasText:'共同制作テスト'})).first().waitFor();
  await page.locator('.ed-nav-item',{hasText:'共同制作'}).click();
  await page.getByText(editId,{exact:true}).waitFor();
  await page.getByText('完走率',{exact:true}).waitFor();
  await page.locator('.ed-nav-item',{hasText:'設定の確認'}).click();
  await page.getByPlaceholder('検索する文').fill('封筒');
  await page.getByPlaceholder('置き換える文').fill('手紙');
  page.on('dialog',d => d.accept());
  await page.getByRole('button',{name:'1件を置換'}).click();
  await page.getByText('保存済み',{exact:true}).waitFor();
  assert.ok((await get(a)).phases[1].body.includes('開いた手紙'));
  await page.locator('.ed-nav-item',{hasText:'翻訳'}).click();
  await page.locator('.ed-main textarea').first().fill('Letter translation');
  await page.getByText('保存済み',{exact:true}).waitFor();
  const exporting = page.waitForEvent('download');
  await page.getByRole('button',{name:'Excel書き出し'}).click();
  const file = await exporting;
  assert.ok((await file.suggestedFilename()).endsWith('.xlsx'));
  await page.locator('.ed-main textarea').first().fill('Changed title');
  // 直前の「Changed title」の保存と取り違えないように、読み込んだ文が送られるのを待つ
  const imported = page.waitForResponse(r => r.request().method()==='PUT' && r.request().postDataJSON()?.translations?.en?.['meta/title']==='Letter translation');
  await page.locator('input[accept=".xlsx"]').setInputFiles({name:'test.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:await readFile(await file.path())});
  assert.equal((await imported).status(),200);
  assert.equal((await get(a)).translations.en['meta/title'],'Letter translation');
  const rev = (await get(a)).updatedAt;
  const asset = await a.request.post(path+'/assets',{headers:{'if-match':String(rev),'content-type':'application/pdf','x-filename':'guide.pdf'}, data:Buffer.from('%PDF-1.4\n%%EOF')});
  assert.equal(asset.status(),200,await asset.text());
  assert.equal((await a.request.put(path,{data:remote})).status(),409);
  const next = await get(a);
  assert.equal(next.assets[0].kind,'pdf');
  await page.reload();
  await page.getByText('素材の翻訳と書き出し',{exact:true}).click();
  await page.getByRole('button',{name:'検索結果を選択'}).click();
  const mediaExport = page.waitForEvent('download');
  await page.getByRole('button',{name:/選択した素材をZIPで保存/}).click();
  const media = unzipSync(await readFile(await (await mediaExport).path()));
  assert.deepEqual(Object.keys(media).sort(),['index.json','media/001.pdf']);
  assert.equal(new TextDecoder().decode(media['media/001.pdf']),'%PDF-1.4\n%%EOF');
  assert.ok(!new TextDecoder().decode(media['index.json']).includes('/media/'));
  assert.equal((await a.request.delete(path+'/assets/'+next.assets[0].id,{headers:{'if-match':String(next.updatedAt)}})).status(),200);
  assert.ok((await a.request.post(path+'/editors',{data:{id:editId,remove:true}})).ok());
  assert.equal((await b.request.get(path)).status(),403);
  const launch = await a.request.post('/api/rooms',{data:{scenarioId:id,mode:'gm',language:'en'}});
  assert.equal(launch.status(),200,await launch.text());
  const stats = await (await a.request.get(path+'/stats')).json();
  assert.equal(stats.total,1);
  assert.equal(stats.started,0);
  assert.equal((await b.request.post(path+'/creation-key',{data:{enabled:true}})).status(),403);
  const issue = async () => (await (await a.request.post(path+'/creation-key',{data:{enabled:true}})).json()).key;
  const key = await issue();
  assert.ok(key);
  assert.equal((await a.request.post(path+'/visibility',{data:{visibility:'public'}})).status(),200);
  const createRoom = key => b.request.post('/api/rooms',{data:{scenarioId:id,mode:'gm',key}});
  assert.equal((await b.request.post(path+'/duplicate')).status(),403);
  assert.equal((await createRoom('')).status(),403);
  assert.equal((await createRoom(key)).status(),200);
  const key2 = await issue();
  assert.notEqual(key2,key);
  assert.equal((await createRoom(key)).status(),403);
  assert.equal((await createRoom(key2)).status(),200);
  assert.ok(!(await (await a.request.get(path+'/export')).text()).includes(key2));
  assert.equal((await a.request.post(path+'/visibility',{data:{visibility:'private'}})).status(),200);
  assert.equal((await createRoom(key2)).status(),403);
  const scenario = await get(a);
  scenario.meta.allowSpotlight = true;
  scenario.items = [{id:'clue',name:'青い便箋',kind:'info',initial:'public',text:'手紙の切れ端'}];
  scenario.hud = {elements:[
    {id:'docs',type:'system',sys:'docs',x:72,y:1,w:10,h:7,label:'資料'},
    {id:'steps',type:'system',sys:'progress',x:20,y:1,w:42,h:7,milestones:[
      {phase:'game',label:'鍵'},{phase:'after',label:'扉'},
    ]},
  ]};
  const content = '<button onclick="this.textContent=42">調べる</button>';
  scenario.look.programs = [
    {id:'title',label:'時計の表',place:'title',content},
    {id:'docs',label:'時計の裏',place:'docs',content},
    {id:'stage',label:'時刻を調べる',place:'overlay',phase:'after',content},
  ];
  scenario.phases = [{
    id:'game',name:'鍵の試験',kind:'free',advance:'auto',next:{type:'next'},
    game:{
      source:'html',mode:'each',results:[{code:'ok',actions:[]}],
      content:`<button onclick="parent.postMessage({type:'scenarium.finish',result:'ok'},'*')">開錠</button>`
    },
  },{id:'after',name:'開いた扉',kind:'free',advance:'gm',next:{type:'end'}}];
  const start = await a.request.post(path+'/test',{data:{scenario}});
  assert.equal(start.status(),200,await start.text());
  const {code} = await start.json();
  await page.goto('/r/'+code);
  await page.locator('.testbar').getByLabel('視点').selectOption({index:1});
  await page.locator('.play-top .me-chip').getByText('プレイヤー').waitFor();
  const checkProgram = async name => {
    await page.getByRole('button',{name,exact:true}).first().click();
    const frame = page.frameLocator('iframe.program-frame').first();
    await frame.getByText('調べる').click();
    await frame.getByText('42').waitFor();
  };
  await checkProgram('時計の表');
  await page.getByRole('dialog').getByLabel('閉じる').click();
  await page.locator('.stage').getByText(/ゲームを始める/).click();
  await page.getByText('ゲームを開く',{exact:true}).first().click();
  await page.frameLocator('.game-stage iframe').first().getByRole('button',{name:'開錠'}).click();
  await page.locator('.play-top').getByText('開いた扉').waitFor();
  await page.locator('.hud-progress [aria-current="step"]',{hasText:'扉'}).waitFor();
  await checkProgram('時刻を調べる');
  await page.getByText('演出を閉じる').click();
  await page.locator('.hud-layer').getByText('資料',{exact:true}).click();
  await checkProgram('時計の裏');
  await page.getByRole('dialog').last().getByLabel('閉じる').click();
  await page.locator('.modal .item-card',{hasText:'青い便箋'}).click();
  await page.getByRole('button',{name:'注目する',exact:true}).click();
  await page.getByRole('button',{name:'注目する',exact:true}).waitFor({state:'detached'});
  await page.getByRole('dialog').getByLabel('閉じる').click();
  await page.locator('.card-spotlight').getByText('開く',{exact:true}).click();
  await page.getByRole('dialog').getByText('手紙の切れ端').waitFor();
  await page.goto('/');
  await page.getByRole('button',{name:'GMの部屋一覧'}).click();
  await page.getByLabel('タイトルまたは部屋コード').fill(code);
  await page.locator('.modal a[href="/r/'+code+'"]').waitFor();
  await page.getByLabel('テストを含める').uncheck();
  await page.getByText('条件に合う部屋がありません。').waitFor();
  assert.deepEqual(errors,[]);
  console.log('公開ページ・ガイド・共同制作・保存競合・置換・Excel・素材ZIP・部屋統計・作成キー・作品内ゲーム・HTMLの配置・カード注目・進み具合・GM一覧 OK');
} finally {
  await browser.close();
}
