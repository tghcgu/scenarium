import { build } from 'esbuild';
import { readdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const outdir = await mkdtemp(join(tmpdir(), 'scenarium-tests-'));
try {
  const files = (await readdir('tests')).filter(name => name.endsWith('.test.ts'));
  if (!files.length) throw Error('テストがありません');
  await build({
    entryPoints: files.map(name => 'tests/' + name), bundle: true, platform: 'node',
    format: 'esm', outExtension: { '.js': '.mjs' }, outdir, target: 'node22',
  });
  const run = spawnSync(process.execPath, ['--test', ...files.map(name => join(outdir, name.replace(/\.ts$/, '.mjs')))], { stdio: 'inherit' });
  if (run.error) throw run.error;
  process.exitCode = run.status ?? 1;
} finally {
  await rm(outdir, { recursive: true, force: true });
}
