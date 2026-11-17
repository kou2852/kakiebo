/**
 * 登録まわりの3つの修正のチェック。
 *   node src/utils/guestRegister.check.mjs
 *
 * 1. app 側で暗号化したゲストが登録すると帳簿が消えていた（読めていないのに __enc / __encmeta を消していた）
 * 2. kurofukubo.com/app/ の暗号化ゲストを、パスフレーズ1回で引き継ぐ（聞いても取り込めない人には聞かない）
 * 3. 登録時の受け渡し（LP 側 → app 側）に「変わっていたら消さない（指紋）」と「入ったことの確認」を入れる
 * 必須: 読めていない／サーバーに入ったと確認できていないのにブラウザ側の帳簿が消える件数 0、
 *       既存アカウントへ流し込む件数 0、固定IDの既定データを送る件数 0、二重に取り込む件数 0。
 */
import {
  BRIDGE_KK, BRIDGE_V, OP, makeBridgeRequest, parseBridgeReply, fingerprintValues,
  handleBridgeRequest, handleLpBridgeRequest,
} from './guestBridge.js';
import { DEFAULT_ACCOUNTS, DEFAULT_PRESETS, isExistingAccount } from './guestMigration.js';
import { runGuestHandoff, localEncDecision, runLocalEncCarry, importLanded } from './guestHandoff.js';
import { setupEncryption, seal, unlock, open } from './crypto.js';

let ng = 0;
const t = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) ng++;
  console.log(`${ok ? '  ok  ' : '  NG  '}${name}  → ${JSON.stringify(got)}（期待 ${JSON.stringify(want)}）`);
};

const mem = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, keys: () => [...m.keys()].sort(), map: m };
};
const seeded = () => ({
  accounts: DEFAULT_ACCOUNTS.map((a) => ({ ...a })), presets: DEFAULT_PRESETS.map((p) => ({ ...p })),
  journals: [], tags: [], wallets: [], budgets: [], recurring: [], rules: [], allocs: [],
});
const existing = () => ({ ...seeded(), journals: [{ id: 'server-j' }] });
/** ゲストの帳簿（既定のデータを含む。ゲスト画面を開くと必ず入る） */
const guestBook = () => ({
  ...seeded(),
  accounts: [...seeded().accounts, { id: 'm8k2ab', code: '1010', name: '架空銀行', sys: 0 }],
  journals: [{ id: 'gj1', date: '2026-11-01', lines: [] }, { id: 'gj2', date: '2026-11-02', lines: [] }],
  budgets: [{ accountId: 'e01', amount: 30000 }],
});
const FIXED = /^([a-e]\d\d|pd\d)$/;
const sendsSeed = (p) => (p.accounts || []).some((a) => FIXED.test(a.id)) || (p.presets || []).some((x) => FIXED.test(x.id));

/**
 * 偽のサーバー。importAll はサーバーに足す。partial なら最初の1件だけ保存して成功を返す。fails なら失敗。
 * imports は取り込みの回数（二重取り込みの検出用）
 */
const fakeServer = (init, { partial = false, fails = false, fetchFails = false } = {}) => {
  const data = JSON.parse(JSON.stringify(init));
  const s = { data, imports: 0, injectedIntoExisting: false, seedSent: false };
  s.fetchServer = async () => { if (fetchFails && s.imports) throw new Error('500'); return JSON.parse(JSON.stringify(data)); };
  s.importAll = async (p) => {
    if (fails) throw new Error('500');
    s.imports++;
    if (isExistingAccount(data)) s.injectedIntoExisting = true;
    if (sendsSeed(p)) s.seedSent = true;
    for (const [c, xs] of Object.entries(p)) if (Array.isArray(xs)) data[c] = [...(data[c] || []), ...(partial ? xs.slice(0, 1) : xs)];
  };
  return s;
};

