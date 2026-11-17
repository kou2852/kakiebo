/**
 * 既存ゲストの引っ越し（app.kurofukubo.com → kurofukubo.com/app/）と、新しいゲストの送り先のチェック。
 *   node src/utils/guestMove.check.mjs
 *
 * app 側には kk_oauth・Cognito のトークン・ログインユーザーの kk4 がありうる。要件は次のとおり。
 *   1. app 側の受け渡しページは、利用者が「引っ越す」を押してから10分の間だけ応答する
 *   2. 印があっても、許可キー以外は返さない・消さない
 *   3. 受け取り側は「書く → 読み直して一致 → clear」の順を崩さない。崩れたら何も消さない
 *   4. 既に中身がある側には上書きしない
 */
import {
  BRIDGE_KK, BRIDGE_V, OP, READ_KEYS, MOVE_ALLOWED_KEY, MOVE_ALLOWED_MS,
  isMoveAllowed, allowedExportParentOrigin, allowedParentOrigin, handleExportRequest, handleBridgeRequest,
  fingerprintValues, makeBridgeRequest, parseBridgeReply, BACKUP_KEYS, BACKUP_META_KEY, BACKUP_KEEP_MS,
  readBackupMeta, isBackupExpired, expireBackup, isCarriedSettingKey, MAX_SETTING_LENGTH,
} from './guestBridge.js';
import { createHash } from 'node:crypto';
import { allowedPresenceParentOrigin, hasExistingUse } from './guestPresence.js';
import { readFileSync } from 'node:fs';
import { DEFAULT_ACCOUNTS, DEFAULT_PRESETS } from './guestMigration.js';
import {
  hasLocalGuestContent, runGuestMoveIn, guestHomeRedirect, MOVE_RECEIVED_KEY, readReceived,
  runBackupPurge, hasRestorableBackup, restoreFromBackup, isLocalGuestHealthy,
  bookSummary, localGuestValues, runGuestMoveReplace, runGuestMoveKeepLocal, swapWithBackup, moveResultPhase, mergeCarriedSettings, plainSizeText,
} from './guestMove.js';

let ng = 0;
const t = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) ng++;
  console.log(`${ok ? '  ok  ' : '  NG  '}${name}  → ${JSON.stringify(got)}（期待 ${JSON.stringify(want)}）`);
};

const loc = (href) => { const u = new URL(href); return { protocol: u.protocol, hostname: u.hostname, port: u.port, origin: u.origin }; };
const mem = (init = {}) => {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); },
    keys: () => [...m.keys()].sort(), map: m,
  };
};
const NOW = 1_800_000_000_000;
const SECRET = 'SECRET-MUST-NOT-LEAK';
const book = { journals: [{ id: 'j1', date: '2026-11-01', desc: '架空の昼食', lines: [] }] };
const appStorage = (mark = String(NOW - 60_000)) => mem({
  kk4_guest: JSON.stringify(book), kk_guest: '1', ...(mark === null ? {} : { [MOVE_ALLOWED_KEY]: mark }),
  kk_oauth: SECRET, kk4: SECRET, 'CognitoIdentityServiceProvider.p.u.idToken': SECRET,
});

console.log('■ isMoveAllowed — 引っ越しを許可した印');
t('無い', isMoveAllowed(null, NOW), false);
t('押した直後', isMoveAllowed(String(NOW), NOW), true);
t('9分59秒前', isMoveAllowed(String(NOW - MOVE_ALLOWED_MS + 1000), NOW), true);
t('ちょうど10分', isMoveAllowed(String(NOW - MOVE_ALLOWED_MS), NOW), true);
t('10分1秒前（期限切れ）', isMoveAllowed(String(NOW - MOVE_ALLOWED_MS - 1000), NOW), false);
t('未来の時刻', isMoveAllowed(String(NOW + 1000), NOW), false);
for (const bad of ['', 'abc', '1e12', '-1', '0', ' 1800000000000', '1800000000000.5', '01800000000000']) t(`不正な値 ${JSON.stringify(bad)}`, isMoveAllowed(bad, NOW), false);
t('数値型（文字列でない）', isMoveAllowed(NOW, NOW), false);
t('now が NaN', isMoveAllowed(String(NOW), NaN), false);

console.log('■ allowedExportParentOrigin — app 側の受け渡しページの親（逆向き）');
const APP = loc('https://app.kurofukubo.com/guest-export.html');
t('本番', allowedExportParentOrigin(APP), 'https://kurofukubo.com');
t('ローカル', allowedExportParentOrigin(loc('http://app.kk.localhost:8791/')), 'http://kk.localhost:8791');
t('在否ページと同じ答え', allowedExportParentOrigin(APP), allowedPresenceParentOrigin(APP));
t('既存の向きは変わらない（LP 側のブリッジ → 親は app）', allowedParentOrigin(loc('https://kurofukubo.com/app/guest-bridge.html')), 'https://app.kurofukubo.com');
t('既存の向きは app 側では応答しない', allowedParentOrigin(APP), null);
for (const href of ['https://kurofukubo.com/', 'http://app.kurofukubo.com/', 'https://app.kurofukubo.com.evil.test/', 'https://evil-app.kurofukubo.com/', 'https://app.kurofukubo.com:444/', 'http://kk.localhost:8791/']) {
  t(`拒否 ${href}`, allowedExportParentOrigin(loc(href)), null);
}

console.log('■ fingerprintValues — 帳簿の指紋');
{
  const a = await fingerprintValues({ kk4_guest: '{"journals":[]}' });
  t('SHA-256 の hex', /^[0-9a-f]{64}$/.test(a), true);
  t('同じ値なら同じ', await fingerprintValues({ kk4_guest: '{"journals":[]}' }), a);
  t('1文字違えば違う', (await fingerprintValues({ kk4_guest: '{"journals":[ ]}' })) === a, false);
  t('許可キー以外は入らない', await fingerprintValues({ kk4_guest: '{"journals":[]}', kk_oauth: 'x' }), a);
  t('平文と暗号文の置き場所を取り違えない', (await fingerprintValues({ kk4_guest__enc: '{"journals":[]}' })) === a, false);
  t('Node の crypto と同じ値（Web Crypto と Node の両方で同じ指紋）', a, createHash('sha256').update(JSON.stringify(['{"journals":[]}', null, null])).digest('hex'));
}

