import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { Asset, Scenario } from '../../../shared/scenario';

type Portable = Omit<Scenario, 'assets'> & { assets: (Asset & { data?: string })[] };
// サーバーの素材アップロードと同じ上限を展開前にも確認する。
const maxAssetBytes = 24 * 1024 * 1024;
const excel = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const sheets = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel = (type: string, target: string) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${office}/${type}" Target="${target}"/></Relationships>`;
const escapeXml = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function archive(files: Record<string,Uint8Array>, type: string) {
  return new Blob([Uint8Array.from(zipSync(files,{ level: 3 }))], { type });
}

async function unpack(file: File, allowed: (name:string) => boolean) {
  let total = 0;
  const entries = new Set<string>();
  if (file.size > 100 * 1024 * 1024) throw Error('圧縮ファイルは100MB以下にしてください');
  return unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: entry => {
    if (!allowed(entry.name)) return false;
    if (entries.has(entry.name)) throw Error('圧縮ファイル内の名前が重複しています');
    entries.add(entry.name);
    if (/^assets\//i.test(entry.name) && entry.originalSize > maxAssetBytes) throw Error('素材は1件24MBまでです');
    total += entry.originalSize;
    if (entries.size > 3000 || total > 100 * 1024 * 1024) throw Error('展開サイズが上限を超えました');
    return true;
  }});
}

export function sheet(rows: string[][]) {
  // セルを文字列として保存し、等号で始まるセリフも数式にしない。
  const body = rows.map((row,i) => `<row r="${i+1}">${row.map((v,j) => `<c r="${'ABCD'[j]}${i+1}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(v)}</t></is></c>`).join('')}</row>`).join('');
  return archive({
    '[Content_Types].xml':strToU8(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${excel}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${excel}.worksheet+xml"/></Types>`),
    '_rels/.rels':strToU8(rel('officeDocument','xl/workbook.xml')),
    'xl/workbook.xml':strToU8(`<workbook xmlns="${sheets}" xmlns:r="${office}"><sheets><sheet name="翻訳" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels':strToU8(rel('worksheet','worksheets/sheet1.xml')),
    'xl/worksheets/sheet1.xml':strToU8(`<worksheet xmlns="${sheets}"><cols><col min="1" max="2" width="26" customWidth="1"/><col min="3" max="4" width="60" customWidth="1"/></cols><sheetData>${body}</sheetData></worksheet>`),
  },excel+'.sheet');
}

export async function readSheet(file: File) {
  const files = await unpack(file,n => ['xl/worksheets/sheet1.xml','xl/sharedStrings.xml'].includes(n));
  const parse = (name:string) => {
    if (!files[name]) throw Error('Excelのシートが見つかりません');
    const xml = new DOMParser().parseFromString(strFromU8(files[name]),'application/xml');
    if (xml.querySelector('parsererror')) throw Error('Excelの形式が正しくありません');
    return xml;
  };
  const text = (el:Element) => Array.from(el.querySelectorAll('t'), t => t.textContent ?? '').join('');
  const strings = files['xl/sharedStrings.xml'] ? Array.from(parse('xl/sharedStrings.xml').querySelectorAll('si'),text) : [];
  return Array.from(parse('xl/worksheets/sheet1.xml').querySelectorAll('row'),row => {
    const cells:string[] = [];
    for (const c of row.querySelectorAll('c')) {
      const i = 'ABCD'.indexOf(c.getAttribute('r')?.replace(/\d/g,'') ?? '-');
      if (i < 0 || c.querySelector('f')) continue;
      const v = c.querySelector('v')?.textContent ?? '';
      cells[i] = c.getAttribute('t')==='s' ? strings[Number(v)] : c.getAttribute('t')==='inlineStr' ? text(c) : v;
    }
    return cells;
  });
}

// 翻訳担当者向け。選択したファイルと対応表だけを入れ、作品本文や署名付きURLを含めない。
export async function packTranslationMedia(assets: Asset[], urlFor:(id:string) => string|undefined) {
  const files: Record<string,Uint8Array> = {};
  const list: {entry:string; name:string; id:string}[] = [];
  let size = 0;
  for (const asset of assets) {
    const url = urlFor(asset.id);
    if (!url || !url.startsWith('/media/')) throw Error(asset.name+' の素材が見つかりません');
    const response = await fetch(url, {mode:'same-origin',redirect:'error'});
    if (!response.ok) throw Error(asset.name+' の取得に失敗しました');
    const data = new Uint8Array(await response.arrayBuffer());
    size += data.length;
    if (size > 100 * 1024 * 1024) throw Error('100MiBを超えています。分けて書き出してください');
    const entry = 'media/' + String(list.length + 1).padStart(3,'0') + (asset.file.match(/\.[a-z0-9]+$/i)?.[0] ?? '');
    files[entry] = data;
    list.push({entry,name:asset.name,id:asset.id});
  }
  files['index.json'] = strToU8(JSON.stringify(list,null,2));
  return archive(files,'application/zip');
}

export function packScenario(sc: Portable) {
  const files: Record<string,Uint8Array> = {};
  const manifest = sc.assets.map((a,i) => {
    const { data,...asset } = a;
    if (!data) throw Error(a.name+' の素材がありません');
    const [,mime,base64] = /^data:([^;]+);base64,(.+)$/.exec(data) ?? [];
    if (!base64) throw Error('素材を読み込めません');
    const entry = 'assets/' + i + (a.file.match(/\.[a-z0-9]+$/i)?.[0] ?? '');
    files[entry] = Uint8Array.from(atob(base64),c => c.charCodeAt(0));
    return { ...asset,entry,mime };
  });
  files['scenario.json'] = strToU8(JSON.stringify({...sc, assets:manifest},null,2));
  return archive(files,'application/zip');
}

export async function readScenario(file: File) {
  if (!file.name.toLowerCase().endsWith('.zip')) {
    try { return JSON.parse(await file.text()); }
    catch { throw Error('作品のJSONの形式が正しくありません'); }
  }
  const assetPath = /^assets\/\d+(?:\.[a-z0-9]+)?$/i;
  const files = await unpack(file,n => n==='scenario.json' || assetPath.test(n));
  if (!files['scenario.json']) throw Error('作品のscenario.jsonが見つかりません');
  let sc;
  try { sc = JSON.parse(strFromU8(files['scenario.json'])); }
  catch { throw Error('作品のscenario.jsonの形式が正しくありません'); }
  if (!Array.isArray(sc?.assets)) throw Error('作品の素材一覧が正しくありません');
  const used = new Set<string>();
  for (const a of sc.assets) {
    if (typeof a?.entry !== 'string' || !assetPath.test(a.entry) || typeof a.mime !== 'string' ||
        !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(a.mime)) throw Error('ZIP内の素材の指定が正しくありません');
    if (used.has(a.entry)) throw Error('ZIP内の素材の指定が重複しています');
    used.add(a.entry);
    const bytes = files[a.entry];
    if (!(bytes instanceof Uint8Array) || !bytes.length) throw Error('素材が不足しています');
    if (bytes.length > maxAssetBytes) throw Error('素材は1件24MBまでです');
    let binary = '';
    for (let i=0; i<bytes.length; i+=16384) binary += String.fromCharCode(...bytes.subarray(i,i+16384));
    a.data = 'data:' + a.mime + ';base64,' + btoa(binary);
    delete a.entry;
    delete a.mime;
  }
  return sc as Portable;
}
