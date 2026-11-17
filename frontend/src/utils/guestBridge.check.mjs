/**
 * ゲスト帳簿の受け渡し（ブリッジ）の判定チェック。
 *   node src/utils/guestBridge.check.mjs
 *
 * ブリッジは kurofukubo.com 側の localStorage を、別ホストの親へ渡す窓口になる。
 * 取りこぼすと認証トークンや帳簿が第三者へ渡るため、要件は次のとおり。
 *   1. 決まった親オリジン以外には何も返さない（'*' 宛てに返す経路を持たない）
 *   2. 許可キー以外（kk_oauth・kk4・Cognito）は、どんな依頼でも読まない・返さない・消さない
 *   3. 届いた帳簿は信頼せず、形を検証してから planGuestMigration に渡す
 */
import {
  BRIDGE_KK, BRIDGE_V, OP, READ_KEYS, CLEAR_KEYS, MAX_VALUE_LENGTH,
  allowedParentOrigin, handleBridgeRequest, makeBridgeRequest, parseBridgeReply,
  sanitizeGuestPayload, isCarryableEncValue,
} from './guestBridge.js';
import { DEFAULT_ACCOUNTS, DEFAULT_PRESETS, planGuestMigration } from './guestMigration.js';

let ng = 0;
const t = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) ng++;
  console.log(`${ok ? '  ok  ' : '  NG  '}${name}  → ${JSON.stringify(got)}（期待 ${JSON.stringify(want)}）`);
};

/** URL から Location 相当を作る（ブラウザと同じく hostname は小文字化・末尾ドットは残る） */
const loc = (href) => { const u = new URL(href); return { protocol: u.protocol, hostname: u.hostname, port: u.port, origin: u.origin }; };
/** 生の値で作る（URL を通さない＝大文字などを素通しした場合） */
const rawLoc = (protocol, hostname, port = '') => ({ protocol, hostname, port, origin: `${protocol}//${hostname}${port ? ':' + port : ''}` });

/** localStorage 相当。消されたキーを記録する */
const memStorage = (init) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), removeItem: (k) => { m.delete(k); }, keys: () => [...m.keys()].sort(), map: m };
};
const SECRET = 'SECRET-MUST-NOT-LEAK';
const guestBook = { journals: [{ id: 'j1', date: '2026-11-01', desc: '架空の昼食', lines: [{ accountId: 'e01', side: 'dr', amount: 800 }, { accountId: 'a01', side: 'cr', amount: 800 }] }] };
const fullStorage = () => memStorage({
  kk4_guest: JSON.stringify(guestBook), kk4_guest__enc: 'ENC', kk4_guest__encmeta: 'META', kk_guest: '1',
  kk_oauth: SECRET, kk4: SECRET, 'CognitoIdentityServiceProvider.x.y.idToken': SECRET, other: SECRET,
});

const PROD = loc('https://kurofukubo.com/app/bridge.html');
const PARENT = 'https://app.kurofukubo.com';
const parentWin = { name: 'parent' };
const nonce = 'abcdef0123456789abcdef0123456789';
const req = (over = {}) => ({ kk: BRIDGE_KK, v: BRIDGE_V, op: OP.READ, nonce, ...over });
const ev = (data, over = {}) => ({ origin: PARENT, source: parentWin, data, ...over });
const call = (event, storage = fullStorage(), locationLike = PROD) => handleBridgeRequest({ event, storage, locationLike, parentWindow: parentWin });