console.log('■ handleExportRequest — 印があるときだけ・許可キーだけ・指紋が合うときだけ消す');
const PARENT = 'https://kurofukubo.com';
const parentWin = { name: 'parent' };
const nonce = 'abcdef0123456789abcdef0123456789';
const req = (op = OP.READ, fp) => ({ kk: BRIDGE_KK, v: BRIDGE_V, op, nonce, ...(fp === undefined ? {} : { fp }) });
const ev = (data, over = {}) => ({ origin: PARENT, source: parentWin, data, ...over });
const ex = (event, storage, now = NOW, locationLike = APP) => handleExportRequest({ event, storage, locationLike, parentWindow: parentWin, now });
const fpBook = await fingerprintValues({ kk4_guest: JSON.stringify(book) });
{
  const r = await ex(ev(req()), appStorage());
  t('印が有効 → read に応答', r && r.targetOrigin, PARENT);
  t('返すのは許可キーだけ', Object.keys(r.message.values), ['kk4_guest']);
  t('トークン・kk4 を含まない', JSON.stringify(r).includes(SECRET), false);
}
t('印が無い → read に応答しない', await ex(ev(req()), appStorage(null)), null);
t('期限切れ → read に応答しない', await ex(ev(req()), appStorage(String(NOW - MOVE_ALLOWED_MS - 1))), null);
t('未来の印 → 応答しない', await ex(ev(req()), appStorage(String(NOW + 5000))), null);
{
  const s = appStorage(null);
  t('印が無い → clear にも応答しない', await ex(ev(req(OP.CLEAR, fpBook)), s), null);
  t('  何も消えない', s.keys().length, 5);
}
{
  const s = appStorage();
  t('clear に指紋が無い → 応答しない', await ex(ev(req(OP.CLEAR)), s), null);
  t('clear の指紋の形が違う → 応答しない', await ex(ev(req(OP.CLEAR, 'abc')), s), null);
  const r = await ex(ev(req(OP.CLEAR, 'f'.repeat(64))), s);
  t('指紋が違う → 消さずに cleared: false', [r && r.message.cleared, s.keys().length], [false, 6]);
}
{
  const s = appStorage();
  const r = await ex(ev(req(OP.CLEAR, fpBook)), s);
  t('指紋が一致 → 消して cleared: true', r && r.message.cleared, true);
  t('  元のキー（帳簿・ゲストの印・許可の印）は無くなり、控えへ移った', s.keys(), ['CognitoIdentityServiceProvider.p.u.idToken', 'kk4', 'kk4_guest_backup', 'kk_guest_backup_meta', 'kk_oauth']);
  t('  控えは元の帳簿そのもの・記録は時刻と指紋', [s.getItem('kk4_guest_backup'), JSON.parse(s.getItem('kk_guest_backup_meta'))], [JSON.stringify(book), { at: NOW, fp: fpBook }]);
  t('  clear のあとは read にも応答しない（印が消えた）', await ex(ev(req()), s), null);
}
t('origin 違い', await ex(ev(req(), { origin: 'https://evil.test' }), appStorage()), null);
t('origin が app 自身', await ex(ev(req(), { origin: 'https://app.kurofukubo.com' }), appStorage()), null);
t('source 違い', await ex(ev(req(), { source: {} }), appStorage()), null);
t('LP 側で動いている（向き違い）', await ex(ev(req()), appStorage(), NOW, loc('https://kurofukubo.com/app/')), null);
t('storage が例外', await ex(ev(req()), { getItem: () => { throw new Error('x'); } }), null);

console.log('■ 無作為入力 — 印があっても許可キー以外を返さない・消さない');
{
  let seed = 20261117;
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const marks = [String(NOW - 1000), String(NOW - MOVE_ALLOWED_MS - 1), String(NOW + 1), null, 'x'];
  const origins = [PARENT, 'http://kk.localhost:8791', 'https://evil.test', 'https://app.kurofukubo.com', undefined];
  const locs = [APP, loc('http://app.kk.localhost:8791/'), loc('https://kurofukubo.com/app/')];
  let responded = 0, leaked = 0, badTarget = 0, wrongDelete = 0, noMarkResponse = 0;
  for (let i = 0; i < 3000; i++) {
    const mark = rnd() < 0.6 ? marks[0] : pick(marks);
    const s = appStorage(mark);
    const l = rnd() < 0.5 ? APP : pick(locs);
    const fp = pick([fpBook, fpBook, 'f'.repeat(64), undefined, 1]);
    const data = { kk: rnd() < 0.9 ? BRIDGE_KK : 'x', v: rnd() < 0.9 ? BRIDGE_V : 2, op: pick([OP.READ, OP.CLEAR, 'write', undefined]), nonce: rnd() < 0.9 ? nonce : 'bad', fp, keys: ['kk_oauth', 'kk4'] };
    const r = await ex({ origin: rnd() < 0.5 ? PARENT : pick(origins), source: rnd() < 0.85 ? parentWin : {}, data }, s, NOW, l);
    if (['kk_oauth', 'kk4', 'CognitoIdentityServiceProvider.p.u.idToken'].some((k) => !s.map.has(k))) wrongDelete++;
    const full = mark === null ? 5 : 6;
    if (!r || r.message.cleared !== true) { if (s.keys().length !== full) wrongDelete++; }
    if (!r) continue;
    responded++;
    if (!isMoveAllowed(mark, NOW)) noMarkResponse++;
    if (r.targetOrigin !== allowedExportParentOrigin(l)) badTarget++;
    if (JSON.stringify(r).includes(SECRET)) leaked++;
    if (r.message.values && Object.keys(r.message.values).some((k) => !READ_KEYS.includes(k))) leaked++;
    if (r.message.cleared === true && fp !== fpBook) wrongDelete++;
  }
  console.log(`  （3000件中 ${responded} 件に応答）`);
  t('応答した件数が 0 ではない', responded > 0, true);
  t('印が無効なのに応答した件数', noMarkResponse, 0);
  t('検証済みオリジン以外へ返した件数', badTarget, 0);
  t('許可外キーの値を返した件数', leaked, 0);
  t('許可外キーを消した／指紋違いで消した／応答なしで消した件数', wrongDelete, 0);
}

console.log('■ hasLocalGuestContent — 受け取り側に中身があるか');
const seeded = () => ({ accounts: DEFAULT_ACCOUNTS.map((a) => ({ ...a })), presets: DEFAULT_PRESETS.map((p) => ({ ...p })), journals: [], tags: [] });
t('何も無い', hasLocalGuestContent(mem()), false);
t('既定の科目・プリセットだけ', hasLocalGuestContent(mem({ kk4_guest: JSON.stringify(seeded()) })), false);
t('仕訳あり', hasLocalGuestContent(mem({ kk4_guest: JSON.stringify({ ...seeded(), journals: [{ id: 'j' }] }) })), true);
t('暗号化済み', hasLocalGuestContent(mem({ kk4_guest__encmeta: '{}' })), true);
t('暗号文だけ', hasLocalGuestContent(mem({ kk4_guest__enc: 'x' })), true);
t('読めない帳簿（上書きしない側）', hasLocalGuestContent(mem({ kk4_guest: '{x' })), true);

// ── ここから先は、app 側を実物の handleExportRequest で動かし、ゲスト専用ビルド側を runGuestMoveIn で動かす ──
const FRAME = { name: 'app-frame' };
/**
 * 1回の引っ越しを動かす。faults で途中の各段階を壊す。
 *   readLost: read の応答が届かない / setThrow: そのキーの setItem が例外 / corrupt: 読み直しが1文字違う
 *   shrink: 読み直しが仕訳1件少ない（JSON としては正しい） / recordThrow: 受け取り済みの記録が書けない
 *   appChanges: read と clear の間に app 側の帳簿が変わる / clearLost: clear の依頼が届かない
 *   replyLost: clear は処理されたが返信が届かない
 */