// ── 実物の LP 側ブリッジ（handleLpBridgeRequest）を動かす ask ──
const LP = { protocol: 'https:', hostname: 'kurofukubo.com', port: '', origin: 'https://kurofukubo.com' };
const APPO = 'https://app.kurofukubo.com';
const parentWin = { name: 'app' }, FRAME = { name: 'lp-frame' };
/** LP 側の storage に対して ask(op, fp)。faults: readLost / clearLost / lpChanges（read と clear の間に LP 側で記帳）/ legacy（古い LP 側） / oldApp（古い app 側＝指紋を付けない） */
const lpAsk = (lp, faults = {}) => async (op, fp) => {
  if (op === OP.READ && faults.readLost) return null;
  if (op === OP.CLEAR) {
    if (faults.lpChanges) {
      if (lp.getItem('kk4_guest') !== null) { const g = JSON.parse(lp.getItem('kk4_guest')); g.journals.push({ id: 'added-on-lp' }); lp.setItem('kk4_guest', JSON.stringify(g)); }
      else if (lp.getItem('kk4_guest__enc') !== null) lp.setItem('kk4_guest__enc', lp.getItem('kk4_guest__enc') + 'X');
    }
    if (faults.clearLost) return null;
  }
  const data = makeBridgeRequest(op, undefined, faults.oldApp ? undefined : fp);
  const event = { origin: APPO, source: parentWin, data };
  const r = faults.legacy
    ? handleBridgeRequest({ event, storage: lp, locationLike: LP, parentWindow: parentWin })
    : await handleLpBridgeRequest({ event, storage: lp, locationLike: LP, parentWindow: parentWin });
  if (!r) return null;
  return parseBridgeReply({ event: { origin: LP.origin, source: FRAME, data: r.message }, expectedOrigin: LP.origin, expectedSource: FRAME, nonce: data.nonce, op });
};

// 暗号化ゲスト（実物の crypto.js で作る。PBKDF2 は重いので鍵は1回だけ作る）
const PASS = 'lab-pass-123';
const enc = await (async () => {
  const { dek, bundle } = await setupEncryption(PASS);
  return { dek, bundle, meta: JSON.stringify(bundle), blob: await seal(dek, guestBook()) };
})();
const lpPlain = () => mem({ kk4_guest: JSON.stringify(guestBook()), kk_guest: '1', kk_oauth: 'SECRET' });
const lpEnc = () => mem({ kk4_guest__enc: enc.blob, kk4_guest__encmeta: enc.meta, kk_guest: '1' });
/** 速い復号（鍵は作成時のものを使い、パスフレーズだけ照合する。照合は unlock と同じく違えば例外） */
const fastDecrypt = (pass) => async (v) => {
  if (pass !== PASS) throw new Error('wrong passphrase');
  if (v.kk4_guest__encmeta !== enc.meta) throw new Error('bundle changed');
  return open(enc.dek, v.kk4_guest__enc);
};
const lpHasBook = (lp) => lp.getItem('kk4_guest') !== null || (lp.getItem('kk4_guest__enc') !== null && lp.getItem('kk4_guest__encmeta') !== null);

console.log('■ 修正3 — LP 側のブリッジは、指紋が一致したときだけ消す');
{
  const lp = lpPlain();
  const fp = await fingerprintValues({ kk4_guest: lp.getItem('kk4_guest') });
  const ask = lpAsk(lp);
  t('指紋が違う → 消さない', [(await ask(OP.CLEAR, 'f'.repeat(64))).cleared, lpHasBook(lp)], [false, true]);
  t('古い app 側（指紋なし）→ 消さない', [(await lpAsk(lp, { oldApp: true })(OP.CLEAR)).cleared, lpHasBook(lp)], [false, true]);
  t('指紋が一致 → 消す（許可キーとゲストの印だけ）', [(await ask(OP.CLEAR, fp)).cleared, lp.keys()], [true, ['kk_oauth']]);
  const lp2 = lpPlain();
  t('古い LP 側（指紋を見ない）→ これまでどおり消す', [(await lpAsk(lp2, { legacy: true })(OP.CLEAR, fp)).cleared, lpHasBook(lp2)], [true, false]);
}

console.log('■ 修正3 — 入ったことの確認（importLanded）');
{
  const p = { accounts: [{ id: 'm8k2ab' }], journals: [{ id: 'gj1' }, { id: 'gj2' }], budgets: [{ accountId: 'e01', amount: 1 }], tags: [] };
  t('全部ある', importLanded(p, { accounts: [{ id: 'm8k2ab' }], journals: [{ id: 'gj2' }, { id: 'gj1' }], budgets: [{ accountId: 'e01', amount: 9 }] }), true);
  t('仕訳が1件足りない', importLanded(p, { accounts: [{ id: 'm8k2ab' }], journals: [{ id: 'gj1' }], budgets: [{ accountId: 'e01' }] }), false);
  t('予算（id なし）が足りない', importLanded(p, { accounts: [{ id: 'm8k2ab' }], journals: [{ id: 'gj1' }, { id: 'gj2' }], budgets: [] }), false);
  t('読み直せなかった', importLanded(p, null), false);
}

