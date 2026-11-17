// 架空の暗号化ゲストを、開いたホストの localStorage に書く（lab 専用）。実物の cryptoStore.js・dekStore.js を使う。
//   ?keep=1 … 端末（IndexedDB の kk4_guest）に鍵も保持する / ?keep=0 … 保持しない / ?dropkey=1 … 保持した鍵だけ消す
import { enableEncryption, hasEncryption } from '/cryptoStore.js';
import { saveDek, clearDek, loadDek } from '/dekStore.js';
import { DEFAULT_ACCOUNTS, DEFAULT_PRESETS } from '/guestMigration.js';

const PASS = 'lab-pass-123';
const q = new URLSearchParams(location.search);
const out = document.getElementById('result');
let note = '';
if (q.has('keep')) {
  const book = {
    accounts: [...DEFAULT_ACCOUNTS, { id: 'labenc1', code: '1020', name: '架空の暗号化口座', type: 'asset', sys: 0 }],
    presets: DEFAULT_PRESETS,
    journals: [1, 2, 3].map((n) => ({ id: `labencj${n}`, date: `2026-11-0${n}`, desc: `架空の暗号化仕訳${n}`, lines: [{ accountId: 'e01', side: 'dr', amount: 100 * n }, { accountId: 'labenc1', side: 'cr', amount: 100 * n }] })),
    tags: [], allocs: [], wallets: [], budgets: [], recurring: [], rules: [],
  };
  const { dek } = await enableEncryption('kk4_guest', PASS, book);
  localStorage.setItem('kk_guest', '1');
  if (q.get('keep') === '1') await saveDek('kk4_guest', dek); else await clearDek('kk4_guest');
  note = `暗号化ゲストを作りました（パスフレーズ ${PASS}・鍵の保持 ${q.get('keep') === '1' ? 'あり' : 'なし'}）`;
}
if (q.has('dropkey')) { await clearDek('kk4_guest'); note = '端末に保持した鍵を消しました'; }
if ([...q.keys()].length) history.replaceState({}, '', location.pathname);
out.textContent = JSON.stringify({
  host: location.host, note,
  暗号化ゲストあり: hasEncryption('kk4_guest'),
  平文のゲスト帳簿: localStorage.getItem('kk4_guest') !== null,
  端末の鍵あり: !!(await loadDek('kk4_guest')),
}, null, 2);