/** fn(storage, ask) で任意の手順を動かす（既定は runGuestMoveIn）。結果をそのまま返す */
async function runWith(world, faults = {}, fn = (storage, ask) => runGuestMoveIn({ storage, ask, now: world.now })) {
  const { app, guest } = world;
  const ask = async (op, fp) => {
    if (op === OP.READ && faults.readLost) return null;
    if (op === OP.CLEAR) {
      if (faults.appChanges) app.setItem('kk4_guest', JSON.stringify({ journals: [...book.journals, { id: 'new-on-app' }] }));
      if (faults.clearLost) return null;
    }
    const appStorage = {
      getItem: (k) => { const v = app.getItem(k); return faults.appBackupCorrupt && k.startsWith('kk4_guest_backup') && v !== null ? v + ' ' : v; },
      setItem: (k, v) => { if (faults.appBackupThrow && k.startsWith('kk4_guest_backup')) throw new Error('QuotaExceededError'); app.setItem(k, v); },
      removeItem: (k) => app.removeItem(k),
    };
    const r = await handleExportRequest({ event: { origin: PARENT, source: parentWin, data: makeBridgeRequest(op, undefined, fp) }, storage: appStorage, locationLike: APP, parentWindow: parentWin, now: world.now });
    if (!r) return null;
    if (op === OP.CLEAR && faults.replyLost) return null;
    return parseBridgeReply({ event: { origin: APP.origin, source: FRAME, data: r.message }, expectedOrigin: APP.origin, expectedSource: FRAME, nonce: r.message.nonce, op });
  };
  const written = new Set();
  const storage = {
    getItem: (k) => {
      const v = guest.getItem(k);
      if (v === null || k !== world.dataKey) return v;
      // 読み直しの不一致は、この回に書いたキーだけに起きる（書く前の写しは正しく読める）
      if (faults.corrupt && written.has(k)) return v + ' ';
      if (faults.shrink && k === 'kk4_guest') { const g = JSON.parse(v); g.journals = g.journals.slice(1); return JSON.stringify(g); }
      return v;
    },
    setItem: (k, v) => {
      if (faults.setThrow === k) throw new Error('QuotaExceededError');
      if (faults.recordThrow && k === MOVE_RECEIVED_KEY) throw new Error('QuotaExceededError');
      written.add(k);
      guest.setItem(k, v);
    },
    removeItem: (k) => guest.removeItem(k),
  };
  return fn(storage, ask);
}
const runMove = async (world, faults = {}) => (await runWith(world, faults)).outcome;
/** app 側にゲスト帳簿（平文 or 暗号化）と許可の印、ゲスト専用ビルド側は空 or 既定だけ */
const newWorld = (kind, guestInit = {}) => {
  const data = kind === 'plain'
    ? { kk4_guest: JSON.stringify({ ...seeded(), journals: [{ id: 'j1' }, { id: 'j2' }] }) }
    : { kk4_guest__enc: 'CIPHER-TEXT', kk4_guest__encmeta: '{"kdf":"x","salt":"y"}' };
  return {
    now: NOW, kind, data, dataKey: kind === 'plain' ? 'kk4_guest' : 'kk4_guest__encmeta',
    app: mem({ ...data, kk_guest: '1', [MOVE_ALLOWED_KEY]: String(NOW - 1000), kk_oauth: SECRET, kk4: SECRET }),
    guest: mem(guestInit),
  };
};
const appHasLive = (w) => Object.keys(w.data).every((k) => w.app.getItem(k) !== null);
const appHasBackup = (w) => Object.entries(w.data).every(([k, v]) => w.app.getItem(BACKUP_KEYS[k]) === v);
const appHasBook = (w) => appHasLive(w) || appHasBackup(w);
const guestHasBook = (w) => Object.entries(w.data).every(([k, v]) => w.guest.getItem(k) === v);
const pressAgain = (w) => { w.now += 60_000; w.app.setItem(MOVE_ALLOWED_KEY, String(w.now - 1000)); };

console.log('■ runGuestMoveIn — 正常な流れ');
for (const kind of ['plain', 'enc']) {
  const w = newWorld(kind);
  const outcome = await runMove(w);
  t(`${kind}: 引っ越し完了（app 側は有効な帳簿が無くなり、控えが残る）`, [outcome, guestHasBook(w), appHasLive(w), appHasBackup(w), w.app.getItem('kk_guest')], ['moved', true, false, true, null]);
  t(`${kind}:   受け取ったそのままの文字列で書く`, Object.keys(w.data).map((k) => w.guest.getItem(k) === w.data[k]), Object.keys(w.data).map(() => true));
  t(`${kind}:   受け取り済みの記録は指紋と時刻だけ（平文を含まない）`, [Object.keys(JSON.parse(w.guest.getItem(MOVE_RECEIVED_KEY))), readReceived(w.guest).at, w.guest.getItem(MOVE_RECEIVED_KEY).includes('j1')], [['fp', 'at'], NOW, false]);
  t(`${kind}:   app 側のトークン・kk4 は残る`, [w.app.getItem('kk_oauth'), w.app.getItem('kk4')], [SECRET, SECRET]);
}
{
  const w = newWorld('plain', { kk4_guest: JSON.stringify(seeded()) });
  t('既定だけの帳簿 → 置き換えて完了', [await runMove(w), guestHasBook(w)], ['moved', true]);
}
{
  const mine = JSON.stringify({ ...seeded(), journals: [{ id: 'mine' }] });
  const w = newWorld('plain', { kk4_guest: mine });
  t('こちらで使っている帳簿あり → 上書きしない・消さない', [await runMove(w), w.guest.getItem('kk4_guest') === mine, appHasBook(w)], ['kept-local', true, true]);
}
{
  const w = newWorld('plain');
  w.app.removeItem('kk4_guest');
  t('app 側に帳簿が無い → 何もしない', [await runMove(w), w.guest.keys()], ['empty', []]);
}
for (const [name, bad] of [['JSON でない', { kk4_guest: '{x' }], ['暗号文だけ', { kk4_guest__enc: 'x' }], ['平文と暗号文が両方', { kk4_guest: '{}', kk4_guest__enc: 'x', kk4_guest__encmeta: '{}' }]]) {
  const w = newWorld('plain');
  w.app.removeItem('kk4_guest');
  for (const [k, v] of Object.entries(bad)) w.app.setItem(k, v);
  t(`不正な内容（${name}）→ 何も書かない・消さない`, [await runMove(w), w.guest.keys(), Object.keys(bad).every((k) => w.app.getItem(k) !== null)], ['invalid', [], true]);
}
{
  const w = newWorld('enc');
  w.app.setItem('kk4_guest__encmeta', 'not-json');
  t('暗号化: 鍵バンドルが JSON でない → 書かない・消さない', [await runMove(w), w.guest.keys(), appHasBook(w)], ['verify-failed', [], true]);
}

