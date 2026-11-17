// 登録側（app 側の代役）。実物の guestHandoff.js と、ゲスト専用ビルドの実物のブリッジ
// （kk.localhost/app/guest-bridge.html）を使い、API だけメモリ上の偽物にして受け取りを試す。
// ?case=new（新規）/ existing（既存）/ importfail（取り込み失敗）
import { runGuestHandoff, openGuestBridge } from '/guestHandoff.js';
import { DEFAULT_ACCOUNTS, DEFAULT_PRESETS } from '/guestMigration.js';

const kase = new URLSearchParams(location.search).get('case') || 'new';
const bridgeUrl = `http://kk.localhost:${location.port}/app/guest-bridge.html`;

const seeded = () => ({
  accounts: DEFAULT_ACCOUNTS.map((a) => ({ ...a })), presets: DEFAULT_PRESETS.map((p) => ({ ...p })),
  journals: [], tags: [], wallets: [], budgets: [], recurring: [], rules: [], allocs: [],
});
const server = kase === 'existing' ? { ...seeded(), journals: [{ id: 'lab-existing' }] } : seeded();
let imported = null;
let pending = true;

const show = (title, detail) => {
  document.title = title;
  document.getElementById('result').textContent = JSON.stringify({ case: kase, title, ...detail }, null, 2);
};

(async () => {
  const bridge = openGuestBridge(bridgeUrl);
  const r = await runGuestHandoff({
    pending: true, hasLocalGuest: false, ask: bridge.ask, encBundle: null,
    fetchServer: async () => server,
    importAll: async (p) => { if (kase === 'importfail') throw new Error('偽の 500'); imported = p; },
    clearPending: () => { pending = false; },
  });
  // 受け取りのあと、LP 側に帳簿が残っているかを見る（clear されたかの確認）
  const after = await bridge.ask('read');
  bridge.close();

  const left = !!after && 'kk4_guest' in after.values;
  const want = {
    new: { outcome: 'migrated', pending: false, left: false },
    existing: { outcome: 'not-migrated', pending: false, left: true },
    importfail: { outcome: 'import-failed', pending: true, left: true },
  }[kase];
  const checks = {
    結果: r.outcome === want.outcome,
    印: pending === want.pending,
    LP側の帳簿: after !== null && left === want.left,
    固定IDを送らない: !imported || !imported.accounts.some((a) => /^[a-e]\d\d$/.test(a.id)),
    おとりを含まない: !JSON.stringify(imported ?? {}).includes('DECOY-'),
    取り込んだ: kase === 'new' ? !!imported?.journals?.length : imported === null,
  };
  const failed = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
  show(failed.length ? `FAIL: ${failed.join(', ')}` : 'PASS', {
    checks, outcome: r.outcome, want, pendingLeft: pending, lpGuestLeft: left,
    importedJournals: imported?.journals?.length ?? null, importedAccounts: imported?.accounts?.map((a) => a.id) ?? null,
  });
})();
