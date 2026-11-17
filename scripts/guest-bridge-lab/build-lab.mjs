// lab 用のビルドを2つ作る（本番の Cognito・API の値は入れない。既存の dist・dist-guest は上書きしない）。
//   node scripts/guest-bridge-lab/build-lab.mjs   （ポートは server.mjs と同じ GUEST_BRIDGE_LAB_PORT、既定 8791）
//   frontend/dist-lab       … 通常ビルド（app 役。ゲストとして使える。在否ページ・受け渡しページも配る）
//   frontend/dist-guest-lab … ゲスト専用ビルド。登録先・在否ページを app 役のホスト http://app.kk.localhost:<port>/ に向ける
//                            （本番の dist-guest は app.kurofukubo.com に問い合わせるので、lab では使わない）
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PORT = Number(process.env.GUEST_BRIDGE_LAB_PORT || 8791);
const FRONTEND = fileURLToPath(new URL('../../frontend/', import.meta.url));
const { build } = await import(pathToFileURL(join(FRONTEND, 'node_modules/vite/dist/node/index.js')).href);

// vite.config.js が process.cwd() の .env を読むため
process.chdir(FRONTEND);
// 既にある process.env は .env ファイルより優先される。本番の接続先を空で上書きする
const PROD_KEYS = ['VITE_API_URL', 'VITE_COGNITO_USER_POOL_ID', 'VITE_COGNITO_CLIENT_ID', 'VITE_COGNITO_REGION', 'VITE_COGNITO_DOMAIN'];
for (const k of PROD_KEYS) process.env[k] = '';

// 1) 通常ビルド（app 役）。ゲスト専用の分岐が混ざらないよう先に作る。
//    Cognito が空だと開発モード（認証なしで kk4 を使う）になりゲストを試せないので、どこにも存在しない架空の値を入れる
//    （リージョンも架空なので、ログインフォームを使っても AWS には届かない）。
//    ゲストの居場所は lab の kk.localhost/app/（引っ越しの案内と、新しいゲストの送り先が有効になる）
process.env.VITE_GUEST_ONLY = '';
process.env.VITE_COGNITO_USER_POOL_ID = 'xx-lab-1_LabOnly00';
process.env.VITE_COGNITO_CLIENT_ID = 'laboonlyclientid000000000';
process.env.VITE_GUEST_HOME_URL = `http://kk.localhost:${PORT}/app/`;
await build({ root: FRONTEND, configFile: join(FRONTEND, 'vite.config.js'), mode: 'production', logLevel: 'warn', build: { outDir: 'dist-lab', emptyOutDir: true } });

// 2) ゲスト専用ビルド（lab の app 役へ向ける）
process.env.VITE_COGNITO_USER_POOL_ID = '';
process.env.VITE_COGNITO_CLIENT_ID = '';
process.env.VITE_GUEST_HOME_URL = '';
process.env.VITE_SIGNUP_URL = `http://app.kk.localhost:${PORT}/`;
await build({ root: FRONTEND, configFile: join(FRONTEND, 'vite.config.js'), mode: 'guest', logLevel: 'warn', build: { outDir: 'dist-guest-lab', emptyOutDir: true } });

// 本番の接続情報が入っていないこと（値そのものとドメイン。値は表示しない）
const files = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));
const secrets = [];
for (const envf of ['.env.local', '.env.production']) {
  if (!existsSync(envf)) continue;
  for (const line of readFileSync(envf, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^(VITE_API_URL|VITE_COGNITO_[A-Z_]+)=(.*)$/);
    const v = m && m[2].replace(/"/g, '').trim();
    if (v) secrets.push([`${envf} の ${m[1]}`, v]);
  }
}
secrets.push(['amazoncognito.com', 'amazoncognito.com'], ['execute-api', 'execute-api']);
let bad = 0;
for (const dir of ['dist-lab', 'dist-guest-lab']) {
  for (const f of files(dir)) {
    const text = readFileSync(f, 'utf8');
    for (const [name, v] of secrets) if (text.includes(v)) { bad++; console.error(`  !! ${f} に ${name} が入っています`); }
  }
}
if (bad) process.exit(1);
console.log(`ok: frontend/dist-lab と frontend/dist-guest-lab（登録先 http://app.kk.localhost:${PORT}/）。本番の接続情報は0件`);