console.log('■ どこで止まっても両方から消えない・やり直せば完了する');
{
  const FAULTS = [
    ['read の応答なし', { readLost: true }, 'no-reply'],
    ['平文の書き込みで例外', { setThrow: 'kk4_guest' }, 'write-failed', 'plain'],
    ['暗号文の書き込みで例外', { setThrow: 'kk4_guest__enc' }, 'write-failed', 'enc'],
    ['鍵バンドルの書き込みで例外（暗号文は書けた後）', { setThrow: 'kk4_guest__encmeta' }, 'write-failed', 'enc'],
    ['読み直しが1文字違う', { corrupt: true }, 'verify-failed'],
    ['読み直しの件数が違う', { shrink: true }, 'verify-failed', 'plain'],
    ['受け取り済みの記録が書けない', { recordThrow: true }, 'record-failed'],
    ['clear の依頼が届かない', { clearLost: true }, 'clear-no-reply'],
    ['clear は済んだが返信が届かない', { replyLost: true }, 'clear-no-reply'],
    ['read と clear の間に app 側が更新された', { appChanges: true }, 'clear-refused', 'plain'],
    ['app 側で控えが書けない（容量不足）', { appBackupThrow: true }, 'clear-refused'],
    ['app 側で控えの読み直しが一致しない', { appBackupCorrupt: true }, 'clear-refused'],
  ];
  let runs = 0, lost = 0, earlyClear = 0, notFinished = 0, wrongOutcome = 0, trackedDone = 0;
  for (const kind of ['plain', 'enc']) {
    for (const [name, f, want, only] of FAULTS) {
      if (only && only !== kind) continue;
      for (const guestInit of [{}, { kk4_guest: JSON.stringify(seeded()) }]) {
        const w = newWorld(kind, guestInit);
        const outcome = await runMove(w, f);
        runs++;
        if (outcome !== want) { wrongOutcome++; console.log(`    ${kind} ${name}: ${outcome}（期待 ${want}）`); }
        const appOk = appHasBook(w) || (f.appChanges && w.app.getItem('kk4_guest') !== null);
        if (!appOk && !guestHasBook(w)) lost++;
        // app 側の帳簿が消えるのは、こちらが完全に受け取り記録したあとだけ
        if (!appHasLive(w) && !f.appChanges && !(guestHasBook(w) && readReceived(w.guest))) earlyClear++;
        if (outcome === 'moved' || outcome === 'resumed') trackedDone++;
        // やり直す（もう一度「引っ越す」を押す。壊れていた段階は直っている）
        pressAgain(w);
        const again = await runMove(w);
        const finished = !w.app.getItem('kk4_guest') && !w.app.getItem('kk4_guest__enc')
          && (f.appChanges ? w.guest.getItem('kk4_guest').includes('new-on-app') : guestHasBook(w));
        // 「clear は済んだが返信が届かない」は app 側が既に空なので、やり直しは empty になる
        if (!finished || !['moved', 'resumed', 'empty'].includes(again)) { notFinished++; console.log(`    ${kind} ${name} のやり直し: ${again}`); }
      }
    }
  }
  t('壊した回数（平文 10 種・暗号化 9 種 × こちらが空／既定だけ）', runs, 38);
  t('期待と違う結果になった件数', wrongOutcome, 0);
  t('両方から帳簿が消えた件数', lost, 0);
  t('受け取り記録より前に app 側が消えた件数', earlyClear, 0);
  t('途中で壊れたのに完了扱いになった件数', trackedDone, 0);
  t('やり直しても完了しなかった件数', notFinished, 0);
}
{
  // やり直しで「前回の続き」になる例: clear の依頼が届かなかったあと、こちらは受け取り済み・中身ありの状態
  const w = newWorld('plain');
  await runMove(w, { clearLost: true });
  pressAgain(w);
  t('前回の続き → 上書きせず clear だけで完了', [await runMove(w), guestHasBook(w), appHasLive(w), appHasBackup(w)], ['resumed', true, false, true]);
}
{
  // 受け取ったあと、こちらで使い始めてから押した → 前回の続きではない（こちらの帳簿が手つかずではない）
  const w = newWorld('plain');
  await runMove(w, { clearLost: true });
  w.guest.setItem('kk4_guest', JSON.stringify({ journals: [{ id: 'j1' }, { id: 'j2' }, { id: 'used-here' }] }));
  w.app.setItem('kk4_guest', JSON.stringify({ journals: [{ id: 'app-side-new' }] }));
  pressAgain(w);
  t('両方で更新された → 上書きしない・消さない', [await runMove(w), w.guest.getItem('kk4_guest').includes('used-here'), w.app.getItem('kk4_guest') !== null], ['kept-local', true, true]);
}

console.log('■ 控え — 30日の判定（時刻は引数）');
{
  const meta = (at) => ({ at, fp: fpBook });
  t('作った直後は消さない', isBackupExpired(meta(NOW), NOW), false);
  t('29日後は消さない', isBackupExpired(meta(NOW - 29 * 86400000), NOW), false);
  t('30日ちょうどで消す', isBackupExpired(meta(NOW - BACKUP_KEEP_MS), NOW), true);
  t('31日後は消す', isBackupExpired(meta(NOW - 31 * 86400000), NOW), true);
  t('記録が未来（時計が戻された）→ 消さない', isBackupExpired(meta(NOW + 86400000), NOW), false);
  t('now が NaN → 消さない', isBackupExpired(meta(NOW - BACKUP_KEEP_MS * 2), NaN), false);
  t('記録が無い → 消さない', isBackupExpired(null, NOW), false);
  for (const [name, raw] of [['JSON でない', '{x'], ['時刻が文字列', JSON.stringify({ at: String(NOW), fp: fpBook })], ['時刻が小数', JSON.stringify({ at: 1.5, fp: fpBook })], ['指紋の形が違う', JSON.stringify({ at: NOW, fp: 'x' })]]) {
    t(`記録が不正（${name}）→ 読まない`, readBackupMeta(mem({ [BACKUP_META_KEY]: raw })), null);
  }
  const s = mem({ kk4_guest_backup: 'B', [BACKUP_META_KEY]: JSON.stringify(meta(NOW - 31 * 86400000)), kk4_guest: 'LIVE', kk_guest: '1', kk_oauth: SECRET });
  t('app 側を開いたとき: 31日たった控えを消す', [expireBackup(s, NOW), s.keys()], [true, ['kk4_guest', 'kk_guest', 'kk_oauth']]);
  const s2 = mem({ kk4_guest_backup: 'B', [BACKUP_META_KEY]: JSON.stringify(meta(NOW - 29 * 86400000)) });
  t('app 側を開いたとき: 29日の控えは残す', [expireBackup(s2, NOW), s2.keys().length], [false, 2]);
}

console.log('■ 控えを消す依頼（purge）— 印なしで受けるが、30日・指紋・オリジンを app 側で確かめる');
{
  const backupWorld = (ageDays, extra = {}) => mem({
    kk4_guest_backup: JSON.stringify(book), [BACKUP_META_KEY]: JSON.stringify({ at: NOW - ageDays * 86400000, fp: fpBook }),
    kk4_guest: 'LIVE-NEW', kk_guest: '1', kk_oauth: SECRET, kk4: SECRET, 'CognitoIdentityServiceProvider.p.u.idToken': SECRET, ...extra,
  });
  const purge = (s, over = {}, fp = fpBook) => ex(ev(req(OP.PURGE, fp), over), s);
  const LIVE = ['CognitoIdentityServiceProvider.p.u.idToken', 'kk4', 'kk4_guest', 'kk_guest', 'kk_oauth'];
  {
    const s = backupWorld(31);
    const r = await purge(s);
    t('31日・指紋一致・許可の印なし → 消した', r && r.message.purged, true);
    t('  消えたのは控えだけ（有効な帳簿・印・ログイン情報は残る）', s.keys(), LIVE);
    t('  返すのは消した／消さなかっただけ', Object.keys(r.message), ['kk', 'v', 'op', 'nonce', 'purged']);
  }
  { const s = backupWorld(29); const r = await purge(s); t('29日 → 消さない', [r.message.purged, s.keys().length], [false, 7]); }
  { const s = backupWorld(-1); const r = await purge(s); t('記録が未来 → 消さない', [r.message.purged, s.keys().length], [false, 7]); }
  { const s = backupWorld(31); const r = await purge(s, {}, 'f'.repeat(64)); t('指紋違い → 消さない', [r.message.purged, s.keys().length], [false, 7]); }
  { const s = backupWorld(31); t('指紋が無い → 応答しない', [await ex(ev(req(OP.PURGE)), s), s.keys().length], [null, 7]); }
  { const s = backupWorld(31); t('親のオリジン違い → 応答しない', [await purge(s, { origin: 'https://evil.test' }), s.keys().length], [null, 7]); }
  { const s = backupWorld(31); t('source 違い → 応答しない', [await purge(s, { source: {} }), s.keys().length], [null, 7]); }
  { const s = backupWorld(31); t('LP 側のブリッジは purge に応答しない', handleBridgeRequest({ event: { origin: 'https://app.kurofukubo.com', source: parentWin, data: req(OP.PURGE, fpBook) }, storage: s, locationLike: loc('https://kurofukubo.com/app/'), parentWindow: parentWin }), null); }
  { const s = mem({ kk4_guest: 'LIVE', kk_guest: '1' }); const r = await purge(s); t('控えが無い → 消したと同じ（何も消えない）', [r.message.purged, s.keys()], [true, ['kk4_guest', 'kk_guest']]); }
  // 無作為入力: 30日未満の控えは絶対に消えない・有効な帳簿や印やログイン情報は絶対に消えない
  let seed = 20261118;
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  let young = 0, liveLost = 0, wrongFp = 0, respondedP = 0;
  for (let i = 0; i < 3000; i++) {
    const age = pick([0, 10, 29, 29.99, 30, 31, 90, -5]);
    const s = backupWorld(age, rnd() < 0.5 ? { [MOVE_ALLOWED_KEY]: String(NOW - 1000) } : {});
    const fp = pick([fpBook, fpBook, 'f'.repeat(64), undefined]);
    const data = { kk: rnd() < 0.9 ? BRIDGE_KK : 'x', v: rnd() < 0.9 ? BRIDGE_V : 2, op: pick([OP.PURGE, OP.PURGE, OP.CLEAR, OP.READ, 'x']), nonce: rnd() < 0.9 ? nonce : 'bad', fp };
    const r = await ex({ origin: rnd() < 0.7 ? PARENT : pick(['https://evil.test', 'https://app.kurofukubo.com']), source: rnd() < 0.85 ? parentWin : {}, data }, s, NOW);
    if (r && data.op === OP.PURGE) respondedP++;
    const backupGone = s.getItem('kk4_guest_backup') === null;
    if (backupGone && age * 86400000 < BACKUP_KEEP_MS) young++;
    if (backupGone && fp !== fpBook) wrongFp++;
    // 有効な帳簿が消えてよいのは、許可の印があり指紋の合う clear のときだけ（そのときは控えへ移る）
    if (['kk_oauth', 'kk4', 'CognitoIdentityServiceProvider.p.u.idToken'].some((k) => s.getItem(k) === null)) liveLost++;
    if (s.getItem('kk4_guest') === null && s.getItem('kk4_guest_backup') !== 'LIVE-NEW') liveLost++;
  }
  console.log(`  （3000件中 purge に ${respondedP} 件応答）`);
  t('応答した件数が 0 ではない', respondedP > 0, true);
  t('30日未満の控えが消えた件数', young, 0);
  t('指紋違いで控えが消えた件数', wrongFp, 0);
  t('有効な帳簿・ログイン情報が失われた件数', liveLost, 0);
}