console.log('■ 修正3 — 平文ゲストの受け渡し');
{
  const lp = lpPlain(); const sv = fakeServer(seeded()); let pending = true;
  const r = await runGuestHandoff({ pending, hasLocalGuest: false, ask: lpAsk(lp), encBundle: null, fetchServer: sv.fetchServer, importAll: sv.importAll, clearPending: () => { pending = false; } });
  t('新規 → 取り込み・確認・LP 側を消す', [r.outcome, sv.imports, lpHasBook(lp), pending], ['migrated', 1, false, false]);
  t('  確認の読み直しを初期表示に使う', r.served.journals.map((j) => j.id), ['gj1', 'gj2']);
}
{
  const lp = lpPlain(); const sv = fakeServer(seeded(), { partial: true }); let pending = true;
  const r = await runGuestHandoff({ pending, hasLocalGuest: false, ask: lpAsk(lp), encBundle: null, fetchServer: sv.fetchServer, importAll: sv.importAll, clearPending: () => { pending = false; } });
  t('一部しか保存されない → clear しない（LP 側に残る）・印は消す', [r.outcome, lpHasBook(lp), pending], ['import-unverified', true, false]);
}
{
  const lp = lpPlain(); const sv = fakeServer(seeded()); let pending = true;
  const r = await runGuestHandoff({ pending, hasLocalGuest: false, ask: lpAsk(lp, { lpChanges: true }), encBundle: null, fetchServer: sv.fetchServer, importAll: sv.importAll, clearPending: () => { pending = false; } });
  t('read のあとに LP 側で記帳 → 消さない（新しい分が LP 側に残る）', [r.outcome, JSON.parse(lp.getItem('kk4_guest')).journals.some((j) => j.id === 'added-on-lp'), pending], ['migrated-lp-kept', true, false]);
  const again = await runGuestHandoff({ pending, hasLocalGuest: false, ask: lpAsk(lp), encBundle: null, fetchServer: sv.fetchServer, importAll: sv.importAll, clearPending: () => { pending = false; } });
  t('  次回は印が無いので取り込まない（二重に取り込まない）', [again.outcome, sv.imports], ['no-pending', 1]);
}

console.log('■ 修正2 — 暗号化ゲスト（kurofukubo.com/app/）');
{
  const lp = lpEnc(); const sv = fakeServer(seeded()); let pending = true; let fetches = 0;
  const fetchServer = async () => { fetches++; return sv.fetchServer(); };
  const first = await runGuestHandoff({ pending, hasLocalGuest: false, ask: lpAsk(lp), encBundle: null, fetchServer, importAll: sv.importAll, clearPending: () => { pending = false; } });
  t('ログイン直後 → パスフレーズを聞く・印を残す・LP 側は残る', [first.outcome, pending, lpHasBook(lp), sv.imports], ['needs-passphrase', true, true, 0]);
  t('  判定のために読んだ内容を初期表示に使う', first.served !== null, true);
  const wrong = await runGuestHandoff({ pending, hasLocalGuest: false, ask: lpAsk(lp), encBundle: null, fetchServer, importAll: sv.importAll, clearPending: () => { pending = false; }, decryptEnc: async (v) => open(await unlock('wrong-pass', JSON.parse(v.kk4_guest__encmeta)), v.kk4_guest__enc) });
  t('パスフレーズ違い（実物の unlock）→ 何もしない・印を残す', [wrong.outcome, pending, lpHasBook(lp), sv.imports], ['wrong-passphrase', true, true, 0]);
  const ok = await runGuestHandoff({ pending, hasLocalGuest: false, ask: lpAsk(lp), encBundle: null, fetchServer, importAll: sv.importAll, clearPending: () => { pending = false; }, decryptEnc: async (v) => open(await unlock(PASS, JSON.parse(v.kk4_guest__encmeta)), v.kk4_guest__enc) });
  t('正しいパスフレーズ（実物の unlock）→ 取り込み・確認・LP 側を消す', [ok.outcome, sv.imports, lpHasBook(lp), pending], ['migrated', 1, false, false]);
  t('  送ったのは追加科目と仕訳（既定データは送らない）', [sv.seedSent, sv.data.accounts.filter((a) => !a.sys).map((a) => a.id), sv.data.journals.length], [false, ['m8k2ab'], 2]);
}
{
  const lp = lpEnc(); const sv = fakeServer(existing()); let pending = true; let asked = false;
  const r = await runGuestHandoff({ pending, hasLocalGuest: false, ask: lpAsk(lp), encBundle: null, fetchServer: sv.fetchServer, importAll: sv.importAll, clearPending: () => { pending = false; } });
  t('既存アカウント → パスフレーズを聞かない・取り込まない・LP 側は残る', [r.outcome, sv.imports, lpHasBook(lp), pending, asked], ['not-migrated', 0, true, false, false]);
}
{
  const lp = lpEnc(); const sv = fakeServer(seeded()); let pending = true; let fetched = 0;
  const r = await runGuestHandoff({ pending, hasLocalGuest: false, ask: lpAsk(lp), encBundle: { kdf: 'x' }, fetchServer: async () => { fetched++; return sv.fetchServer(); }, importAll: sv.importAll, clearPending: () => { pending = false; } });
  t('E2E 利用者 → 聞かない・サーバーも読まない・LP 側は残る', [r.outcome, fetched, lpHasBook(lp), pending], ['not-migrated', 0, true, false]);
}

