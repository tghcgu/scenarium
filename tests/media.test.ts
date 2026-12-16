import test from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { packScenario, readScenario } from '../client/src/lib/archive';
import type { Env } from '../core/server/env';
import { assetKey, detectMediaType, MAX_ASSET_BYTES } from '../core/server/media';
import { SAMPLES } from '../core/server/samples.gen';
import { exportJson, importJson, type ScenarioRow } from '../core/server/scenarios';
import { HttpError } from '../core/server/util';
import { createScenario, type Scenario } from '../shared/scenario';

const user = { id:'author', name:'作者' };
const base = createScenario('story','テスト','blank');
const image = { id:'cover', kind:'image', name:'表紙', file:'assets/表紙.png', data:'data:image/png;base64,AAEC' };
const second = { ...image, id:'photo', name:'写真', file:'photo.png' };
const badRequest = (e:unknown) => e instanceof HttpError && e.status === 400;

function storage(failure?:'kv'|'db') {
  const files = new Map<string, { value:Uint8Array; metadata:{type:string} }>();
  const rows: Scenario[] = [];
  const written:string[] = [];
  const env = {
    DB: { prepare:() => ({ bind:(...args:unknown[]) => ({
      first:async () => null,
      run:async () => {
        if (failure==='db') throw Error('DB failed');
        rows.push(JSON.parse(args[5] as string));
      },
    }) }) },
    MEDIA_KV: {
      put:async (key:string, value:Uint8Array, { metadata }:{ metadata:{type:string} }) => {
        if (failure==='kv' && written.length) throw Error('KV failed');
        written.push(key);
        files.set(key,{ value, metadata });
      },
      delete:async (key:string) => files.delete(key),
      getWithMetadata:async (key:string) => files.get(key) ?? { value:null },
    },
  } as unknown as Env;
  return { env, files, rows, written };
}

test('素材一覧の形式、相対パス、重複、MIME、拡張子、種別を保存前に検査する', async () => {
  const { env, rows, written } = storage();
  const bad = (assets:unknown) => assert.rejects(importJson(env,user,{...base,assets}),badRequest);
  for (const invalid of [null,{},'assets',[null],[1],[{}],[[image]]]) await bad(invalid);
  for (const file of ['/a.png','../a.png','a/./b.png','x//b.png','x\\b.png','a\0.png','C:/x.png',
    'https://a/b.png','%2e%2e/b.png','あ'.repeat(180)+'.png','a.exe','a.jpg',image.file]) {
    await bad([image,{...second,file}]);
  }
  for (const data of [false,{},'','data:text/html;base64,AAEC','data:image/unknown;base64,AAEC',
    'data:application/pdf;base64,AAEC','data:image/png;charset=utf-8;base64,AAEC']) await bad([image,{...second,data}]);
  await bad([image,{...second,kind:'audio'}]);
  assert.equal(detectMediaType('constructor',''),null);
  assert.deepEqual(written,[]);
  assert.deepEqual(rows,[]);
});

test('最後の素材が壊れている場合もBase64と24MB制限のエラーを返し、先頭の素材も保存しない', async () => {
  const { env, rows, written } = storage();
  const read = (s:string) => importJson(env,user,{...base,assets:[image,{...second,data:'data:image/png;base64,'+s}]});
  for (const data of ['','A','AA=','AA=A','AAA==','a**!','a\n==']) {
    await assert.rejects(read(data),e => badRequest(e) && /写真.*Base64/.test(String(e)));
  }
  await assert.rejects(read('A'.repeat(4*Math.ceil((MAX_ASSET_BYTES+1)/3))),e => badRequest(e) && /24MB/.test(String(e)));
  assert.deepEqual(written,[]);
  assert.deepEqual(rows,[]);
});

test('拡張子の別名、動画と音声のWebMを扱い、素材なしのJSONも読み込める', async () => {
  const { env, rows, files } = storage();
  const assets = [
    ['image','image/jpeg','a.JPEG'], ['video','video/webm','b.webm'],
    ['audio','audio/webm','c.webm'], ['audio','audio/mp3','d.mp3'], ['pdf','application/pdf','e.pdf'],
  ].map(([kind,mime,file],i) => ({id:'m'+i,name:'素材',file,kind,data:'data:'+mime+';base64,AQ=='}));
  const sc = await importJson(env,user,{...base,assets});
  assert.deepEqual([...files.values()].map(f=>f.metadata.type),['image/jpeg','video/webm','audio/webm','audio/mpeg','application/pdf']);
  assert.ok(rows[0].assets.every(a=>!('data' in a)));
  assert.ok(assets[0].data.includes('base64'));
  const copy = await importJson(env,user,sc);
  assert.deepEqual(sc.assets,copy.assets);
  assert.equal(files.size,5);
});

test('素材の途中や作品の保存で失敗したら、今回保存した素材を回収する', async () => {
  for (const fail of ['kv','db'] as const) {
    const { env, files, written, rows } = storage(fail);
    await assert.rejects(importJson(env,user,{...base,assets:[image,second]}),/failed/);
    assert.equal(written.length,fail==='kv' ? 1 : 2);
    assert.equal(files.size,0);
    assert.deepEqual(rows,[]);
  }
});

test('ZIP内の素材一覧に不正な参照や重複があれば読み込みを中止する', async () => {
  const a = { ...image, entry:'assets/0.png', mime:'image/png' };
  for (const assets of [null,{},[null],[a,a],[{...a,entry:'scenario.json'}],[{...a,entry:'assets/1.png'}],
      [{...a,entry:'assets/../0.png'}],[{...a,mime:'image/png;base64,AAEC'}]]) {
    const bytes = zipSync({'scenario.json':strToU8(JSON.stringify({...base,assets})),'assets/0.png':new Uint8Array([1])});
    await assert.rejects(readScenario(new File([Uint8Array.from(bytes)],'test.zip')),/素材/);
  }
});

test('同梱の全作品を素材込みで書き出し、ZIPから作品と素材を復元する', async () => {
  assert.ok(SAMPLES.length);
  for (const sample of SAMPLES) {
    const { env, files } = storage();
    for (const [file,a] of Object.entries(sample.assets)) {
      const value = a.text != null ? strToU8(a.text) : Buffer.from(a.b64 ?? '','base64');
      files.set(assetKey(sample.id,file),{value,metadata:{type:a.type}});
    }
    const row = { id:sample.id, data:JSON.stringify(sample.scenario) } as ScenarioRow;
    const exported = await exportJson(env,row,true) as Parameters<typeof packScenario>[0];
    const json = await readScenario(new File([packScenario(exported)],'test.zip'));
    const sc = await importJson(env,user,json);
    assert.equal(sc.assets.length,exported.assets.length);
    for (const asset of sc.assets) {
      const saved = files.get(assetKey(sc.id,asset.file));
      assert.ok(saved);
      assert.deepEqual([...saved.value], [...files.get(assetKey(sample.id,asset.file))!.value]);
    }
  }
});