console.log('■ runBackupPurge — ゲスト専用ビルドの起動時（裏で）');
{
  const DAY = 86400000;
  const world = (recAgeDays, appAgeDays, { healthy = true, purged = false, fp = null } = {}) => {
    const w = newWorld('plain');
    const data = w.data.kk4_guest;
    w.app = mem({ kk4_guest_backup: data, [BACKUP_META_KEY]: '', kk_oauth: SECRET });
    return { w, data, recAgeDays, appAgeDays, healthy, purged, fp };
  };
  const run = async ({ w, data, recAgeDays, appAgeDays, healthy, purged }, faults = {}) => {
    const fp = await fingerprintValues({ kk4_guest: data });
    w.app.setItem(BACKUP_META_KEY, JSON.stringify({ at: NOW - appAgeDays * DAY, fp }));
    w.guest.setItem('kk4_guest', healthy ? data : '{x');
    w.guest.setItem(MOVE_RECEIVED_KEY, JSON.stringify({ fp, at: NOW - recAgeDays * DAY, ...(purged ? { purged: true } : {}) }));
    const asked = [];
    const ask = async (op, f) => {
      asked.push(op);
      if (faults.noReply) return null;
      const r = await handleExportRequest({ event: { origin: PARENT, source: parentWin, data: makeBridgeRequest(op, undefined, f) }, storage: w.app, locationLike: APP, parentWindow: parentWin, now: NOW });
      return r && parseBridgeReply({ event: { origin: APP.origin, source: FRAME, data: r.message }, expectedOrigin: APP.origin, expectedSource: FRAME, nonce: r.message.nonce, op });
    };
    const outcome = await runBackupPurge({ storage: w.guest, ask, now: NOW });
    return { outcome, asked, backupLeft: w.app.getItem('kk4_guest_backup') !== null, rec: readReceived(w.guest) };
  };
  let r = await run(world(31, 31));
  t('31日・健全 → 消してもらう・記録に消去済み', [r.outcome, r.backupLeft, r.rec.purged], ['purged', false, true]);
  r = await run(world(29, 31));
  t('こちらの記録が29日 → 頼まない（iframe も開かない）', [r.outcome, r.asked, r.backupLeft], ['skip', [], true]);
  r = await run(world(31, 29));
  t('こちらは31日でも app 側の記録が29日 → app 側が断る', [r.outcome, r.backupLeft, r.rec.purged], ['not-purged', true, false]);
  r = await run(world(31, 31, { healthy: false }));
  t('こちらの帳簿が健全でない → 頼まない', [r.outcome, r.asked, r.backupLeft], ['skip', [], true]);
  r = await run(world(31, 31, { purged: true }));
  t('消去済み → 二度と頼まない', [r.outcome, r.asked], ['skip', []]);
  r = await run(world(31, 31), { noReply: true });
  t('応答なし → 何もしない（次回もう一度）', [r.outcome, r.backupLeft, r.rec.purged], ['no-reply', true, false]);
  t('健全さの判定: 暗号化（鍵バンドルが JSON）', isLocalGuestHealthy(mem({ kk4_guest__enc: 'C', kk4_guest__encmeta: '{}' })), true);
  t('健全さの判定: 暗号文だけ', isLocalGuestHealthy(mem({ kk4_guest__enc: 'C' })), false);
  t('健全さの判定: 既定だけ', isLocalGuestHealthy(mem({ kk4_guest: JSON.stringify(seeded()) })), false);
}

console.log('■ 控えから戻す（app 側の中だけ）');
{
  const DAY = 86400000;
  const archived = async (kind = 'plain') => {
    const w = newWorld(kind);
    await runMove(w);
    return w;
  };
  {
    const w = await archived();
    t('引っ越し完了後: 戻せる状態', !!hasRestorableBackup(w.app), true);
    t('  在否の判定でも「既存の利用あり」（控えを含む）', hasExistingUse(w.app), true);
    const out = restoreFromBackup(w.app);
    t('戻す → 元のキーとゲストの印が戻り、控えは消える', [out, appHasLive(w), w.app.getItem('kk_guest'), appHasBackup(w), w.app.getItem(BACKUP_META_KEY)], ['restored', true, '1', false, null]);
    t('  戻したあとは通常の既存ゲストと同じ（もう一度引っ越せる）', [hasExistingUse(w.app), hasRestorableBackup(w.app)], [true, null]);
    pressAgain(w);
    w.guest = mem();
    t('  もう一度引っ越せる', [await runMove(w), guestHasBook(w)], ['moved', true]);
  }
  {
    const w = await archived('enc');
    t('暗号化の控えも戻せる（暗号文のまま）', [restoreFromBackup(w.app), w.app.getItem('kk4_guest__enc'), w.app.getItem('kk4_guest__encmeta')], ['restored', 'CIPHER-TEXT', '{"kdf":"x","salt":"y"}']);
  }
  {
    const w = await archived();
    w.app.setItem('kk4_guest', JSON.stringify({ journals: [{ id: 'new-guest' }] }));
    t('有効なゲスト帳簿がある → 戻さない（上書きしない）', [restoreFromBackup(w.app), JSON.parse(w.app.getItem('kk4_guest')).journals[0].id, appHasBackup(w)], ['nothing', 'new-guest', true]);
  }
  for (const [name, wrap] of [
    ['書き込みで例外', (s) => ({ ...s, setItem: (k, v) => { if (k === 'kk4_guest') throw new Error('Quota'); s.setItem(k, v); } })],
    ['読み直しが一致しない', (s) => ({ ...s, getItem: (k) => { const v = s.getItem(k); return k === 'kk4_guest' && v !== null ? v + ' ' : v; } })],
    ['ゲストの印が書けない', (s) => ({ ...s, setItem: (k, v) => { if (k === 'kk_guest') throw new Error('Quota'); s.setItem(k, v); } })],
  ]) {
    const w = await archived();
    const out = restoreFromBackup(wrap(w.app));
    t(`戻す途中で失敗（${name}）→ 控えは残り、元のキーは書く前に戻る`, [out, appHasBackup(w), w.app.getItem('kk4_guest'), w.app.getItem('kk_guest')], ['failed', true, null, null]);
  }
}

