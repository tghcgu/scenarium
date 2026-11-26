// 素材（画像・音声）は推測できない署名付きURLでだけ配る。
// 見てよい人にしかURLを渡さないので、HOの画像などをURL直打ちで覗かれない。
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

let secret: Buffer = randomBytes(32);

export function initSecret(dataDir: string) {
  mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'secret.key');
  if (existsSync(file)) {
    secret = Buffer.from(readFileSync(file, 'utf8').trim(), 'base64');
  } else {
    secret = randomBytes(32);
    writeFileSync(file, secret.toString('base64'));
  }
}

export function hmac(text: string, length = 24): string {
  return createHmac('sha256', secret).update(text).digest('base64url').slice(0, length);
}

export function signMedia(scope: string, file: string): string {
  return hmac(`${scope}\n${file}`);
}

export function verifyMedia(scope: string, file: string, sig: string): boolean {
  const expected = Buffer.from(signMedia(scope, file));
  const got = Buffer.from(sig);
  return expected.length === got.length && timingSafeEqual(expected, got);
}

/** scope: s.<シナリオID> */
export function mediaUrl(scope: string, file: string): string {
  const encoded = file.split('/').map(encodeURIComponent).join('/');
  return `/media/${encodeURIComponent(scope)}/${signMedia(scope, file)}/${encoded}`;
}

export function scenarioScope(scenarioId: string) {
  return `s.${scenarioId}`;
}

export function editorKey(password: string) {
  return hmac(`editor\n${password}`, 32);
}
