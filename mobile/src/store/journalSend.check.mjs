// 合わない仕訳1件で同期が止まり続けないことの確認。 node src/store/journalSend.check.mjs
import { journalToSend, unbalanced } from './journalSend.js';

let ng = 0;
const check = (name, ok) => { console.log((ok ? '  ok   ' : '  NG   ') + name); if (!ok) ng++; };

const bad = { id: 'j1', date: '2026-12-08', desc: '給与', lines: [
  { accountId: 'a', side: 'dr', amount: 130000 },
  { accountId: 'b', side: 'cr', amount: 130000 }, { accountId: 'c', side: 'cr', amount: 2234 }] };
const fixed = { ...bad, lines: bad.lines.slice(0, 2) };

check('合わない仕訳は、日付と摘要の入った文を返す', /2026-12-08「給与」/.test(unbalanced(bad) || ''));
check('合っている仕訳は null', unbalanced(fixed) === null);
check('端末で直した仕訳は、直した中身を送る', journalToSend(bad, new Map([['j1', fixed]])) === fixed);
check('端末で消した仕訳は送らない', journalToSend(bad, new Map()) === null);
check('1円未満の誤差は合っている扱い（サーバーと同じ 0.01）', unbalanced({ lines: [
  { side: 'dr', amount: 0.1 + 0.2 }, { side: 'cr', amount: 0.3 }] }) === null);

if (ng) { console.log(`\nNG ${ng} 件`); process.exit(1); }
console.log('\nすべて ok');