console.log('■ 控えはアプリ本体の帳簿読み込み・登録時の移行に使われない');
{
  const src = readFileSync(new URL('../contexts/DataContext.jsx', import.meta.url), 'utf8');
  t('DataContext は控えのキーに触れない', /kk4_guest_backup|kk_guest_backup_meta|BACKUP_KEYS|BACKUP_META_KEY/.test(src), false);
  t('DataContext のゲスト帳簿のキーは kk4_guest', /const GUEST_KEY = 'kk4_guest';/.test(src), true);
  t('暗号化の判定キー（GUEST_KEY__encmeta）と控えのキーは別名', ['kk4_guest', 'kk4_guest__enc', 'kk4_guest__encmeta'].some((k) => Object.values(BACKUP_KEYS).includes(k)), false);
  t('受け渡しで読めるキーに控えは入らない', READ_KEYS.some((k) => Object.values(BACKUP_KEYS).includes(k) || k === BACKUP_META_KEY), false);
}

console.log('■ どこで止まっても「有効な帳簿・控え・引っ越し先」のどれかに必ず残る（控えへ移す途中・戻す途中を含む）');
{
  let runs = 0, lost = 0;
  const kinds = ['plain', 'enc'];
  const appFaults = [{}, { appBackupThrow: true }, { appBackupCorrupt: true }, { clearLost: true }, { replyLost: true }];
  for (const kind of kinds) for (const f of appFaults) {
    const w = newWorld(kind);
    await runMove(w, f);
    runs++;
    if (!appHasBook(w) && !guestHasBook(w)) lost++;
    // 引っ越し先の帳簿が消えた（端末の不具合）→ 控えから戻す。戻す途中で止まっても控えが残る
    w.guest = mem();
    const half = { ...w.app, setItem: (k, v) => { if (k === 'kk_guest') throw new Error('Quota'); w.app.setItem(k, v); }, getItem: (k) => w.app.getItem(k), removeItem: (k) => w.app.removeItem(k) };
    restoreFromBackup(half);
    runs++;
    if (!appHasBook(w)) lost++;
    restoreFromBackup(w.app);
    runs++;
    if (!appHasBook(w)) lost++;
  }
  t('検査した段階', runs, kinds.length * appFaults.length * 3);
  t('どこにも帳簿が無くなった件数', lost, 0);
}

console.log('■ 引っ越し先に別の帳簿があるとき — 置き換える／使い続ける（選ばれなかった帳簿は控えに残る）');
{
  const mine = () => JSON.stringify({ ...seeded(), journals: [{ id: 'mine-1' }, { id: 'mine-2' }, { id: 'mine-3' }] });
  const conflictWorld = (kind) => { const w = newWorld(kind, { kk4_guest: mine(), kk_guest: '1' }); return w; };
  /** 以前の帳簿（app 側）がどこかにそろっているか: app の有効な帳簿 / app の控え / こちらの有効な帳簿 */
  const appBookSomewhere = (w) => appHasBook(w) || guestHasBook(w);
  /** いまの帳簿（こちら）がどこかにそろっているか: こちらの有効な帳簿 / こちらの控え */
  const mineSomewhere = (w) => w.guest.getItem('kk4_guest') === mine() || w.guest.getItem('kk4_guest_backup') === mine();

  for (const kind of ['plain', 'enc']) {
    const w = conflictWorld(kind);
    const first = await runWith(w);
    t(`${kind}: 別の帳簿がある → 選ばせる（何も変えない）`, [first.outcome, w.guest.getItem('kk4_guest') === mine(), appHasLive(w)], ['kept-local', true, true]);
    t(`${kind}:   選ぶための規模（以前・いま）`, [bookSummary(first.values), bookSummary(localGuestValues(w.guest))], [kind === 'plain' ? { journals: 2, wallets: 0 } : { encrypted: true }, { journals: 3, wallets: 0 }]);
    // 置き換える
    const rep = await runWith(w, {}, (storage, ask) => runGuestMoveReplace({ storage, ask, now: w.now, values: first.values, fp: first.fp }));
    t(`${kind}: 以前の帳簿に置き換える → 以前の帳簿がこちらに・いまの帳簿はこちらの控えに・app 側は控えへ`, [rep.outcome, guestHasBook(w), w.guest.getItem('kk4_guest_backup') === mine(), appHasLive(w), appHasBackup(w)], ['moved', true, true, false, true]);
    t(`${kind}:   こちらの控えにも30日の記録がある`, !!readBackupMeta(w.guest), true);
    // 入れ替えて戻す（置き換える前の帳簿に戻す）
    t(`${kind}: 控えと入れ替える → いまの帳簿が戻り、以前の帳簿が控えへ（どちらも消えない）`, [await swapWithBackup(w.guest, w.now), w.guest.getItem('kk4_guest') === mine(), Object.entries(w.data).every(([k, v]) => w.guest.getItem(BACKUP_KEYS[k]) === v)], ['swapped', true, true]);
  }
  for (const kind of ['plain', 'enc']) {
    const w = conflictWorld(kind);
    const first = await runWith(w);
    const keep = await runWith(w, {}, (storage, ask) => runGuestMoveKeepLocal({ ask, fp: first.fp }));
    t(`${kind}: いまの帳簿を使い続ける → こちらは変えない・以前の帳簿は app 側の控えへ（app 側で戻せる）`, [keep.outcome, w.guest.getItem('kk4_guest') === mine(), appHasLive(w), appHasBackup(w), !!hasRestorableBackup(w.app)], ['kept', true, false, true, true]);
  }

  // どこで止まっても、どちらの帳簿もどこかに残る
  const FAULTS = [
    ['こちらの控えが書けない', { setThrow: 'kk4_guest_backup' }, 'backup-failed'],
    ['以前の帳簿の書き込みで例外', { setThrow: 'kk4_guest' }, 'write-failed', 'plain'],
    ['以前の帳簿の書き込みで例外（暗号文）', { setThrow: 'kk4_guest__enc' }, 'write-failed', 'enc'],
    ['読み直しが一致しない', { corrupt: true }, 'verify-failed'],
    ['受け取り済みの記録が書けない', { recordThrow: true }, 'record-failed'],
    ['clear の依頼が届かない', { clearLost: true }, 'clear-no-reply'],
    ['clear は済んだが返信が届かない', { replyLost: true }, 'clear-no-reply'],
    ['app 側で控えが書けない', { appBackupThrow: true }, 'clear-refused'],
  ];
  let runs = 0, lostOld = 0, lostMine = 0, wrong = 0;
  for (const kind of ['plain', 'enc']) for (const [name, f, want, only] of FAULTS) {
    if (only && only !== kind) continue;
    for (const choice of ['replace', 'keep']) {
      if (choice === 'keep' && !['clear-no-reply', 'clear-refused'].includes(want) && !f.appBackupThrow && !f.clearLost && !f.replyLost) continue;
      const w = conflictWorld(kind);
      const first = await runWith(w);
      const r = await runWith(w, f, (storage, ask) => (choice === 'replace'
        ? runGuestMoveReplace({ storage, ask, now: w.now, values: first.values, fp: first.fp })
        : runGuestMoveKeepLocal({ ask, fp: first.fp })));
      runs++;
      const expect = choice === 'keep' && want === 'clear-no-reply' ? 'clear-no-reply' : choice === 'keep' ? 'clear-refused' : want;
      if (r.outcome !== expect) { wrong++; console.log(`    ${kind} ${choice} ${name}: ${r.outcome}（期待 ${expect}）`); }
      if (!appBookSomewhere(w)) lostOld++;
      if (!mineSomewhere(w)) { lostMine++; console.log(`    いまの帳簿が無い: ${kind} ${choice} ${name} → ${r.outcome} live=${String(w.guest.getItem('kk4_guest')).slice(0, 60)} bak=${String(w.guest.getItem('kk4_guest_backup')).slice(0, 60)}`); }
    }
  }
  t('壊した回数', runs > 0, true);
  t('期待と違う結果になった件数', wrong, 0);
  t('以前の帳簿がどこにも無くなった件数', lostOld, 0);
  t('いまの帳簿がどこにも無くなった件数', lostMine, 0);
  {
    // 入れ替えの途中で失敗 → 両方とも前の状態
    const w = conflictWorld('plain');
    const first = await runWith(w);
    await runWith(w, {}, (storage, ask) => runGuestMoveReplace({ storage, ask, now: w.now, values: first.values, fp: first.fp }));
    const live = w.guest.getItem('kk4_guest'), bak = w.guest.getItem('kk4_guest_backup');
    const broken = { ...w.guest, getItem: (k) => w.guest.getItem(k), removeItem: (k) => w.guest.removeItem(k), setItem: (k, v) => { if (k === BACKUP_META_KEY) throw new Error('Quota'); w.guest.setItem(k, v); } };
    t('入れ替えの途中で失敗 → 両方とも前の状態のまま', [await swapWithBackup(broken, w.now), w.guest.getItem('kk4_guest') === live, w.guest.getItem('kk4_guest_backup') === bak], ['failed', true, true]);
  }
}

