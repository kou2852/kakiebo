import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { MOBILE_UPDATES } from './src/config/updates.js';
import { APP_LATEST } from './src/config/release.js';

// モバイルアプリの更新情報（ホーム右上のベル）が取りに来る JSON を書き出す。
// アプリ側は mobile/src/updates.js。家計データは含まない、全員に同じ静的ファイル。
const mobileUpdates = () => ({
  name: 'mobile-updates-json',
  generateBundle() {
    // link.ios / link.android は OS ごとの行き先（アプリが自分の OS のほうを選ぶ）。platforms は出し先の OS。
    const items = MOBILE_UPDATES.slice(0, 10).map(({ id, date, title, items, link, minApp, platforms }) => (
      {
        id, date, title, items,
        ...(link ? { link: { href: link.href, ios: link.ios, android: link.android, label: link.label } } : {}),
        ...(minApp ? { minApp } : {}),
        ...(platforms ? { platforms } : {}),
      }
    ));
    this.emitFile({ type: 'asset', fileName: 'updates.json', source: JSON.stringify({ v: 1, items, latest: APP_LATEST }) });
  },
});

// kurofukubo.com/app/ が見えない iframe で開くページを、通常ビルドにだけ出す。
//   /guest-presence.html … 在否ページ（既存の利用の有無だけを答える）
//   /guest-export.html   … 受け渡しページ（ゲストが「引っ越す」を押したときだけ帳簿を渡す）
// メインのバンドルの形（index.html・チャンク）を変えないよう Vite の入口にはせず、書いたままのファイルを写す
// （guestPresence.js・guestBridge.js は依存の無い ES モジュール）。
const guestPresencePage = () => ({
  name: 'guest-presence-page',
  generateBundle() {
    const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
    this.emitFile({ type: 'asset', fileName: 'guest-presence.html', source: src('./guest-presence.html') });
    this.emitFile({ type: 'asset', fileName: 'guest-presence/page.js', source: src('./src/guestPresencePage.js') });
    this.emitFile({ type: 'asset', fileName: 'guest-presence/utils/guestPresence.js', source: src('./src/utils/guestPresence.js') });
    this.emitFile({ type: 'asset', fileName: 'guest-export.html', source: src('./guest-export.html') });
    this.emitFile({ type: 'asset', fileName: 'guest-export/page.js', source: src('./src/guestExportPage.js') });
    this.emitFile({ type: 'asset', fileName: 'guest-export/utils/guestBridge.js', source: src('./src/utils/guestBridge.js') });
  },
});

// ゲスト専用ビルド（npm run build:guest → dist-guest、kurofukubo.com/app/ に置く）。
// .env.local は本番の Cognito・API を指すため、ここで空にしてバンドルに入れない
// （Vite は設定を読んだあとに .env を読み、既にある process.env を優先する）。.env.* は .gitignore 対象なので設定はここに置く。
const guestOnlyEnv = () => {
  for (const k of ['VITE_API_URL', 'VITE_COGNITO_USER_POOL_ID', 'VITE_COGNITO_CLIENT_ID', 'VITE_COGNITO_REGION', 'VITE_COGNITO_DOMAIN']) process.env[k] = '';
  process.env.VITE_GUEST_ONLY = '1';
  // 広告は通常の本番ビルドと同じ値を使う。production 用の env から AdSense の2つだけを取り込む
  const prod = loadEnv('production', process.cwd(), 'VITE_ADSENSE_');
  for (const k of ['VITE_ADSENSE_CLIENT', 'VITE_ADSENSE_SLOT']) process.env[k] = prod[k] || '';
};

// ゲスト専用ビルドの index.html にだけ AdSense の自動広告を入れる（LP の <head> と同じ1行）。
// AdBanner.jsx は pagead2 のスクリプトが既にあれば読み込まないので二重にならない。
const guestAutoAds = () => ({
  name: 'guest-auto-ads',
  transformIndexHtml(html, ctx) {
    const client = process.env.VITE_ADSENSE_CLIENT || '';
    if (!/^ca-pub-\d+$/.test(client) || !ctx.filename.endsWith('index.html')) return html;
    return html.replace('</head>', `  <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${client}" crossorigin="anonymous"></script>\n  </head>`);
  },
});

export default defineConfig(({ mode }) => (mode === 'guest' && guestOnlyEnv(), {
  plugins: [react(), mobileUpdates(), ...(mode === 'guest' ? [guestAutoAds()] : [guestPresencePage()])],
  // ゲスト専用ビルドは kurofukubo.com/app/ に置く（CLI の --base は Git Bash がパスに書き換えるため、ここで指定する）
  ...(mode === 'guest' ? { base: '/app/' } : {}),
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: mode === 'guest' ? 'dist-guest' : 'dist',
    sourcemap: false,
    // 受け渡しページはゲスト専用ビルドにだけ出す（/app/guest-bridge.html）
    ...(mode === 'guest' ? { rollupOptions: { input: { main: 'index.html', 'guest-bridge': 'guest-bridge.html' } } } : {}),
  },
}));