console.log('■ allowedParentOrigin — 応答してよい親');
t('本番', allowedParentOrigin(PROD), PARENT);
t('本番（/app/ 以外のパスでも同じ）', allowedParentOrigin(loc('https://kurofukubo.com/')), PARENT);
t('ローカル 8791', allowedParentOrigin(loc('http://kk.localhost:8791/bridge.html')), 'http://app.kk.localhost:8791');
t('ローカル 別ポートは同じポート', allowedParentOrigin(loc('http://kk.localhost:9000/')), 'http://app.kk.localhost:9000');
for (const href of [
  'http://kurofukubo.com/', 'https://kurofukubo.com.evil.test/', 'https://evil-kurofukubo.com/',
  'https://kurofukubo.com:8443/', 'https://app.kurofukubo.com/', 'https://www.kurofukubo.com/',
  'https://kurofukubo.com./', 'https://x.kurofukubo.com/', 'https://kurofukubo.co/',
  'https://kk.localhost:8791/', 'http://kk.localhost/', 'http://app.kk.localhost:8791/',
  'http://kk.localhost.evil.test:8791/', 'http://evil-kk.localhost:8791/', 'http://kk.localhost.:8791/',
  'http://127.0.0.1:8791/', 'file:///C:/kurofukubo.com/bridge.html',
]) t(`拒否 ${href}`, allowedParentOrigin(loc(href)), null);
t('拒否 大文字（URL を通さない生値）', allowedParentOrigin(rawLoc('https:', 'KUROFUKUBO.COM')), null);
t('拒否 大文字のスキーム', allowedParentOrigin(rawLoc('HTTPS:', 'kurofukubo.com')), null);
t('拒否 origin と構成要素が食い違う', allowedParentOrigin({ ...PROD, origin: 'https://evil.test' }), null);
t('拒否 null', allowedParentOrigin(null), null);

console.log('■ handleBridgeRequest — 正しくない依頼には何も返さない');
t('正しい依頼は応答する（前提）', call(ev(req())) !== null, true);
t('origin 違い', call(ev(req(), { origin: 'https://evil.test' })), null);
t('origin 末尾スラッシュ', call(ev(req(), { origin: PARENT + '/' })), null);
t('origin http', call(ev(req(), { origin: 'http://app.kurofukubo.com' })), null);
t('origin null 文字列', call(ev(req(), { origin: 'null' })), null);
t('source 違い', call(ev(req(), { source: { name: 'other' } })), null);
t('source なし', call(ev(req(), { source: null })), null);
t('parentWindow なし（トップレベルで開かれた）', handleBridgeRequest({ event: ev(req(), { source: null }), storage: fullStorage(), locationLike: PROD, parentWindow: null }), null);
t('ブリッジが想定外のホスト', call(ev(req()), fullStorage(), loc('https://evil.test/')), null);
t('kk 欠落', call(ev(req({ kk: undefined }))), null);
t('kk 違い', call(ev(req({ kk: 'other' }))), null);
t('v 欠落', call(ev(req({ v: undefined }))), null);
t('v 文字列', call(ev(req({ v: '1' }))), null);
t('v 2', call(ev(req({ v: 2 }))), null);
t('op 欠落', call(ev(req({ op: undefined }))), null);
t('op 不明', call(ev(req({ op: 'write' }))), null);
t('op 配列', call(ev(req({ op: ['read'] }))), null);
t('nonce 欠落', call(ev(req({ nonce: undefined }))), null);
t('nonce 数値', call(ev(req({ nonce: 12345678901234567890 }))), null);
t('nonce 短すぎ', call(ev(req({ nonce: 'abc' }))), null);
t('nonce 長すぎ', call(ev(req({ nonce: 'a'.repeat(129) }))), null);
t('nonce 記号入り', call(ev(req({ nonce: 'abcdef0123456789<script>' }))), null);
t('data が文字列', call(ev(JSON.stringify(req()))), null);
t('data が null', call(ev(null)), null);
t('data が配列', call(ev([req()])), null);
t('event なし', call(null), null);

console.log('■ handleBridgeRequest — read は許可キーだけ返す');
{
  const r = call(ev(req()));
  t('宛先は検証済みオリジン', r.targetOrigin, PARENT);
  t('返すキーは許可リストだけ', Object.keys(r.message.values).sort(), [...READ_KEYS].sort());
  t('帳簿が届く', JSON.parse(r.message.values.kk4_guest), guestBook);
  t('おとりの値が一切含まれない', JSON.stringify(r).includes(SECRET), false);
  t('nonce を返す', r.message.nonce, nonce);
  t('識別子・版・結果', [r.message.kk, r.message.v, r.message.op], [BRIDGE_KK, BRIDGE_V, 'read-result']);
}
{
  const r = call(ev(req()), memStorage({ kk_oauth: SECRET }));
  t('ゲスト帳簿なし → 空の values', r.message.values, {});
}
{
  const r = call(ev(req()), memStorage({ kk4_guest: 'x'.repeat(MAX_VALUE_LENGTH + 1) }));
  t('上限超えの値は返さない', r.message.values, {});
}
{
  const r = call(ev(req({ keys: ['kk_oauth', 'kk4'], key: 'kk4' })));
  t('依頼にキー指定を混ぜても無視', JSON.stringify(r).includes(SECRET), false);
}
{
  const throwing = { getItem: () => { throw new Error('denied'); }, removeItem: () => {} };
  t('storage が例外 → 空で返す', call(ev(req()), throwing).message.values, {});
}