console.log('■ 修正1 — app 側の暗号化ゲスト（初回ロードの判定）');
t('暗号化ゲストなし → 従来どおり消す・聞かない', localEncDecision({ hasEnc: false, decrypted: null, encBundle: null, served: seeded() }), { removeEnc: true, prompt: false });
t('端末の鍵で読めた → 消す（従来の移行へ）', localEncDecision({ hasEnc: true, decrypted: guestBook(), encBundle: null, served: null }), { removeEnc: true, prompt: false });
t('読めない・新規 → 消さない・聞く', localEncDecision({ hasEnc: true, decrypted: null, encBundle: null, served: seeded() }), { removeEnc: false, prompt: true });
t('読めない・既存アカウント → 消さない・聞かない', localEncDecision({ hasEnc: true, decrypted: null, encBundle: null, served: existing() }), { removeEnc: false, prompt: false });
t('読めない・E2E 利用者 → 消さない・聞かない', localEncDecision({ hasEnc: true, decrypted: null, encBundle: { kdf: 'x' }, served: null }), { removeEnc: false, prompt: false });

console.log('■ 修正1 — パスフレーズで引き継ぐ（runLocalEncCarry）');
const local = async ({ decrypt, server = seeded(), opts = {} }) => {
  const sv = fakeServer(server, opts); let removed = false;
  const r = await runLocalEncCarry({ decrypt, encBundle: null, fetchServer: sv.fetchServer, importAll: sv.importAll, removeEnc: () => { removed = true; } });
  return { r, sv, removed };
};
{
  const { r, sv, removed } = await local({ decrypt: async () => open(await unlock(PASS, enc.bundle), enc.blob) });
  t('正しいパスフレーズ（実物）→ 取り込み・確認してから暗号文を消す', [r.outcome, sv.imports, removed, sv.seedSent], ['migrated', 1, true, false]);
}
{
  const { r, removed, sv } = await local({ decrypt: async () => open(await unlock('nope', enc.bundle), enc.blob) });
  t('パスフレーズ違い（実物）→ 消さない・取り込まない', [r.outcome, removed, sv.imports], ['wrong-passphrase', false, 0]);
}
t('一部しか保存されない → 消さない', await (async () => { const x = await local({ decrypt: async () => guestBook(), opts: { partial: true } }); return [x.r.outcome, x.removed]; })(), ['import-unverified', false]);
t('取り込みに失敗 → 消さない', await (async () => { const x = await local({ decrypt: async () => guestBook(), opts: { fails: true } }); return [x.r.outcome, x.removed]; })(), ['import-failed', false]);
t('読み直しに失敗 → 消さない', await (async () => { const x = await local({ decrypt: async () => guestBook(), opts: { fetchFails: true } }); return [x.r.outcome, x.removed]; })(), ['import-unverified', false]);
t('既存アカウント → 取り込まない（読めたので後始末する）', await (async () => { const x = await local({ decrypt: async () => guestBook(), server: existing() }); return [x.r.outcome, x.sv.imports, x.removed]; })(), ['not-migrated', 0, true]);
t('復号できたが帳簿として不正 → 消さない', await (async () => { const x = await local({ decrypt: async () => [1, 2] }); return [x.r.outcome, x.removed]; })(), ['invalid', false]);

