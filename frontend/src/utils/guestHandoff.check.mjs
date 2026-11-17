/**
 * LP ゲスト → 登録アカウントの受け取り手順のチェック。
 *   node src/utils/guestHandoff.check.mjs
 *
 * 2026-08 の障害（既存アカウントへゲストの既定データを流し込んだ）と同じ箇所に入る手順。要件は次のとおり。
 *   1. 新規アカウントのときだけ取り込む。固定IDの既定データは送らない
 *   2. LP 側の帳簿を消す（clear）のは、取り込みが成功したあとだけ
 *   3. ブリッジが応答しなくても、通常の読み込みは止めない（印を残して次回に回す）
 */
import { runGuestHandoff } from './guestHandoff.js';
import { DEFAULT_ACCOUNTS, DEFAULT_PRESETS } from './guestMigration.js';

let ng = 0;
const t = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) ng++;
  console.log(`${ok ? '  ok  ' : '  NG  '}${name}  → ${JSON.stringify(got)}（期待 ${JSON.stringify(want)}）`);
};

/** 新規登録直後のサーバー状態 */
const seeded = () => ({
  accounts: DEFAULT_ACCOUNTS.map((a) => ({ ...a })), presets: DEFAULT_PRESETS.map((p) => ({ ...p })),
  journals: [], tags: [], wallets: [], budgets: [], recurring: [], rules: [], allocs: [],
});
const existing = () => { const d = seeded(); d.journals = [{ id: 'jx' }]; return d; };
/** LP 側のゲスト帳簿。既定科目・プリセットを含む（ゲスト画面を開くと必ず入る） */
const lpBook = () => ({ ...seeded(), accounts: [...seeded().accounts, { id: 'm8k2ab', code: '1010', name: '架空銀行', sys: 0 }], journals: [{ id: 'j1', date: '2026-11-01', lines: [] }] });

/**
 * 依存のスタブ一式。呼ばれた順を log に残す。
 * reply: read への返信（values）。null なら応答なし
 */
const deps = ({ reply = { kk4_guest: JSON.stringify(lpBook()) }, server = seeded(), importFails = false, pending = true, hasLocalGuest = false, encBundle = null, clearReply = { cleared: true }, settings, writeSettings } = {}) => {
  const log = [];
  const d = {
    log, imported: null, pendingLeft: pending,
    pending, hasLocalGuest, encBundle,
    ask: async (op, fp) => { log.push(`ask:${op}`); if (op === 'clear') d.clearFp = fp; if (op === 'read') return reply ? { values: reply, ...(settings === undefined ? {} : { settings }) } : null; return clearReply; },
    ...(writeSettings ? { writeSettings: (s) => { log.push('settings'); return writeSettings(s); } } : {}),
    fetchServer: async () => { log.push('fetch'); return server; },
    // 取り込みはサーバーの内容に足す（取り込み後の読み直しで、入ったことを確かめられるように）
    importAll: async (p) => { log.push('import'); if (importFails) throw new Error('500'); d.imported = p; for (const [c, xs] of Object.entries(p)) if (Array.isArray(xs)) server[c] = [...(server[c] || []), ...xs]; log.push('import-ok'); },
    clearPending: () => { log.push('clearPending'); d.pendingLeft = false; },
  };
  return d;
};
const run = async (o) => { const d = deps(o); const r = await runGuestHandoff(d); return { r, d }; };

console.log('■ ブリッジを呼ばない場合');
{
  const { r, d } = await run({ pending: false });
  t('印なし → 何もしない', [r.outcome, d.log], ['no-pending', []]);
}
{
  const { r, d } = await run({ hasLocalGuest: true });
  t('自ホストに帳簿あり → 従来の移行に任せる（ブリッジを呼ばない）', [r.outcome, d.log, d.pendingLeft], ['local-guest', [], true]);
}