console.log('■ handleBridgeRequest — clear は許可キーだけ消す');
{
  const s = fullStorage();
  const r = call(ev(req({ op: OP.CLEAR })), s);
  t('宛先は検証済みオリジン', r.targetOrigin, PARENT);
  t('結果', r.message.op, 'clear-result');
  t('残るのは許可外キーだけ', s.keys(), ['CognitoIdentityServiceProvider.x.y.idToken', 'kk4', 'kk_oauth', 'other']);
  t('clear の返信に値を含めない', JSON.stringify(r).includes(SECRET) || 'values' in r.message, false);
}
{
  const s = fullStorage();
  call(ev(req({ op: OP.CLEAR }), { origin: 'https://evil.test' }), s);
  t('不正な clear では何も消さない', s.keys().length, 8);
}

console.log('■ makeBridgeRequest / parseBridgeReply — 親側');
{
  const fixed = (n) => new Uint8Array(n).fill(0xab);
  const q = makeBridgeRequest(OP.READ, fixed);
  t('依頼の形', q, { kk: BRIDGE_KK, v: BRIDGE_V, op: 'read', nonce: 'ab'.repeat(16) });
  const a = makeBridgeRequest(OP.READ), b = makeBridgeRequest(OP.READ);
  t('nonce は毎回違う', a.nonce !== b.nonce, true);
  t('作った nonce はブリッジの検証を通る', call(ev(a)) !== null, true);
  let threw = false; try { makeBridgeRequest('write'); } catch { threw = true; }
  t('不明な op は作らない', threw, true);
}
{
  const frame = { name: 'frame' };
  const reply = call(ev(req())).message;
  const pe = (data, over = {}) => ({ origin: PARENT, source: frame, data, ...over });
  const p = (event, over = {}) => parseBridgeReply({ event, expectedOrigin: PARENT, expectedSource: frame, nonce, op: OP.READ, ...over });
  t('正しい返信 → 帳簿を受け取る', Object.keys(p(pe(reply)).values).sort(), [...READ_KEYS].sort());
  t('origin 違い', p(pe(reply, { origin: 'https://evil.test' })), null);
  t('source 違い', p(pe(reply, { source: { name: 'x' } })), null);
  t('nonce 違い', p(pe({ ...reply, nonce: 'z'.repeat(32) })), null);
  t('期待 nonce が空', p(pe({ ...reply, nonce: '' }), { nonce: '' }), null);
  t('操作違い（clear を待っていた）', p(pe(reply), { op: OP.CLEAR }), null);
  t('操作違い（read に clear-result）', p(pe({ ...reply, op: 'clear-result' })), null);
  t('識別子違い', p(pe({ ...reply, kk: 'x' })), null);
  t('版違い', p(pe({ ...reply, v: 2 })), null);
  t('values が無い', p(pe({ ...reply, values: undefined })), null);
  t('values に許可外キー → 落とす', p(pe({ ...reply, values: { kk4_guest: '{}', kk_oauth: SECRET } })).values, { kk4_guest: '{}' });
  t('values の値が文字列でない → 落とす', p(pe({ ...reply, values: { kk4_guest: { a: 1 } } })).values, {});
  t('clear の返信', parseBridgeReply({ event: pe({ kk: BRIDGE_KK, v: BRIDGE_V, op: 'clear-result', nonce }), expectedOrigin: PARENT, expectedSource: frame, nonce, op: OP.CLEAR }), { cleared: true });
}

