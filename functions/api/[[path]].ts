// Cloudflare Pages Functions：/api/* をすべて受け取る
import { handleApi } from '../../core/server/api';
import type { Env } from '../../core/server/env';

export const onRequest: PagesFunction<Env> = (ctx) => handleApi({ request: ctx.request, env: ctx.env, waitUntil: (p) => ctx.waitUntil(p) });
