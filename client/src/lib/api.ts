// サーバーAPIの呼び出し
const KEY = 'nz:editorKey';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public data: unknown,
  ) {
    super(message);
  }
}

export function getEditorKey() {
  return localStorage.getItem(KEY) ?? '';
}
export function setEditorKey(k: string) {
  if (k) localStorage.setItem(KEY, k);
  else localStorage.removeItem(KEY);
}

export async function api<T = unknown>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const h: Record<string, string> = { ...headers };
  const isBlob = body instanceof Blob || body instanceof ArrayBuffer;
  if (body !== undefined && !isBlob) h['content-type'] = 'application/json';
  const key = getEditorKey();
  if (key) h['x-editor-key'] = key;
  const res = await fetch(path, {
    method,
    headers: h,
    body: body === undefined ? undefined : isBlob ? (body as BodyInit) : JSON.stringify(body),
  });
  const text = await res.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { error: text };
  }
  if (!res.ok) {
    const j = json as { message?: string; error?: string; errors?: string[] };
    const msg = j?.message ?? j?.error ?? `エラー（${res.status}）`;
    throw new ApiError(res.status, j?.errors?.length ? `${msg}\n${j.errors.join('\n')}` : msg, json);
  }
  return json as T;
}

export interface AppConfig {
  publicUrl: string;
  discord: { enabled: boolean; ready: boolean; inviteUrl?: string };
  editor: { local: boolean; passwordSet: boolean; authed: boolean };
}

// 参加した部屋の記録（このブラウザだけ）
export interface RecentRoom {
  code: string;
  title: string;
  role: string;
  ts: number;
}

export function tokenFor(code: string) {
  return localStorage.getItem(`nz:token:${code}`);
}
export function saveToken(code: string, token: string) {
  localStorage.setItem(`nz:token:${code}`, token);
}
export function clearToken(code: string) {
  localStorage.removeItem(`nz:token:${code}`);
}
export function recentRooms(): RecentRoom[] {
  try {
    return (JSON.parse(localStorage.getItem('nz:recent') ?? '[]') as RecentRoom[]).filter((r) => tokenFor(r.code));
  } catch {
    return [];
  }
}
export function rememberRoom(r: RecentRoom) {
  const list = recentRooms().filter((x) => x.code !== r.code);
  list.unshift(r);
  localStorage.setItem('nz:recent', JSON.stringify(list.slice(0, 12)));
}
export function forgetRoom(code: string) {
  localStorage.setItem('nz:recent', JSON.stringify(recentRooms().filter((x) => x.code !== code)));
  clearToken(code);
}
