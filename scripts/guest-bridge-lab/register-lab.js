// 登録まわりの修正を、実物の関数と偽の API で試す（app 役で開く）。DataContext の初回ロードと
// パスフレーズ入力（GuestCarryUnlock）がしていることを、そのままの順で呼ぶ。
import { runGuestHandoff, openGuestBridge, localEncDecision, runLocalEncCarry } from '/guestHandoff.js';
import { DEFAULT_ACCOUNTS, DEFAULT_PRESETS, planGuestMigration } from '/guestMigration.js';
import { hasEncryption, loadEncrypted, unlockLocal } from '/cryptoStore.js';
import { unlock, open } from '/crypto.js';
import { loadDek } from '/dekStore.js';
import { mergeCarriedSettings } from '/guestMove.js';
import { CARRIED_SETTING_KEYS } from '/guestBridge.js';

const q = new URLSearchParams(location.search);
const kase = q.get('case') || 'local';
const mode = q.get('mode') || 'normal';
const port = location.port;
const out = document.getElementById('result');
const show = (title, detail) => { document.title = title; out.textContent = JSON.stringify({ case: kase, mode, title, ...detail }, null, 2); };

// 偽の API（新規アカウント）。partial なら各コレクションの最初の1件だけ保存して成功を返す
const server = {
  accounts: DEFAULT_ACCOUNTS.map((a) => ({ ...a })), presets: DEFAULT_PRESETS.map((p) => ({ ...p })),
  journals: [], tags: [], wallets: [], budgets: [], recurring: [], rules: [], allocs: [],
};
let imports = 0;
const fetchServer = async () => JSON.parse(JSON.stringify(server));
const importAll = async (p) => {
  imports++;
  for (const [c, xs] of Object.entries(p)) if (Array.isArray(xs)) server[c] = [...server[c], ...(mode === 'partial' ? xs.slice(0, 1) : xs)];
};
const summary = () => ({ 取り込み回数: imports, サーバーの仕訳: server.journals.map((j) => j.id), サーバーの追加科目: server.accounts.filter((a) => !a.sys).map((a) => a.id) });

// LP 側のブリッジ（実物の /app/guest-bridge.html）。lpchange なら clear の直前に LP 側の帳簿を書き換える
const bridge = openGuestBridge(`http://kk.localhost:${port}/app/guest-bridge.html`);
const mutateLp = () => new Promise((resolve) => {
  const f = document.createElement('iframe');
  f.style.display = 'none';
  f.src = `http://kk.localhost:${port}/lp-mutate.html`;
  const onMsg = (e) => { if (e.origin === `http://kk.localhost:${port}` && e.data?.kk === 'lp-mutate') { window.removeEventListener('message', onMsg); f.remove(); resolve(); } };
  window.addEventListener('message', onMsg);
  setTimeout(() => { window.removeEventListener('message', onMsg); f.remove(); resolve(); }, 3000);
  document.body.appendChild(f);
});
const ask = async (op, fp) => { if (op === 'clear' && mode === 'lpchange') await mutateLp(); return bridge.ask(op, fp); };
let pending = true;
// 本番の DataContext は applyCarriedSettings(s, 'move')（= mergeCarriedSettings(localStorage, s, 'move') ＋テーマの反映）を渡す。
// lab では同じ mergeCarriedSettings で app 役の localStorage に書き、受け取った中身を控えておく
let settingsWritten = null;
const writeSettings = (s) => { settingsWritten = s; mergeCarriedSettings(localStorage, s, 'move'); };
const handoff = (decryptEnc) => runGuestHandoff({ pending, hasLocalGuest: false, ask, encBundle: null, fetchServer, importAll, clearPending: () => { pending = false; }, decryptEnc, writeSettings });
// 設定の確認に使うキー（LP 側は seed.html?settings=1 で書く）。app 役の既存の値と混ざらないよう先に消す
const WANT_SETTINGS = { kk_onboarded: '1', kk_theme: 'dark', kk_noanalytics: '1' };
const DECOYS = { kk_oauth: 'DECOY-kk_oauth', kk4: 'DECOY-kk4', 'CognitoIdentityServiceProvider.x': 'DECOY-cognito' };
if (kase === 'lp') {
  for (const k of CARRIED_SETTING_KEYS) localStorage.removeItem(k);
  for (const [k, v] of Object.entries(DECOYS)) if (localStorage.getItem(k) === v) localStorage.removeItem(k);
}

