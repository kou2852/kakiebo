/**
 * 既存利用者の転送（在否ページ）の判定チェック。
 *   node src/utils/guestPresence.check.mjs
 *
 * 在否ページは app 側の localStorage を見て、kurofukubo.com の親へ真偽を1つ返す。要件は次のとおり。
 *   1. 決まった親オリジン以外には何も返さない
 *   2. 返すのは真偽だけ。値・キー名・どれに当たったかは、どんな storage でも返さない
 *   3. ゲスト専用ビルドは、初めて開いたときだけ聞き、一度きり。転送する人には計測を送らない
 */
import {
  PRESENCE_KK, PRESENCE_V, allowedPresenceParentOrigin, hasExistingUse,
  handlePresenceRequest, makePresenceRequest, parsePresenceReply, runGuestEntry,
} from './guestPresence.js';
import { allowedParentOrigin } from './guestBridge.js';

let ng = 0;
const t = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) ng++;
  console.log(`${ok ? '  ok  ' : '  NG  '}${name}  → ${JSON.stringify(got)}（期待 ${JSON.stringify(want)}）`);
};

const loc = (href) => { const u = new URL(href); return { protocol: u.protocol, hostname: u.hostname, port: u.port, origin: u.origin }; };
const rawLoc = (protocol, hostname, port = '') => ({ protocol, hostname, port, origin: `${protocol}//${hostname}${port ? ':' + port : ''}` });
/** localStorage 相当（getItem・length・key） */
const mem = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null };
};

const APP = loc('https://app.kurofukubo.com/guest-presence.html');
const PARENT = 'https://kurofukubo.com';
const parentWin = { name: 'parent' };
const nonce = 'abcdef0123456789abcdef0123456789';
const req = (over = {}) => ({ kk: PRESENCE_KK, v: PRESENCE_V, op: 'ask', nonce, ...over });
const ev = (data, over = {}) => ({ origin: PARENT, source: parentWin, data, ...over });
const call = (event, storage = mem({ kk_guest: '1' }), locationLike = APP) => handlePresenceRequest({ event, storage, locationLike, parentWindow: parentWin });

console.log('■ allowedPresenceParentOrigin — 応答してよい親（ブリッジと逆向き）');
t('本番', allowedPresenceParentOrigin(APP), PARENT);
t('ローカル', allowedPresenceParentOrigin(loc('http://app.kk.localhost:8791/')), 'http://kk.localhost:8791');
t('ブリッジと対になる（本番）', allowedParentOrigin(loc(allowedPresenceParentOrigin(APP))), APP.origin);
t('ブリッジと対になる（ローカル）', allowedParentOrigin(loc(allowedPresenceParentOrigin(loc('http://app.kk.localhost:8791/')))), 'http://app.kk.localhost:8791');
for (const href of [
  'https://kurofukubo.com/', 'http://app.kurofukubo.com/', 'https://app.kurofukubo.com:8443/', 'https://app.kurofukubo.com./',
  'https://app.kurofukubo.com.evil.test/', 'https://evil-app.kurofukubo.com/', 'https://x.app.kurofukubo.com/', 'https://www.kurofukubo.com/',
  'http://app.kk.localhost/', 'https://app.kk.localhost:8791/', 'http://kk.localhost:8791/', 'http://app.other.localhost:8791/',
  'http://app.kk.localhost.evil.test:8791/', 'http://127.0.0.1:8791/',
]) t(`拒否 ${href}`, allowedPresenceParentOrigin(loc(href)), null);
t('拒否 大文字', allowedPresenceParentOrigin(rawLoc('https:', 'APP.KUROFUKUBO.COM')), null);
t('拒否 origin の食い違い', allowedPresenceParentOrigin({ ...APP, origin: 'https://evil.test' }), null);
t('拒否 null', allowedPresenceParentOrigin(null), null);

