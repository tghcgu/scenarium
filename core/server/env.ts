// Cloudflare Pages Functions の環境（バインディングと秘密の値）
export interface Env {
  DB: D1Database;
  MEDIA_KV: KVNamespace;
  /** セッションと素材URLの署名に使う秘密の値 */
  APP_SECRET?: string;
  /** Discord Developer Portal のアプリの値 */
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
  DISCORD_PUBLIC_KEY?: string;
  DISCORD_TOKEN?: string;
  /** 管理者のDiscordユーザーID（カンマ区切り）。空ならDiscordアプリの持ち主 */
  ADMIN_DISCORD_IDS?: string;
  /** ローカル開発用の仮ログイン（.dev.vars でだけ 1 にする） */
  DEV_LOGIN?: string;
}

export interface Ctx {
  request: Request;
  env: Env;
  waitUntil: (p: Promise<unknown>) => void;
}
