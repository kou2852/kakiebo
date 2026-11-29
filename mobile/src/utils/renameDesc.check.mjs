// node src/utils/renameDesc.check.mjs
import assert from 'node:assert/strict';
import { renamedJournals } from './renameDesc.js';

const L = (accountId) => [{ accountId, side: 'cr', amount: 100 }, { accountId: 'x', side: 'dr', amount: 100 }];
const js = [
  { id: 1, desc: 'クレカ返済: 楽天カード (10月締め分)', lines: L('c1') },
  { id: 2, desc: '開始残高（楽天カード）', lines: L('c1') },
  { id: 3, desc: '残高の調整（楽天カード）', lines: L('c1') },
  { id: 4, desc: '残高合わせ（楽天カード）', lines: L('c1') },
  { id: 5, desc: '残高調整: 楽天カード', lines: L('c1') },
  { id: 6, desc: '評価替え: 楽天カード', lines: L('c1') },
  { id: 7, desc: '楽天カードで買い物', lines: L('c1') }, // 手で書いた摘要
  { id: 8, desc: '開始残高（楽天カード）', lines: L('c2') }, // 別の科目
  { id: 9, desc: 'クレカ返済: 楽天カードゴールド (10月締め分)', lines: L('c1') }, // 名前の前方一致だけ
  { id: 10, desc: '開始残高（楽天カード） メモ', lines: L('c1') },
];

const r = renamedJournals(js, 'c1', '楽天カード', '楽天カード（家族）');
assert.deepEqual(r.map((j) => j.id), [1, 2, 3, 4, 5, 6]);
assert.equal(r[0].desc, 'クレカ返済: 楽天カード（家族） (10月締め分)');
assert.equal(r[1].desc, '開始残高（楽天カード（家族））');
assert.equal(r[4].desc, '残高調整: 楽天カード（家族）');
assert.equal(r[0].lines, js[0].lines);

// 記号を含む名前
const r2 = renamedJournals([{ id: 1, desc: '開始残高（A+B (旧)）', lines: L('a') }], 'a', 'A+B (旧)', 'AB');
assert.equal(r2[0].desc, '開始残高（AB）');

// 同じ名前・空の名前は何もしない
assert.deepEqual(renamedJournals(js, 'c1', '楽天カード', '楽天カード'), []);
assert.deepEqual(renamedJournals(js, 'c1', '楽天カード', ' '), []);
assert.deepEqual(renamedJournals(js, 'c1', '', 'x'), []);

console.log('renameDesc: ok');