console.log('■ hasExistingUse — 既存の利用の条件');
t('何も無い', hasExistingUse(mem()), false);
t('関係ないキーだけ', hasExistingUse(mem({ kk_theme: 'dark', kk4: '{}', kk_ev_app_first: '1' })), false);
t('ゲストの印', hasExistingUse(mem({ kk_guest: '1' })), true);
t('ゲスト帳簿', hasExistingUse(mem({ kk4_guest: '{}' })), true);
t('暗号化ゲスト', hasExistingUse(mem({ kk4_guest__enc: 'x' })), true);
t('Google ログインの形跡', hasExistingUse(mem({ kk_oauth: '{}' })), true);
t('メールログインの形跡（Cognito）', hasExistingUse(mem({ 'CognitoIdentityServiceProvider.abc.LastAuthUser': 'u' })), true);
t('Cognito に似た別キー', hasExistingUse(mem({ 'xCognitoIdentityServiceProvider.abc': 'u' })), false);
t('storage が例外', hasExistingUse({ getItem: () => { throw new Error('denied'); } }), false);

console.log('■ handlePresenceRequest — 不正な問い合わせには応答しない');
t('正しい問い合わせは応答する（前提）', call(ev(req())) !== null, true);
t('origin 違い', call(ev(req(), { origin: 'https://evil.test' })), null);
t('origin が app 自身', call(ev(req(), { origin: 'https://app.kurofukubo.com' })), null);
t('origin 末尾スラッシュ', call(ev(req(), { origin: PARENT + '/' })), null);
t('source 違い', call(ev(req(), { source: { name: 'x' } })), null);
t('親がいない', handlePresenceRequest({ event: ev(req(), { source: null }), storage: mem(), locationLike: APP, parentWindow: null }), null);
t('ページが想定外のホスト', call(ev(req()), mem(), loc('https://evil.test/')), null);
t('kk 違い（ブリッジの識別子）', call(ev(req({ kk: 'guest-bridge' }))), null);
t('v 違い', call(ev(req({ v: 2 }))), null);
t('v 文字列', call(ev(req({ v: '1' }))), null);
t('op 違い', call(ev(req({ op: 'read' }))), null);
t('nonce 欠落', call(ev(req({ nonce: undefined }))), null);
t('nonce 短い', call(ev(req({ nonce: 'abc' }))), null);
t('nonce 記号', call(ev(req({ nonce: 'abcdef0123456789<x>' }))), null);
t('data が文字列', call(ev(JSON.stringify(req()))), null);
t('data が null', call(ev(null)), null);

console.log('■ handlePresenceRequest — 返すのは真偽だけ');
{
  const r = call(ev(req()), mem({ kk_oauth: 'SECRET-TOKEN', kk4_guest: 'SECRET-BOOK' }));
  t('宛先は検証済みオリジン', r.targetOrigin, PARENT);
  t('返信の形（キーの並び）', Object.keys(r.message), ['kk', 'v', 'op', 'nonce', 'existing']);
  t('あり → true', r.message.existing, true);
  t('値もキー名も含まない', /SECRET|kk_oauth|kk4_guest/.test(JSON.stringify(r)), false);
  t('無し → false', call(ev(req()), mem({ kk_theme: 'x' })).message.existing, false);
}

console.log('■ makePresenceRequest / parsePresenceReply — ゲスト専用ビルド側');
{
  const q = makePresenceRequest((n) => new Uint8Array(n).fill(1));
  t('問い合わせの形', q, { kk: PRESENCE_KK, v: PRESENCE_V, op: 'ask', nonce: '01'.repeat(16) });
  t('作った問い合わせは在否ページの検証を通る', call(ev(makePresenceRequest())) !== null, true);
  const frame = { name: 'frame' };
  const ok = { kk: PRESENCE_KK, v: PRESENCE_V, op: 'answer', nonce, existing: true };
  const pe = (data, over = {}) => ({ origin: APP.origin, source: frame, data, ...over });
  const p = (event, n = nonce) => parsePresenceReply({ event, expectedOrigin: APP.origin, expectedSource: frame, nonce: n });
  t('正しい返信', p(pe(ok)), { existing: true });
  t('origin 違い', p(pe(ok, { origin: 'https://evil.test' })), null);
  t('source 違い', p(pe(ok, { source: {} })), null);
  t('nonce 違い', p(pe({ ...ok, nonce: 'z'.repeat(32) })), null);
  t('op 違い', p(pe({ ...ok, op: 'ask' })), null);
  t('existing が文字列', p(pe({ ...ok, existing: 'true' })), null);
  t('existing が無い', p(pe({ ...ok, existing: undefined })), null);
}

