// DEV_LOGIN=1 のローカル環境で、登録前の画像・WAVの変換を確認する。
import assert from 'node:assert/strict';
import { baseURL, launchBrowser } from './qa-browser.mjs';

const browser=await launchBrowser();
const context=await browser.newContext({baseURL});
const page=await context.newPage();
page.setDefaultTimeout(10000);
const errors=[];
const uploads=[];
page.on('pageerror',error => errors.push(error.message));
page.on('request',r => {
  if (r.method()==='POST' && r.url().endsWith('/assets')) uploads.push(r.headers()['content-type']);
});
const name='optimize'+Date.now();
const wav = Buffer.alloc(44+48000*2);
wav.write('RIFF'); wav.writeUInt32LE(wav.length-8,4); wav.write('WAVEfmt ',8); wav.writeUInt32LE(16,16);
wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22); wav.writeUInt32LE(48000,24); wav.writeUInt32LE(96000,28);
wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34); wav.write('data',36); wav.writeUInt32LE(96000,40);
for (let i=0;i<48000;i++) wav.writeInt16LE(Math.round(Math.sin(i/20)*3000),44+2*i);

let id;
try {
  assert.equal((await context.request.get('/api/auth/dev-login?name='+name,{maxRedirects:0})).status(),302);
  const response=await context.request.post('/api/scenarios',{data:{title:name,template:'blank'}});
  assert.ok(response.ok());
  id=(await response.json()).id;
  await page.goto('/edit/'+id+'#assets');
  const png = await page.evaluate(() => {
    const canvas=document.createElement('canvas');
    canvas.width=3200;
    canvas.height=1024;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#c8a03c';
    ctx.fillRect(10,10,3000,900);
    return canvas.toDataURL().split(',')[1];
  });
  const toggle=page.getByLabel('画像・音声をまとめて軽量化してから登録');
  assert.ok(!await toggle.isChecked());
  await toggle.check();
  await page.locator('.dropzone input').setInputFiles([
    {name:'card.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')},
    {name:'effect.wav',mimeType:'audio/wav',buffer:wav},
    {name:'test.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF')},
  ]);
  await page.getByText('送信前の確認').waitFor();
  assert.equal(uploads.length,0);
  assert.equal(await page.getByLabel('軽量版を使う').count(),2);
  await page.getByText('原本と軽量版を比較').first().click();
  await page.waitForFunction(() => document.querySelectorAll('details[open] img')[1]?.naturalWidth===2560);
  await page.getByLabel('軽量版を使う').first().uncheck();
  await page.getByLabel('軽量版を使う').first().check();
  await page.getByLabel('test.pdf').uncheck();
  await page.getByRole('button',{name:'2件を登録'}).click();
  await page.locator('.asset-card').nth(1).waitFor();
  assert.deepEqual(uploads,['image/webp','audio/wav']);
  await page.getByText('保存済み',{exact:true}).waitFor();
  const sc=await (await context.request.get('/api/scenarios/'+id+'/export?assets=1')).json();
  const stored=Buffer.from(sc.assets.find(a => a.kind==='audio').data.split(',')[1],'base64');
  assert.equal(stored.readUInt32LE(24),32000);
  assert.ok(stored.length<wav.length);
  await page.reload();
  await page.locator('.asset-card').nth(1).waitFor();
  assert.equal(await page.locator('.asset-card').count(),2);
  assert.deepEqual(errors,[]);
  console.log('登録前の変換、画像の縮小、WAV音声の変換、選択、送信内容、再読込を確認');
} finally {
  if (id) await context.request.delete('/api/scenarios/'+id);
  await browser.close();
}