console.log('■ 組み合わせ — 消えない・流し込まない・既定を送らない・二重に取り込まない');
{
  let cases = 0, lostWithoutLanding = 0, injected = 0, seed = 0, double = 0, clearedUnverified = 0;
  const kinds = ['plain', 'enc'];
  const servers = [['新規', seeded], ['既存', existing]];
  const serverOpts = [{}, { partial: true }, { fails: true }, { fetchFails: true }];
  const lpFaults = [{}, { readLost: true }, { clearLost: true }, { lpChanges: true }, { oldApp: true }];
  const passes = [PASS, 'wrong'];
  for (const kind of kinds) for (const [, sInit] of servers) for (const so of serverOpts) for (const lf of lpFaults) for (const pass of passes) for (const e2e of [null, { kdf: 'x' }]) {
    if (kind === 'plain' && pass !== PASS) continue;
    const lp = kind === 'plain' ? lpPlain() : lpEnc();
    const sv = fakeServer(sInit(), so);
    let pending = true;
    const run = (decryptEnc) => runGuestHandoff({ pending, hasLocalGuest: false, ask: lpAsk(lp, lf), encBundle: e2e, fetchServer: sv.fetchServer, importAll: sv.importAll, clearPending: () => { pending = false; }, decryptEnc });
    // ログイン直後（暗号化なら復号の手段なし）→ 暗号化ならパスフレーズを入れて → もう一度ログイン（同じ状態で2回目）
    const steps = [];
    steps.push(await run(undefined));
    if (kind === 'enc' && steps[0].outcome === 'needs-passphrase') steps.push(await run(fastDecrypt(pass)));
    steps.push(await run(kind === 'enc' ? fastDecrypt(pass) : undefined));
    cases++;
    const landed = sv.imports > 0 && !sv.injectedIntoExisting;
    if (!lpHasBook(lp) && !landed) lostWithoutLanding++;
    if (!lpHasBook(lp) && so.partial) clearedUnverified++;
    if (sv.injectedIntoExisting) injected++;
    if (sv.seedSent) seed++;
    if (sv.imports > 1) double++;
  }
  console.log(`  （${cases} 通り）`);
  t('サーバーに入ったと確認できていないのに LP 側の帳簿が消えた件数', lostWithoutLanding, 0);
  t('一部しか保存されなかったのに LP 側を消した件数', clearedUnverified, 0);
  t('既存アカウントへ流し込んだ件数', injected, 0);
  t('固定IDの既定データを送った件数', seed, 0);
  t('二重に取り込んだ件数', double, 0);
}
{
  // app 側の暗号化ゲスト: 初回ロードの判定 → 聞く → パスフレーズ、の全組み合わせで「読めていないのに消す」が無いこと
  let cases = 0, removedUnread = 0, removedUnlanded = 0, injected = 0;
  for (const keyHeld of [true, false]) for (const [, sInit] of [['新規', seeded], ['既存', existing]]) for (const e2e of [null, { kdf: 'x' }])
    for (const so of [{}, { partial: true }, { fails: true }, { fetchFails: true }]) for (const pass of [PASS, 'wrong']) {
      cases++;
      const sv = fakeServer(sInit(), so);
      const decrypted = keyHeld ? guestBook() : null;
      const d = localEncDecision({ hasEnc: true, decrypted, encBundle: e2e, served: e2e ? null : await sv.fetchServer() });
      if (d.removeEnc && !decrypted) removedUnread++;
      if (!d.prompt) continue;
      let removed = false;
      const r = await runLocalEncCarry({ decrypt: async () => { if (pass !== PASS) throw new Error('wrong'); return guestBook(); }, encBundle: e2e, fetchServer: sv.fetchServer, importAll: sv.importAll, removeEnc: () => { removed = true; } });
      if (removed && pass !== PASS) removedUnread++;
      if (removed && r.outcome === 'migrated' && (so.partial || so.fetchFails)) removedUnlanded++;
      if (removed && r.outcome !== 'migrated' && r.outcome !== 'not-migrated') removedUnlanded++;
      if (sv.injectedIntoExisting) injected++;
    }
  console.log(`  （app 側 ${cases} 通り）`);
  t('読めていないのに暗号文を消した件数', removedUnread, 0);
  t('サーバーに入ったと確認できていないのに暗号文を消した件数', removedUnlanded, 0);
  t('既存アカウントへ流し込んだ件数', injected, 0);
}

console.log(ng === 0 ? '\n全て期待どおり' : `\n${ng}件が期待と異なる`);
process.exit(ng ? 1 : 0);