console.log('■ moveResultPhase — 結果と画面');
{
  const st = mem({ kk4_guest: JSON.stringify({ ...seeded(), journals: [{ id: 'a' }, { id: 'b' }] }) });
  const ph = (outcome, extra = {}) => moveResultPhase({ outcome, ...extra }, st);
  t('完了 → 結果を見せる（件数）・完了を数える', [ph('moved').phase, ph('moved').summary, ph('moved').event], ['done', { journals: 2, wallets: 0 }, 'guest_move_done']);
  t('前回の続きで完了 → 画面を出さずに始める（二重に引っ越したように見せない）', [ph('resumed').phase, ph('resumed').event], ['start', 'guest_move_done']);
  t('受け取ったが後始末が未完了 → 完了として見せる・別に数える', [ph('clear-no-reply').phase, ph('clear-refused').event], ['done', 'guest_move_received']);
  t('別の帳簿がある → 選ばせる', ph('kept-local', { values: { kk4_guest__enc: 'C', kk4_guest__encmeta: '{}' }, fp: 'f' }).incoming, { encrypted: true });
  for (const o of ['no-reply', 'invalid', 'write-failed', 'verify-failed', 'record-failed', 'error']) t(`${o} → 完了できなかった（空のゲスト版を黙って始めない）`, ph(o).phase, 'failed');
}