console.log('■ sanitizeGuestPayload — 届いた帳簿を信頼しない');
t('文字列でない', sanitizeGuestPayload({ journals: [] }), null);
t('null', sanitizeGuestPayload(null), null);
t('大きすぎる', sanitizeGuestPayload(' '.repeat(MAX_VALUE_LENGTH + 1)), null);
t('JSON でない', sanitizeGuestPayload('{journals:'), null);
t('配列', sanitizeGuestPayload('[]'), null);
t('数値', sanitizeGuestPayload('1'), null);
t('null 文字列', sanitizeGuestPayload('null'), null);
t('配列でないコレクションは落とす', sanitizeGuestPayload('{"journals":{"0":1},"tags":"x","accounts":[]}'), { accounts: [] });
t('未知のトップレベルキーは落とす', sanitizeGuestPayload('{"journals":[],"kk_oauth":"x","revs":{}}'), { journals: [] });
{
  const r = sanitizeGuestPayload('{"__proto__":{"polluted":1},"journals":[{"id":"j1","__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}},"lines":[{"prototype":1,"amount":1}]}]}');
  t('__proto__ 汚染が起きない', ({}).polluted, undefined);
  t('入れ子の危険キーも除去', r, { journals: [{ id: 'j1', lines: [{ amount: 1 }] }] });
  t('結果のプロトタイプも汚れない', r.polluted, undefined);
}
{
  const seeded = () => ({
    accounts: DEFAULT_ACCOUNTS.map((a) => ({ ...a })), presets: DEFAULT_PRESETS.map((p) => ({ ...p })),
    journals: [], tags: [], wallets: [], budgets: [], recurring: [], rules: [], allocs: [],
  });
  const book = { ...seeded(), journals: [{ id: 'j1', date: '2026-11-01', lines: [] }], tags: [{ id: 't1', name: '生活費' }] };
  const g = sanitizeGuestPayload(JSON.stringify(book));
  const sorted = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
  t('正常な帳簿は欠けずに通る', sorted(g), sorted(book));
  const stub = (d) => async () => d;
  const fresh = await planGuestMigration({ guest: g, encBundle: null, fetchServer: stub(seeded()) });
  t('新規アカウント → 移行する', fresh.migrate, true);
  t('  仕訳とタグを送る', [fresh.payload.journals.length, fresh.payload.tags.length], [1, 1]);
  const existing = seeded(); existing.journals = [{ id: 'jx' }];
  t('既存アカウント → 移行しない', (await planGuestMigration({ guest: g, encBundle: null, fetchServer: stub(existing) })).migrate, false);
}
t('暗号化の値: 文字列は運ぶ', isCarryableEncValue('abc'), true);
t('暗号化の値: 文字列でない', isCarryableEncValue({}), false);
t('暗号化の値: 大きすぎる', isCarryableEncValue('x'.repeat(MAX_VALUE_LENGTH + 1)), false);

console.log('■ 無作為入力 — 検証済みオリジン以外へ返さない・許可外キーを返さない');
{
  let seed = 20261115;
  // Math.imul で32ビットのまま掛ける（普通の掛け算だと 2^53 を超えて下位ビットが崩れ、偏る）
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const origins = [PARENT, 'https://evil.test', 'http://app.kurofukubo.com', 'https://kurofukubo.com', 'null', '*', '', undefined, PARENT + '/'];
  const sources = [parentWin, { name: 'x' }, null, undefined];
  const locs = [PROD, loc('http://kk.localhost:8791/'), loc('https://evil.test/'), loc('http://kurofukubo.com/'), null];
  const vals = [BRIDGE_KK, BRIDGE_V, 1, '1', 2, OP.READ, OP.CLEAR, 'read-result', nonce, 'abc', null, undefined, {}, [], 'kk_oauth', true, 'x'.repeat(200)];
  let badTarget = 0, leaked = 0, wrongClear = 0, responded = 0;
  for (let i = 0; i < 5000; i++) {
    const data = rnd() < 0.1 ? pick(vals) : {};
    if (data && typeof data === 'object') {
      for (const k of ['kk', 'v', 'op', 'nonce', 'keys', '__proto__']) if (rnd() < 0.95) data[k] = rnd() < 0.85 ? req()[k] ?? pick(vals) : pick(vals);
    }
    // 正しい組み合わせが十分な数できるよう、半分は正しい値に寄せる
    const l = rnd() < 0.5 ? PROD : pick(locs), s = fullStorage();
    const r = handleBridgeRequest({ event: { origin: rnd() < 0.5 ? PARENT : pick(origins), source: rnd() < 0.5 ? parentWin : pick(sources), data }, storage: s, locationLike: l, parentWindow: parentWin });
    const expected = allowedParentOrigin(l);
    if (r) {
      responded++;
      if (!expected || r.targetOrigin !== expected) badTarget++;
      if (JSON.stringify(r).includes(SECRET)) leaked++;
      if (r.message.values && Object.keys(r.message.values).some((k) => !READ_KEYS.includes(k))) leaked++;
    }
    if (['kk_oauth', 'kk4', 'CognitoIdentityServiceProvider.x.y.idToken', 'other'].some((k) => !s.map.has(k))) wrongClear++;
    if (!r && s.keys().length !== 8) wrongClear++;
  }
  t('応答した件数が 0 ではない（検査が空振りしていない）', responded > 0, true);
  console.log(`  （5000件中 ${responded} 件に応答）`);
  t('検証済みオリジン以外へ返した件数', badTarget, 0);
  t('許可外キーの値を返した件数', leaked, 0);
  t('許可外キーを消した／不正な依頼で消した件数', wrongClear, 0);
  t('消してよいキーの一覧', CLEAR_KEYS, ['kk4_guest', 'kk4_guest__enc', 'kk4_guest__encmeta', 'kk_guest']);
}

