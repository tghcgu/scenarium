// DEV_LOGIN=1 のローカルサーバーにテスト用の作品を作り、2人の盤面を確認する。
import assert from 'node:assert/strict';
import { baseURL, launchBrowser } from './qa-browser.mjs';

const browser = await launchBrowser();
const ctx = await browser.newContext({ baseURL, viewport:{ width:1460, height:900 } });
const errors = [];
const p = await ctx.newPage();
p.setDefaultTimeout(10000);
p.on('pageerror',e => errors.push(e.message));
const actions = [];
p.on('request',req => {
  if (req.url().endsWith('/act')) actions.push(req.postDataJSON().a);
});
async function api(method, url, data) {
  const response = await ctx.request.fetch('/api'+url,{ method,data });
  assert.ok(response.ok(),method+' '+url+' '+response.status()+' '+(await response.text()).slice(0,200));
  return response.json();
}

async function drag(x,y,dx,dy) {
  await p.mouse.move(x,y);
  await p.mouse.down();
  await p.mouse.move(x+dx,y+dy,{ steps:12 });
  await p.mouse.up();
}

async function check(id) {
  const path = '/scenarios/'+id;
  const { scenario } = await api('GET',path);
  scenario.characters = ['a','b'].map(id => ({ id,name:id,playable:true }));
  scenario.items = ['鍵','手紙','時計'].map((name,i) => ({id:'card'+i,name,kind:'info',tab:i<2?'机':'棚'}));
  Object.assign(scenario.meta,{ playersMin:2, playersMax:2 });
  const screen = { elements:[
    { id:'sample',type:'button',label:'移動する札', x:40,y:40,w:20,h:18,movable:true },
    { id:'note',type:'text',label:'固定した見出し', x:8,y:5,w:38,h:10,pinned:true },
  ] };
  scenario.phases = [{ id:'one', kind:'board', name:'机', advance:'gm', next:{ type:'end' }, screen }];
  await api('PUT',path,scenario);
  await p.goto('/edit/'+id);
  await p.locator('.phase-item').first().click();
  await p.locator('.phase-tabs').getByText(/画面/).click();
  await p.getByText(/今の盤面からセットを作る/).click();
  await p.getByLabel('盤面の拡大・縮小').check();
  await p.getByLabel('カードを動かす').check();
  const saved = p.waitForResponse(r => r.request().method()==='PUT' && r.url().endsWith(path) && r.request().postDataJSON().boardSets?.[0]?.screen?.gridSize===5);
  await p.getByLabel('グリッドに合わせる').check();
  assert.equal((await saved).status(),200);
  const loaded = (await api('GET',path)).scenario;
  assert.equal(loaded.boardSets[0].id,loaded.phases[0].boardSetId);
  assert.equal(loaded.boardSets[0].screen.zoomable,true);
  assert.equal(loaded.boardSets[0].screen.moveCards,true);
  assert.equal(loaded.boardSets[0].screen.gridSize,5);
  await p.getByRole('button',{name:'カードを自動で並べる'}).click();
  const dialog = p.getByRole('dialog');
  await dialog.getByRole('button',{name:'すべて選択'}).click();
  await dialog.getByLabel('順番 2 手紙').fill('0');
  await dialog.getByLabel('グループ名を見出しとして全員に表示').check();
  assert.equal(await dialog.locator('.arrange-heading').count(),2);
  assert.equal(await dialog.locator('.arrange-card').first().innerText(),'手紙');
  const savedCount = count => p.waitForResponse(r => r.request().method()==='PUT' && r.url().endsWith(path) &&
    r.request().postDataJSON().boardSets?.[0]?.screen?.elements.length===count);
  const placed = savedCount(7);
  await dialog.getByRole('button',{name:'3枚を配置'}).click();
  assert.equal((await placed).status(),200);
  const arranged = (await api('GET',path)).scenario.boardSets[0].screen.elements;
  assert.equal(arranged.find(e => e.item==='card1').arrangement.order,0);
  const undone = savedCount(2);
  await p.keyboard.press('Control+z');
  assert.equal((await undone).status(),200);
  const { code } = await api('POST',path+'/test',{ phaseId:'one' });
  await p.goto('/r/'+code);
  const a = p.locator('.multi-pane').first();
  const b = p.locator('.multi-pane').last();
  const card = a.locator('[data-card="sample"]');
  const pin = a.locator('.board-fixed');
  await card.waitFor();
  await b.locator('[data-card="sample"]').waitFor();
  const stage = await a.locator('.stage').boundingBox();
  const original = await card.boundingBox();
  const title = await pin.getByText('固定した見出し').boundingBox();
  await a.getByLabel('盤面を拡大').click();
  const zoomed = await card.boundingBox();
  assert.ok(Math.abs(zoomed.width/original.width-1.5)<0.01);
  assert.equal(await b.getByLabel('盤面を等倍に戻す').innerText(),'100%');
  await drag(stage.x+stage.width*.2,stage.y+stage.height*.7,stage.width*.1,0);
  const panned = await card.boundingBox();
  assert.ok(Math.abs((panned.x-zoomed.x)/stage.width-.1)<.01);
  assert.deepEqual(title,await pin.getByText('固定した見出し').boundingBox());
  await drag(panned.x+panned.width/2,panned.y+panned.height/2,stage.width*.144,stage.height*.081);
  await b.locator('[data-card="sample"][style*="left: 50%"][style*="top: 45%"]').waitFor();
  assert.deepEqual(actions.filter(a => a.t==='board.move').map(a => [a.element,a.x,a.y]),[['sample',50,45]]);
  assert.equal(actions.filter(a => a.t==='click').length,0);
  await a.getByLabel('盤面を等倍に戻す').click();
  assert.equal((await card.boundingBox()).width,original.width);
  await Promise.all([
    p.waitForRequest(req => req.url().endsWith('/act') && req.postDataJSON().a.t==='click'),
    card.click(),
  ]);
  assert.equal(actions.filter(a => a.t==='click').length,1);
  assert.deepEqual(errors,[]);
  console.log('自由盤面セットの作成・保存、カード自動配置と取り消し、個別の倍率と移動、固定表示、グリッド、2人の位置同期、ドラッグとクリックの区別を確認');
}

try {
  const name = 'board'+Date.now();
  const login = await ctx.request.get('/api/auth/dev-login?name='+name,{ maxRedirects:0 });
  assert.equal(login.status(),302,'DEV_LOGIN=1 のローカル環境を指定してください');
  const { id } = await api('POST','/scenarios',{ title:name,template:'blank' });
  try {
    await check(id);
  } finally {
    await api('DELETE','/scenarios/'+id);
  }
} finally {
  await browser.close();
}