console.log('■ 新規アカウント → 取り込んでから clear');
{
  const { r, d } = await run();
  t('結果', r.outcome, 'migrated');
  t('順序 read → 判定 → 取り込み → 読み直して確認 → 印を消す → clear', d.log, ['ask:read', 'fetch', 'import', 'import-ok', 'fetch', 'clearPending', 'ask:clear']);
  t('clear には read の内容の指紋を付ける', /^[0-9a-f]{64}$/.test(d.clearFp), true);
  t('送るのは追加科目だけ（固定IDを含まない）', d.imported.accounts.map((a) => a.id), ['m8k2ab']);
  t('既定プリセットも送らない', d.imported.presets.length, 0);
  t('仕訳は送る', d.imported.journals.length, 1);
  t('確認のために読み直した内容を返す（初期表示に使い回す）', r.served.journals.map((j) => j.id), ['j1']);
}
{
  const { r, d } = await run({ clearReply: null });
  t('clear に応答なし → 印は消す（二重取り込みを防ぐ）・LP 側に残る扱い', [r.outcome, d.pendingLeft], ['migrated-lp-kept', false]);
}

console.log('■ 取り込み失敗 → clear しない・印を残す');
{
  const { r, d } = await run({ importFails: true });
  t('結果', r.outcome, 'import-failed');
  t('clear を頼まない', d.log.includes('ask:clear'), false);
  t('印は残る', d.pendingLeft, true);
}

console.log('■ 移行しない判定 → clear しない・印だけ消す');
{
  const { r, d } = await run({ server: existing() });
  t('既存アカウント', [r.outcome, d.log], ['not-migrated', ['ask:read', 'fetch', 'clearPending']]);
  t('  取得済みの内容を返す', r.served !== null, true);
}
{
  const { r, d } = await run({ encBundle: { kdf: 'x' } });
  t('E2E 利用者', [r.outcome, d.log], ['not-migrated', ['ask:read', 'clearPending']]);
}
{
  const { r, d } = await run({ reply: { kk4_guest: JSON.stringify(seeded()) } });
  t('LP 側は既定データだけ（中身が空）', [r.outcome, d.log.includes('import'), d.log.includes('ask:clear')], ['not-migrated', false, false]);
}
{
  const { r, d } = await run({ reply: {} });
  t('LP 側に帳簿が無い', [r.outcome, d.log], ['not-migrated', ['ask:read', 'clearPending']]);
}

console.log('■ ブリッジの失敗・暗号化・不正な帳簿');
{
  const { r, d } = await run({ reply: null });
  t('応答なし → 何もせず通常の読み込みへ・印を残す', [r.outcome, d.log, d.pendingLeft, r.served], ['no-reply', ['ask:read'], true, null]);
}
{
  const { r, d } = await run({ reply: { kk4_guest__enc: 'ENC', kk4_guest__encmeta: 'META' } });
  t('暗号化ゲスト（復号の手段なし）→ パスフレーズを聞く・clear しない・印を残す', [r.outcome, d.log, d.pendingLeft], ['needs-passphrase', ['ask:read', 'fetch'], true]);
}
for (const [name, raw] of [['JSON でない', '{x'], ['配列', '[]'], ['null', 'null']]) {
  const { r, d } = await run({ reply: { kk4_guest: raw } });
  t(`不正な帳簿（${name}）→ 取り込まない・clear しない`, [r.outcome, d.log], ['invalid', ['ask:read', 'clearPending']]);
}
{
  const { d } = await run({ reply: { kk4_guest: '{"__proto__":{"polluted":1},"journals":[{"id":"j1","constructor":{"prototype":{"polluted":1}}}]}' } });
  t('汚染を狙った帳簿でも汚染されない', [({}).polluted, d.imported?.journals], [undefined, [{ id: 'j1' }]]);
}

