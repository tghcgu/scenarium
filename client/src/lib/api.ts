// ブラウザ利用とDiscordログインのどちらも、同一サイトのCookieで識別する。
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public data: unknown,
    public code?: string,
  ) {
    super(message);
  }
}

export async function api<T = unknown>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const h: Record<string, string> = { ...headers };
  const isBlob = body instanceof Blob || body instanceof ArrayBuffer;
  if (body !== undefined && !isBlob) h['content-type'] = 'application/json';
  const res = await fetch(path, {
    method,
    headers: h,
    credentials: 'same-origin',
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
    const j = json as { error?: string; code?: string };
    // 編集中のデータを失わないよう、部屋の参加期限が切れたときだけ入口へ戻す。
    if (res.status === 401 && j?.code === 'entry') location.reload();
    throw new ApiError(res.status, j?.error ?? `エラー（${res.status}）`, json, j?.code);
  }
  return json as T;
}

export interface MeUser {
  id: string;
  name: string;
  avatar?: string;
  /** ブラウザからのゲスト参加（部屋で遊ぶ目的のみ） */
  guest?: boolean;
}

export interface Me {
  user: MeUser | null;
  admin: boolean;
  devLogin: boolean;
  discord: {
    loginReady: boolean;
    botReady: boolean;
    appSecretReady: boolean;
    clientId: string | null;
    redirectUrl: string;
    interactionsUrl: string;
    inviteUrl: string | null;
    appName: string | null;
  };
}

export function loginUrl() {
  return `/api/auth/login?return=${encodeURIComponent(location.pathname + location.search)}`;
}

export async function logout() {
  await api('POST', '/api/auth/logout');
  location.href = '/';
}
