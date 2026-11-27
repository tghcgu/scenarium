// Cloudflare Pages Functions：/media/* （署名付きURLの素材）
import type { Env } from '../../core/server/env';
import { handleMedia } from '../../core/server/media';

export const onRequest: PagesFunction<Env> = (ctx) => handleMedia({ request: ctx.request, env: ctx.env, waitUntil: (p) => ctx.waitUntil(p) });
