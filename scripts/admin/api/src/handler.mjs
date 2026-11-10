// 管理アプリ（Windows・iOS）用の API。Lambda 関数 URL から呼ばれる。
// 中身は手元の server.mjs と同じ lib/routes.mjs。違いは「Cognito の管理者プールのトークンが必須」と「IP を返さない」だけ。
// トークンが無い・無効な呼び出しは AWS を一切読まずに 401 を返す。

import { makeVerifier } from './auth.mjs';
import { route } from '../../lib/routes.mjs';

const verifyToken = makeVerifier({
  region: process.env.AWS_REGION || 'ap-northeast-1',
  userPoolId: process.env.ADMIN_POOL_ID,
  clientId: process.env.ADMIN_CLIENT_ID,
});

const reply = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});

// CORS はここで返す。関数 URL の CORS 設定は https/http の Origin しか受け付けず、Windows アプリの app://admin を書けない
const ORIGINS = new Set(['app://admin', 'https://admin.kurofukubo.invalid']);

export async function handler(event, ctx, deps = { verifyToken, route }) {
  const origin = event.headers?.origin || '';
  const res = await handle(event, ctx, deps);
  res.headers = { ...res.headers, vary: 'Origin' };
  if (ORIGINS.has(origin)) res.headers['access-control-allow-origin'] = origin;
  return res;
}

async function handle(event, _ctx, deps) {
  const method = event.requestContext?.http?.method || 'GET';
  const path = event.rawPath || '/';
  if (method === 'OPTIONS') {
    return { statusCode: 204, headers: {
      'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '600',
    } };
  }
  const auth = event.headers?.authorization || event.headers?.Authorization || '';
  const claims = await deps.verifyToken(auth.replace(/^Bearer\s+/i, ''));
  if (!claims) return reply(401, { error: 'ログインし直してください' });

  if (method === 'GET' && path === '/api/health') return reply(200, { ok: true });
  if (method === 'POST' && !/^application\/json\b/i.test(event.headers?.['content-type'] || '')) {
    return reply(415, { error: 'content-type は application/json にしてください' });
  }
  const raw = event.body ? (event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body) : '';
  const r = await deps.route(method, path, new URLSearchParams(event.rawQueryString || ''), raw, { hideIps: true });
  if (!r) return reply(404, { error: 'not found' });
  // 失敗の中身（ARN やアカウント番号が混ざりうる）はログにだけ残し、画面には返さない
  if (r.status >= 500) { console.error(path, r.body?.error); return reply(r.status, { error: '取得できませんでした（詳細は Lambda のログ）' }); }
  return reply(r.status, r.body);
}