console.log('■ 組み合わせ全通り — clear は必ず取り込み成功のあと・固定IDは送らない');
{
  const replies = [null, {}, { kk4_guest: JSON.stringify(lpBook()) }, { kk4_guest: JSON.stringify(seeded()) }, { kk4_guest: '{x' }, { kk4_guest__enc: 'E' }, { kk4_guest: JSON.stringify(lpBook()), kk4_guest__enc: 'E' }];
  let cases = 0, badOrder = 0, seedSent = 0, migratedNotCleared = 0;
  for (const pending of [true, false]) for (const hasLocalGuest of [true, false]) for (const reply of replies)
    for (const server of [seeded(), existing()]) for (const importFails of [false, true]) for (const encBundle of [null, { kdf: 'x' }]) {
      const { r, d } = await run({ pending, hasLocalGuest, reply, server, importFails, encBundle });
      cases++;
      const c = d.log.indexOf('ask:clear');
      if (c !== -1 && (d.log.indexOf('import-ok') === -1 || d.log.indexOf('import-ok') > c)) badOrder++;
      if (d.imported && (d.imported.accounts || []).some((a) => /^[a-e]\d\d$/.test(a.id))) seedSent++;
      if (d.imported && d.imported.presets?.some((p) => /^pd\d$/.test(p.id))) seedSent++;
      if (r.outcome === 'migrated' && c === -1) migratedNotCleared++;
    }
  t('検査した組み合わせ', cases, 2 * 2 * 7 * 2 * 2 * 2);
  t('clear が取り込み成功より前（または失敗時）に呼ばれた件数', badOrder, 0);
  t('固定IDの既定データを送った件数', seedSent, 0);
  t('取り込んだのに clear を頼まなかった件数', migratedNotCleared, 0);
}

console.log('■ 設定（初回の案内を見終えた記録など）も運ぶ');
{
  let got = null;
  const { r, d } = await run({ settings: { kk_onboarded: '1', kk_theme: 'dark', kk_oauth: 'SECRET', 'CognitoIdentityServiceProvider.x.idToken': 'TOKEN', kk4: '{}' }, writeSettings: (s) => { got = s; } });
  t('受け渡しが済んだら設定を書く（importLanded の後・clear の順序は変えない）', [r.outcome, d.log], ['migrated', ['ask:read', 'fetch', 'import', 'import-ok', 'fetch', 'clearPending', 'settings', 'ask:clear']]);
  t('運ぶのは許可リストの設定だけ（kk_oauth・Cognito・kk4 は運ばない）', Object.keys(got).sort(), ['kk_onboarded', 'kk_theme']);
}
for (const [name, o] of [['取り込み失敗', { importFails: true }], ['既存アカウント', { server: existing() }], ['不正な帳簿', { reply: { kk4_guest: '{x' } }], ['応答なし', { reply: null }]]) {
  let called = false;
  await run({ ...o, settings: { kk_onboarded: '1' }, writeSettings: () => { called = true; } });
  t(`${name} → 設定を書かない`, called, false);
}
{
  let called = false;
  // 読み直しが空（入ったと確かめられない）
  const r2 = await runGuestHandoff({ ...deps({ settings: { kk_onboarded: '1' } }), fetchServer: (() => { let n = 0; return async () => (n++ ? null : seeded()); })(), writeSettings: () => { called = true; } });
  t('入ったと確かめられない → 設定を書かない', [r2.outcome, called], ['import-unverified', false]);
}
for (const [name, settings] of [['壊れた設定（文字列）', 'x'], ['壊れた設定（配列）', ['kk_onboarded']], ['値が文字列でない', { kk_onboarded: 1 }], ['null', null]]) {
  let got = null;
  const { r } = await run({ settings, writeSettings: (s) => { got = s; } });
  t(`${name} → 帳簿は届く・書くものは無い`, [r.outcome, Object.keys(got || {}).length], ['migrated', 0]);
}
{
  const { r } = await run({ settings: { kk_onboarded: '1' }, writeSettings: () => { throw new Error('Quota'); } });
  t('設定の書き込みが失敗しても帳簿の受け渡しは完了', r.outcome, 'migrated');
}
{
  let got = null;
  const { r } = await run({ writeSettings: (s) => { got = s; } });
  t('古い LP（settings を返さない）→ 帳簿は届く・書くものは無い', [r.outcome, got], ['migrated', {}]);
  const { r: r3 } = await run({ settings: { kk_onboarded: '1' } });
  t('writeSettings を渡さない呼び出し元も従来どおり', r3.outcome, 'migrated');
}

console.log(ng === 0 ? '\n全て期待どおり' : `\n${ng}件が期待と異なる`);
process.exit(ng ? 1 : 0);
