// samples/ のシナリオと素材を、サーバーに同梱するための TypeScript ファイルにまとめる
// 使い方: npm run gen:samples （samples/ を変えたら実行）
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const samplesDir = path.join(root, 'samples');
const out = path.join(root, 'core', 'server', 'samples.gen.ts');

const TYPES = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

const samples = [];
for (const name of readdirSync(samplesDir).sort()) {
  const dir = path.join(samplesDir, name);
  if (!statSync(dir).isDirectory()) continue;
  const scenario = JSON.parse(readFileSync(path.join(dir, 'scenario.json'), 'utf8'));
  const assets = {};
  const assetsDir = path.join(dir, 'assets');
  for (const f of readdirSync(assetsDir).sort()) {
    const ext = path.extname(f).toLowerCase();
    const type = TYPES[ext];
    if (!type) continue;
    const buf = readFileSync(path.join(assetsDir, f));
    assets[`assets/${f}`] = ext === '.svg' ? { type, text: buf.toString('utf8') } : { type, b64: buf.toString('base64') };
  }
  samples.push({ id: name, scenario, assets });
}

const body = `// このファイルは scripts/gen-samples.mjs が自動で作ります（直接編集しないでください）
export interface SampleAsset { type: string; text?: string; b64?: string }
export interface Sample { id: string; scenario: unknown; assets: Record<string, SampleAsset> }
export const SAMPLES_VERSION = ${JSON.stringify(String(samples.map((s) => s.scenario.updatedAt ?? 0).join('-')))};
export const SAMPLES: Sample[] = ${JSON.stringify(samples)};
`;
writeFileSync(out, body);
console.log(`samples.gen.ts を作りました（${samples.length}本）`);