console.log('■ 引っ越しで運ぶ設定・状態（許可リスト）');
{
  const CARRY = ['kk_onboarded', 'kk_feedback_asked', 'kk_feedback_month', 'kk_ios_promo', 'kk_ios_soon', 'kk_update_seen', 'kk_guest_promo',
    'kk_setup_dismissed', 'kk_setup_report', 'kk_theme', 'kk_nav_hidden', 'kk_journal_sort', 'kk_entry_mode', 'kk_csv_presets',
    'kk_noanalytics', 'kk_first_seen', 'kk_ev_app_first', 'kk_ev_guest_first', 'kk_ev_registered', 'kk_ev_first_journal'];
  const NOT = ['kk_oauth', 'kk_oauth_state', 'kk_oauth_verifier', 'CognitoIdentityServiceProvider.p.u.idToken', 'kk4', 'kk4_guest',
    'kk4_guest__enc', 'kk4_guest__encmeta', 'kk_guest', 'kk_recovery_saved', 'kk_guest_move_allowed', 'kk_guest_move_received',
    'kk_guest_backup_meta', 'kk4_guest_backup', 'kk_presence_checked', 'kk_lp_guest_pending', 'kk_chunk_reloaded_at', 'kk_entry_furusato',
    'kk_ev_', 'kk_ev_x.y', 'kk_ev_' + 'a'.repeat(65), '__proto__', 'constructor'];
  t('運ぶキーは全部許可リストにある', CARRY.filter((k) => !isCarriedSettingKey(k)), []);
  t('運ばないキーは1つも許可リストに無い', NOT.filter((k) => isCarriedSettingKey(k)), []);

  /** length・key で列挙できる storage（本物の localStorage と同じ） */
  const enumMem = (init) => { const m = mem(init); return Object.assign(m, { get length() { return m.map.size; }, key: (i) => [...m.map.keys()][i] ?? null }); };
  const appState = (mark = String(NOW - 1000)) => enumMem({
    kk4_guest: JSON.stringify(book), kk_guest: '1', ...(mark ? { [MOVE_ALLOWED_KEY]: mark } : {}),
    kk_onboarded: '1', kk_feedback_asked: '1', kk_ios_promo: '1', kk_theme: 'dark', kk_noanalytics: '1', kk_first_seen: '2026-08-01',
    kk_ev_app_first: '1', kk_csv_presets: '[{"name":"架空の設定"}]',
    kk_oauth: SECRET, kk4: SECRET, 'CognitoIdentityServiceProvider.p.u.idToken': SECRET, kk_recovery_saved: '1', kk_presence_checked: '1',
  });
  {
    const r = await ex(ev(req()), appState());
    const keys = Object.keys(r.message.settings).sort();
    t('印が有効 → 設定を別の欄で返す（許可リストのキーだけ）', keys, ['kk_csv_presets', 'kk_ev_app_first', 'kk_feedback_asked', 'kk_first_seen', 'kk_ios_promo', 'kk_noanalytics', 'kk_onboarded', 'kk_theme']);
    t('  帳簿の欄は帳簿だけ', Object.keys(r.message.values), ['kk4_guest']);
    t('  ログイン情報・kk4・復旧の印・内部の印を含まない', /SECRET|kk_recovery_saved|kk_presence_checked/.test(JSON.stringify(r.message.settings)), false);
  }
  t('印が無い → 設定も返さない（応答しない）', await ex(ev(req()), appState(null)), null);
  {
    const big = enumMem({ [MOVE_ALLOWED_KEY]: String(NOW - 1000), kk_csv_presets: 'x'.repeat(MAX_SETTING_LENGTH + 1), kk_theme: 'dark' });
    const r = await ex(ev(req()), big);
    t('大きすぎる設定は返さない（他は返す）', Object.keys(r.message.settings), ['kk_theme']);
  }
  {
    // 親側でも許可リストと上限で絞り直す（app 側が古い・壊れていても許可外は受け取らない）
    const reply = { kk: BRIDGE_KK, v: BRIDGE_V, op: 'read-result', nonce, values: {}, settings: { kk_theme: 'dark', kk_oauth: SECRET, kk4: SECRET, kk_ev_x: 1 } };
    const p = parseBridgeReply({ event: { origin: APP.origin, source: FRAME, data: reply }, expectedOrigin: APP.origin, expectedSource: FRAME, nonce, op: OP.READ });
    t('親側: 許可外・文字列でない設定は落とす', p.settings, { kk_theme: 'dark' });
  }
  {
    // 無作為入力: 許可外のキーの値を一度も返さない
    let seed = 20261119;
    const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32);
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    let responded = 0, leaked = 0;
    for (let i = 0; i < 2000; i++) {
      const init = { [MOVE_ALLOWED_KEY]: rnd() < 0.8 ? String(NOW - 1000) : 'x', kk4_guest: JSON.stringify(book) };
      for (const k of [...CARRY, ...NOT]) if (rnd() < 0.4) init[k] = `VAL-${k}-${i}`;
      const r = await ex({ origin: rnd() < 0.8 ? PARENT : 'https://evil.test', source: parentWin, data: { kk: BRIDGE_KK, v: BRIDGE_V, op: pick([OP.READ, OP.READ, OP.CLEAR]), nonce } }, enumMem(init), NOW);
      if (!r || !r.message.settings) continue;
      responded++;
      for (const [k, v] of Object.entries(r.message.settings)) if (!isCarriedSettingKey(k) || NOT.some((n) => v.includes(`VAL-${n}-`))) leaked++;
    }
    t('無作為入力で設定を返した件数が 0 ではない', responded > 0, true);
    t('無作為入力で許可外のキーの値を返した件数', leaked, 0);
  }

  // ゲスト専用ビルド側に書く
  {
    const g = mem({ kk_theme: 'light', kk_first_seen: '2026-11-10', kk_ev_guest_first: '1' });
    mergeCarriedSettings(g, { kk_onboarded: '1', kk_theme: 'dark', kk_noanalytics: '1', kk_first_seen: '2026-08-01', kk_ev_guest_first: '0', kk_oauth: SECRET }, 'move');
    t('いつもの引っ越し → 以前の値を入れる（拒否・早い初回日・一度きりの印は足すだけ）', [g.getItem('kk_onboarded'), g.getItem('kk_theme'), g.getItem('kk_noanalytics'), g.getItem('kk_first_seen'), g.getItem('kk_ev_guest_first'), g.getItem('kk_oauth')], ['1', 'dark', '1', '2026-08-01', '1', null]);
  }
  {
    const g = mem({ kk_theme: 'light', kk_onboarded: '1' });
    mergeCarriedSettings(g, { kk_theme: 'dark', kk_noanalytics: '1', kk_feedback_asked: '1' }, 'keep');
    t('いまの帳簿を使い続ける → こちらの値は上書きしない・足りないものだけ足す・拒否は必ず入れる', [g.getItem('kk_theme'), g.getItem('kk_noanalytics'), g.getItem('kk_feedback_asked')], ['light', '1', '1']);
  }
  {
    const g = mem({ kk_noanalytics: '1' });
    mergeCarriedSettings(g, { kk_noanalytics: '0' }, 'move');
    t('こちらが拒否していれば、届いた値で解除しない', g.getItem('kk_noanalytics'), '1');
  }

  // 実物の受け渡しで: 設定は帳簿と一緒に届き、書き込みに失敗しても帳簿の引っ越しは完了する。指紋は帳簿だけ
  {
    const w = newWorld('plain');
    for (const [k, v] of Object.entries({ kk_onboarded: '1', kk_noanalytics: '1', kk_theme: 'dark' })) w.app.setItem(k, v);
    const appEnum = enumMem(Object.fromEntries(w.app.map));
    w.app = appEnum;
    const r = await runWith(w);
    t('引っ越しの結果に設定が添えられる', [r.outcome, Object.keys(r.settings).sort()], ['moved', ['kk_noanalytics', 'kk_onboarded', 'kk_theme']]);
    const broken = { getItem: () => null, setItem: () => { throw new Error('Quota'); } };
    t('設定が書けなくても帳簿の引っ越しは完了のまま（書けた件数 0）', [mergeCarriedSettings(broken, r.settings, 'move'), guestHasBook(w), appHasBackup(w)], [0, true, true]);
    t('app 側の後始末で設定は消えない（控えから戻すと app 側の設定がそのまま使われる）', [w.app.getItem('kk_onboarded'), w.app.getItem('kk_theme')], ['1', 'dark']);
    const fpWithSettings = await fingerprintValues({ kk4_guest: w.data.kk4_guest });
    t('指紋は帳簿だけで決まる（設定の違いで「別の帳簿」にならない）', readReceived(w.guest).fp, fpWithSettings);
  }
}

console.log('■ plainSizeText — 引っ越し案内の件数の文（0件の項目は出さない）');
{
  // GuestMove.jsx の GUEST_MOVE_TEXT と同じ文面（JSX は node で読めないため写し）
  const TX = { sizePlain: '{items} を引き継ぎます', sizeJournals: '仕訳 {n}件', sizeWallets: '口座 {w}件', sizeSep: '・' };
  t('仕訳3・口座0', plainSizeText({ journals: 3, wallets: 0 }, TX), '仕訳 3件 を引き継ぎます');
  t('仕訳3・口座2', plainSizeText({ journals: 3, wallets: 2 }, TX), '仕訳 3件・口座 2件 を引き継ぎます');
  t('仕訳0・口座2', plainSizeText({ journals: 0, wallets: 2 }, TX), '口座 2件 を引き継ぎます');
  t('両方0 → 文を出さない', plainSizeText({ journals: 0, wallets: 0 }, TX), null);
  const jsx = readFileSync(new URL('../components/Common/GuestMove.jsx', import.meta.url), 'utf8');
  t('写しが GuestMove.jsx の文面と一致', Object.entries(TX).every(([k, v]) => jsx.includes(`  ${k}: '${v}',`)), true);
}

console.log('■ guestHomeRedirect — app 側で新しく始めるゲストの送り先');
const HOME = 'https://kurofukubo.com/app/';
t('既存の利用なし → 送る', guestHomeRedirect({ homeUrl: HOME, search: '', existing: false }), HOME);
t('クエリを保つ', guestHomeRedirect({ homeUrl: HOME, search: '?guest&utm_source=x&utm_content=guide-furusato', existing: false }), `${HOME}?guest=&utm_source=x&utm_content=guide-furusato`);
t('  送り先でも ?guest と utm_content が読める', (() => { const p = new URL(guestHomeRedirect({ homeUrl: HOME, search: '?guest&utm_content=guide-furusato', existing: false })).searchParams; return [p.get('guest') !== null, p.get('utm_content')]; })(), [true, 'guide-furusato']);
t('既存の利用あり → 送らない', guestHomeRedirect({ homeUrl: HOME, search: '?guest', existing: true }), null);
t('フラグ未設定 → 送らない', guestHomeRedirect({ homeUrl: '', search: '?guest', existing: false }), null);
t('フラグが undefined → 送らない', guestHomeRedirect({ homeUrl: undefined, search: '', existing: false }), null);
t('URL でない → 送らない', guestHomeRedirect({ homeUrl: 'kurofukubo.com/app/', search: '', existing: false }), null);
t('javascript: → 送らない', guestHomeRedirect({ homeUrl: 'javascript:alert(1)', search: '', existing: false }), null);

console.log(ng === 0 ? '\n全て期待どおり' : `\n${ng}件が期待と異なる`);
process.exit(ng ? 1 : 0);