console.log('■ LP 側のブリッジの read は許可リストの設定も返す（ログイン情報は返さない）');
{
  const { handleLpBridgeRequest, MAX_SETTING_LENGTH } = await import('./guestBridge.js');
  const listable = (init) => { const s = memStorage(init); const ks = () => [...s.map.keys()]; return { ...s, get length() { return ks().length; }, key: (i) => ks()[i] ?? null }; };
  const init = {
    kk4_guest: JSON.stringify(guestBook), kk_guest: '1', kk_onboarded: '1', kk_theme: 'dark', kk_ev_guest_first: '1', kk_setup_dismissed: '1',
    kk_oauth: SECRET, kk_oauth_state: SECRET, kk4: SECRET, 'CognitoIdentityServiceProvider.x.y.idToken': SECRET, other: SECRET,
    kk_feedback_month: 'x'.repeat(MAX_SETTING_LENGTH + 1),
  };
  const s = listable(init);
  const lpCall = (data) => handleLpBridgeRequest({ event: ev(data), storage: s, locationLike: PROD, parentWindow: parentWin });
  const r = await lpCall(req());
  t('read の settings は許可リストの設定だけ（上限超えも落とす）', Object.keys(r.message.settings).sort(), ['kk_ev_guest_first', 'kk_onboarded', 'kk_setup_dismissed', 'kk_theme']);
  t('ログイン情報・その他のキーはどこにも出ない', JSON.stringify(r.message).includes(SECRET), false);
  t('version・values は従来どおり', [r.message.v, Object.keys(r.message.values)], [BRIDGE_V, ['kk4_guest']]);
  const parsed = parseBridgeReply({ event: { origin: 'https://kurofukubo.com', source: parentWin, data: r.message }, expectedOrigin: 'https://kurofukubo.com', expectedSource: parentWin, nonce, op: OP.READ });
  t('親側の検証を通っても設定は許可リストのまま', Object.keys(parsed.settings).sort(), ['kk_ev_guest_first', 'kk_onboarded', 'kk_setup_dismissed', 'kk_theme']);
  t('検証に通らない依頼には設定も返さない（version 違い）', await lpCall(req({ v: 2 })), null);
  const fp = await (await import('./guestBridge.js')).fingerprintValues({ kk4_guest: init.kk4_guest });
  const c = await lpCall(req({ op: OP.CLEAR, fp }));
  t('clear は帳簿だけ消し、設定キーは残す', [c.message.cleared, s.getItem('kk4_guest'), s.getItem('kk_onboarded'), s.getItem('kk_theme')], [true, null, '1', 'dark']);
  const fallback = await handleLpBridgeRequest({ event: ev(req()), storage: fullStorage(), locationLike: PROD, parentWindow: parentWin });
  t('キーを列挙できない storage でもログイン情報は返さない', [Object.keys(fallback.message.settings), JSON.stringify(fallback.message).includes(SECRET)], [[], false]);
}

console.log(ng === 0 ? '\n全て期待どおり' : `\n${ng}件が期待と異なる`);
process.exit(ng ? 1 : 0);
