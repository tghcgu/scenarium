// サーバーAPIの呼び出し（ログインはDiscordのセッションCookie）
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
    if (res.status === 401 && j?.code === 'login') location.href = `/api/auth/login?return=${encodeURIComponent(location.pathname + location.search)}`;
    // 部屋に入り直してもらう（入口の画面に戻る）
    if (res.status === 401 && j?.code === 'entry') location.reload();
    throw new ApiError(res.status, j?.error ?? `エラー（${res.status}）`, json, j?.code);
  }
  return json as T;
}

export interface MeUser {
  id: string;
  name: string;
  avatar?: string;
  /** Discordでログインせず、部屋に入っただけの人 */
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