console.log('■ runGuestEntry — 起動時の分岐と計測の順序');
const entry = async ({ hasLocalGuest = false, checked = false, reply }) => {
  const log = [];
  const outcome = await runGuestEntry({
    hasLocalGuest, checked,
    ask: async () => { log.push('ask'); return reply; },
    markChecked: () => log.push('markChecked'),
    redirect: () => log.push('redirect'),
    start: () => log.push('start(計測)'),
  });
  return [outcome, log];
};
t('帳簿あり → 聞かずに始める', await entry({ hasLocalGuest: true, reply: { existing: true } }), ['started', ['start(計測)']]);
t('確認済み → 聞かずに始める', await entry({ checked: true, reply: { existing: true } }), ['started', ['start(計測)']]);
t('既存の利用あり → 転送（計測しない）', await entry({ reply: { existing: true } }), ['redirected', ['ask', 'markChecked', 'redirect']]);
t('既存の利用なし → 始める', await entry({ reply: { existing: false } }), ['started', ['ask', 'markChecked', 'start(計測)']]);
t('応答なし → 始める', await entry({ reply: null }), ['started', ['ask', 'markChecked', 'start(計測)']]);

console.log('■ 無作為入力 — 返信に真偽以外が載らない・検証済みオリジン以外へ返さない');
{
  let seed = 20261116;
  // Math.imul で32ビットのまま掛ける（普通の掛け算だと 2^53 を超えて下位ビットが崩れ、偏る）
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const keys = ['kk_guest', 'kk4_guest', 'kk4_guest__enc', 'kk_oauth', 'kk4', 'kk_theme', 'CognitoIdentityServiceProvider.p.u.idToken', 'other', '__proto__'];
  const origins = [PARENT, 'http://kk.localhost:8791', 'https://evil.test', 'https://app.kurofukubo.com', 'http://kurofukubo.com', 'null', '', undefined];
  const locs = [APP, loc('http://app.kk.localhost:8791/'), loc('https://kurofukubo.com/'), null];
  const vals = [PRESENCE_KK, PRESENCE_V, 'ask', nonce, 'x', 1, '1', null, undefined, {}, []];
  let responded = 0, leaked = 0, badTarget = 0, wrongShape = 0;
  for (let i = 0; i < 5000; i++) {
    const init = {};
    for (const k of keys) if (rnd() < 0.3) init[k] = `VAL-${i}-${Math.floor(rnd() * 1e6)}`;
    const data = rnd() < 0.1 ? pick(vals) : {};
    if (data && typeof data === 'object') for (const k of ['kk', 'v', 'op', 'nonce']) if (rnd() < 0.95) data[k] = rnd() < 0.85 ? req()[k] : pick(vals);
    const l = pick(locs);
    const r = handlePresenceRequest({ event: { origin: pick(origins), source: rnd() < 0.8 ? parentWin : {}, data }, storage: mem(init), locationLike: l, parentWindow: parentWin });
    if (!r) continue;
    responded++;
    if (r.targetOrigin !== allowedPresenceParentOrigin(l)) badTarget++;
    const s = JSON.stringify(r);
    if (/VAL-/.test(s) || keys.some((k) => s.includes(k))) leaked++;
    if (typeof r.message.existing !== 'boolean' || Object.keys(r.message).join() !== 'kk,v,op,nonce,existing') wrongShape++;
    if (r.message.existing !== hasExistingUse(mem(init))) wrongShape++;
  }
  t('応答した件数が 0 ではない', responded > 0, true);
  console.log(`  （5000件中 ${responded} 件に応答）`);
  t('検証済みオリジン以外へ返した件数', badTarget, 0);
  t('値・キー名を返した件数', leaked, 0);
  t('真偽以外・判定違いを返した件数', wrongShape, 0);
}

console.log(ng === 0 ? '\n全て期待どおり' : `\n${ng}件が期待と異なる`);
process.exit(ng ? 1 : 0);