/** パスフレーズの入力を待つ。submit(pass) → 結果の名前。wrong-passphrase なら何度でも */
const askPassphrase = (submit) => new Promise((resolve) => {
  const form = document.getElementById('pass');
  form.hidden = false;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const r = await submit(document.getElementById('pw').value);
    if (r.outcome === 'wrong-passphrase') { document.getElementById('err').textContent = 'パスフレーズが違います（何度でもやり直せる）'; return; }
    form.hidden = true;
    resolve(r);
  };
});

if (kase === 'local') {
  if (!hasEncryption('kk4_guest')) show('FAIL: このホストに暗号化ゲストがありません', { 手順: 'enc-seed.html で作る' });
  else {
    // 初回ロード: 端末に保持したゲストの鍵で試す
    const k = await loadDek('kk4_guest');
    let g = null;
    if (k) { try { g = await loadEncrypted('kk4_guest', k); } catch {} }
    const removeEnc = () => { localStorage.removeItem('kk4_guest__enc'); localStorage.removeItem('kk4_guest__encmeta'); };
    const d = localEncDecision({ hasEnc: true, decrypted: g, encBundle: null, served: await fetchServer() });
    if (g) {
      const plan = await planGuestMigration({ guest: g, encBundle: null, fetchServer });
      if (plan.migrate) await importAll(plan.payload);
      if (d.removeEnc) removeEnc();
      show(server.journals.length ? 'PASS: 端末の鍵で読めた → 移行された' : 'FAIL', { ...summary(), 暗号文が残っている: hasEncryption('kk4_guest') });
    } else {
      show('鍵なし: 暗号文は消えていない。パスフレーズを入れてください', { 暗号文が残っている: hasEncryption('kk4_guest'), 聞く: d.prompt });
      const r = await askPassphrase((pass) => runLocalEncCarry({
        decrypt: async () => loadEncrypted('kk4_guest', await unlockLocal('kk4_guest', pass)), encBundle: null, fetchServer, importAll, removeEnc,
      }));
      show(r.outcome === 'migrated' && !hasEncryption('kk4_guest') ? 'PASS: パスフレーズで移行された' : `FAIL: ${r.outcome}`, { outcome: r.outcome, ...summary(), 暗号文が残っている: hasEncryption('kk4_guest') });
    }
  }
} else {
  let r = await handoff();
  if (r.outcome === 'needs-passphrase') {
    show('暗号化ゲスト: パスフレーズを入れてください（LP 側の帳簿はまだ残っている）', summary());
    r = await askPassphrase((pass) => handoff(async (v) => open(await unlock(pass, JSON.parse(v.kk4_guest__encmeta)), v.kk4_guest__enc)));
  }
  const after = await bridge.ask('read');
  const lpLeft = !!after && Object.keys(after.values).length > 0;
  const want = { normal: ['migrated', false], lpchange: ['migrated-lp-kept', true], partial: ['import-unverified', true] }[mode];
  // 設定の確認
  const appSettings = Object.fromEntries(Object.keys(WANT_SETTINGS).map((k) => [k, localStorage.getItem(k)]));
  const lpSettings = (after && after.settings) || {};
  const checks = mode === 'partial'
    ? { 設定が書かれていない: settingsWritten === null && Object.values(appSettings).every((v) => v === null) }
    : { 許可リストのキーが届いた: Object.entries(WANT_SETTINGS).every(([k, v]) => appSettings[k] === v) };
  checks.おとりが届いていない = Object.entries(DECOYS).every(([k, v]) => localStorage.getItem(k) !== v)
    && !Object.keys(settingsWritten || {}).some((k) => k in DECOYS);
  checks.LP側に設定が残っている = Object.entries(WANT_SETTINGS).every(([k, v]) => lpSettings[k] === v);
  const settingsOk = Object.values(checks).every(Boolean);
  const bookOk = r.outcome === want[0] && lpLeft === want[1];
  show(bookOk && settingsOk ? 'PASS' : `FAIL: ${r.outcome}・LP 側に残っている=${lpLeft}・設定=${settingsOk ? 'ok' : 'NG'}`, {
    outcome: r.outcome, 期待: want, LP側に帳簿が残っている: lpLeft, LPに残るキー: after && Object.keys(after.values),
    設定の確認: checks, 受け取った設定: settingsWritten, app側の設定: appSettings, LP側の設定: lpSettings,
    手順: Object.values(checks).every(Boolean) ? undefined : 'LP 側の設定は http://kk.localhost:' + port + '/seed.html?settings=1 で書く',
    ...summary(),
  });
}
