// ゲスト帳簿の受け渡し（ブリッジ）をローカルで確かめるための静的サーバー。依存なし。
//   node scripts/guest-bridge-lab/server.mjs        （既定 8791。GUEST_BRIDGE_LAB_PORT で変更）
// Host ヘッダーに関係なく同じファイルを配る。kk.localhost / app.kk.localhost / app.other.localhost
// はブラウザが 127.0.0.1 に解決するので、hosts の編集は不要。本番・アプリ本体には触れない。
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const PORT = Number(process.env.GUEST_BRIDGE_LAB_PORT || 8791);
// 8787（管理ダッシュボード）と 3000・3001 は別の常駐が使う
if ([8787, 3000, 3001].includes(PORT)) { console.error(`ポート ${PORT} は使わない`); process.exit(1); }

const here = path.dirname(fileURLToPath(import.meta.url));
// 配るのはこの一覧だけ。guestBridge.js はコピーせずアプリの実物をそのまま配る
const FILES = {
  '/seed.html': 'seed.html', '/seed.js': 'seed.js',
  '/bridge.html': 'bridge.html', '/bridge.js': 'bridge.js',
  '/host.html': 'host.html', '/host.js': 'host.js',
  '/probe.html': 'probe.html', '/probe.js': 'probe.js',
  '/probe-frame.html': 'probe-frame.html', '/probe-frame.js': 'probe-frame.js',
  '/handoff.html': 'handoff.html', '/handoff.js': 'handoff.js',
  '/presence-lab.html': 'presence-lab.html', '/presence-lab.js': 'presence-lab.js',
  '/export-probe.html': 'export-probe.html', '/export-probe.js': 'export-probe.js',
  '/move-lab.html': 'move-lab.html', '/move-lab.js': 'move-lab.js',
  '/enc-seed.html': 'enc-seed.html', '/enc-seed.js': 'enc-seed.js',
  '/register-lab.html': 'register-lab.html', '/register-lab.js': 'register-lab.js',
  '/lp-mutate.html': 'lp-mutate.html', '/lp-mutate.js': 'lp-mutate.js',
  '/crypto.js': '../../frontend/src/utils/crypto.js',
  '/cryptoStore.js': '../../frontend/src/utils/cryptoStore.js',
  '/dekStore.js': '../../frontend/src/utils/dekStore.js',
  '/guestMove.js': '../../frontend/src/utils/guestMove.js',
  '/config/updates.js': '../../frontend/src/config/updates.js',
  '/config/release.js': '../../frontend/src/config/release.js',
  // updates.js は拡張子なしで './release' を読む（vite は補うがブラウザは補わない）。無いと move-lab.html?do=veteran が読み込みで止まる
  '/config/release': '../../frontend/src/config/release.js',
  '/guestPresence.js': '../../frontend/src/utils/guestPresence.js',
  '/guestBridge.js': '../../frontend/src/utils/guestBridge.js',
  '/guestHandoff.js': '../../frontend/src/utils/guestHandoff.js',
  '/guestMigration.js': '../../frontend/src/utils/guestMigration.js',
};
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp',
};
// lab 用のビルド（build-lab.mjs の出力。本番の接続情報は入っていない）を配る。
//   /app/ 以下                      … ゲスト専用ビルド（dist-guest-lab。登録先・在否ページは app.kk.localhost）
//   それ以外（/・/assets/・/guest-presence.html・/guest-export.html など）… 通常ビルド（dist-lab）。app 役のホスト（app.kk.localhost）で開く想定
const GUEST_DIST = path.resolve(here, '../../frontend/dist-guest-lab');
const APP_DIST = path.resolve(here, '../../frontend/dist-lab');
/** dir の中のファイルに対応させる。外へ出るパス・読めないパスは null */
const distFile = (dir, rel) => {
  try { rel = decodeURIComponent(rel).replace(/\/$/, '/index.html'); } catch { return null; }
  const f = path.resolve(dir, '.' + rel);
  return f.startsWith(dir + path.sep) ? f : null;
};
const fileOf = (p) => {
  if (FILES[p]) return path.join(here, FILES[p]);
  if (p.startsWith('/app/')) return distFile(GUEST_DIST, p.slice('/app'.length));
  return distFile(APP_DIST, p);
};

// lab で引っ越しを意図的に失敗させる切り替え。/__lab/export?off=1 で app 役の受け渡しページが応答しなくなる（?off=0 で戻す）
let exportOff = false;

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  if (p === '/__lab/export') {
    exportOff = u.searchParams.get('off') === '1';
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(exportOff ? '受け渡しページを止めました（応答しない）' : '受け渡しページを戻しました');
    return;
  }
  if (p === '/guest-export.html' && exportOff) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': `frame-ancestors http://kk.localhost:${PORT}` });
    res.end('<!doctype html><title>stopped</title>');
    return;
  }
  const file = fileOf(p);
  if (!file) { res.writeHead(404, { 'Cache-Control': 'no-store' }); res.end('not found'); return; }
  const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' };
  if (p === '/bridge.html' || p === '/app/guest-bridge.html') {
    // 本番では frame-ancestors https://app.kurofukubo.com を予定
    headers['Content-Security-Policy'] = `frame-ancestors http://app.kk.localhost:${PORT}`;
  } else if (p === '/guest-presence.html' || p === '/guest-export.html') {
    // 本番では frame-ancestors https://kurofukubo.com を予定（app 側の配信）
    headers['Content-Security-Policy'] = `frame-ancestors http://kk.localhost:${PORT}`;
  } else if (p === '/lp-mutate.html') {
    headers['Content-Security-Policy'] = `frame-ancestors http://app.kk.localhost:${PORT}`; // 検証専用。app 役が埋め込む
  } else if (p === '/probe-frame.html') {
    headers['Content-Security-Policy'] = 'frame-ancestors *'; // 検証専用。本番には置かない
  } else {
    headers['X-Frame-Options'] = 'SAMEORIGIN';
    headers['Content-Security-Policy'] = "frame-ancestors 'self'";
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, headers); res.end(body);
  } catch { res.writeHead(404, { 'Cache-Control': 'no-store' }); res.end('not found'); }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`guest-bridge-lab: http://kk.localhost:${PORT}/seed.html から（127.0.0.1 のみ）`);
});
