// node src/utils/widgetSnapshot.check.mjs
import assert from 'node:assert/strict';
import { MASK, overText, widgetSnapshot } from './widgetSnapshot.js';

const now = new Date(2026, 10, 15, 21, 0); // 2026-11-15 21:00
const acc = (id, name, type) => ({ id, name, type });
const accounts = [
  acc('cash', '現金', 'asset'), acc('bank', '普通預金', 'asset'), acc('card', 'カード', 'liability'), acc('sal', '給与', 'income'),
  acc('food', '食費', 'expense'), acc('hob', '趣味', 'expense'), acc('soc', '交際費', 'expense'), acc('day', '日用品', 'expense'),
];
const j = (date, dr, cr, amount, createdAt) => ({ date, createdAt, lines: [{ accountId: dr, side: 'dr', amount }, { accountId: cr, side: 'cr', amount }] });

// 何も無い
let s = widgetSnapshot({ budgets: [], accounts, journals: [] }, now);
assert.equal(s.day, '2026-11-15');
assert.equal(s.ym, 202611);
assert.deepEqual(s.budget, { has: false });
assert.equal(s.netWorth.has, false);
assert.equal(s.netWorth.value, '¥0');
assert.equal(s.netWorth.deltaSign, 0);
assert.deepEqual(s.quick, { todayCount: 0, lastTime: '', days: [], streak: 0 });

// 通常
const journals = [
  j('2026-09-25', 'bank', 'sal', 300000),
  j('2026-10-25', 'bank', 'sal', 300000),
  j('2026-10-31', 'food', 'cash', 99999), // 先月は数えない
  j('2026-11-01', 'food', 'cash', 26000),
  j('2026-11-10', 'soc', 'card', 9800),
  j('2026-11-02', 'day', 'cash', 5200),
  j('2026-11-15', 'hob', 'cash', 17000, new Date(2026, 10, 15, 12, 48).toISOString()),
  j('2026-11-15', 'food', 'cash', 1000, new Date(2026, 10, 15, 9, 5).toISOString()),
  j('2026-11-20', 'food', 'cash', 99999), // 先日付は数えない
];
const budgets = [{ accountId: 'hob', amount: 35000 }, { accountId: 'food', amount: 40000 }, { accountId: 'soc', amount: 15000 }, { accountId: 'day', amount: 10000 }];
s = widgetSnapshot({ budgets, accounts, journals }, now);
assert.equal(s.budget.has, true);
assert.equal(s.budget.over, false);
assert.equal(s.budget.remaining, '¥41,000'); // 100,000 − (27,000+17,000+9,800+5,200)
assert.equal(s.budget.remainingRate, 41);
assert.equal(s.budget.overText, '');
// 消化率の高い順に4件まで（食費 67.5% → 68、交際費 65%、日用品 52%、趣味 49%）
assert.deepEqual(s.budget.rows.map((r) => [r.name, r.rate, r.over]), [['食費', 68, false], ['交際費', 65, false], ['日用品', 52, false], ['趣味', 49, false]]);
// 今日は2件、最後の記帳は 12:48
assert.deepEqual(s.quick, { todayCount: 2, lastTime: '12:48', days: [1, 2, 10, 15], streak: 1 });
// 支出の内訳: 今月の上位3費目（先日付は入れない）
assert.equal(s.spend.total, `¥${(27000 + 17000 + 9800 + 5200).toLocaleString('ja-JP')}`);
assert.deepEqual(s.spend.top.map((x) => [x.name, x.text]), [['食費', '¥27,000'], ['趣味', '¥17,000'], ['交際費', '¥9,800']]);
// 純資産の内訳: 現金・預金と負債（0 の区分は出さない）
assert.deepEqual(s.netWorth.parts.map((p) => p.label), ['現金・預金', '負債']);
assert.equal(s.netWorth.parts[1].text, '−¥9,800');
// タグが無ければ目的別は出さない
assert.equal(s.purposes.has, false);
// 純資産 = 資産 − 負債。先日付は入れない
const net = 600000 - 99999 - 26000 - 5200 - 17000 - 1000 - 9800;
assert.equal(s.netWorth.value, `¥${net.toLocaleString('ja-JP')}`);
assert.equal(s.netWorth.history.length, 6);
assert.equal(s.netWorth.history[5], net);
assert.equal(s.netWorth.delta, `−¥${(600000 - 99999 - net).toLocaleString('ja-JP')}`); // 10月末からの増減
assert.equal(s.netWorth.deltaSign, -1);
assert.equal(s.netWorth.monthly, `−¥${(26000 + 9800 + 5200 + 17000 + 1000).toLocaleString('ja-JP')}`);
assert.equal(s.netWorth.monthlySign, -1);

// 超過: 超過した費目が先頭。全体も超えたら over
s = widgetSnapshot({ budgets, accounts, journals: [...journals, j('2026-11-03', 'soc', 'cash', 20000), j('2026-11-03', 'day', 'cash', 6000), j('2026-11-03', 'hob', 'cash', 60000)] }, now);
assert.equal(s.budget.over, true);
assert.equal(s.budget.remaining, '¥45,000'); // 145,000 − 100,000
assert.equal(s.budget.remainingRate, 0);
assert.deepEqual(s.budget.rows.map((r) => r.name), ['趣味', '交際費', '日用品', '食費']); // 220%・199%・112%・68%
assert.deepEqual(s.budget.rows.map((r) => r.over), [true, true, true, false]);
assert.equal(s.budget.overText, '趣味・交際費ほか1件が予算超過');

// 同率なら予算の大きい順
s = widgetSnapshot({ budgets: [{ accountId: 'soc', amount: 10000 }, { accountId: 'day', amount: 20000 }], accounts, journals: [j('2026-11-03', 'soc', 'cash', 5000), j('2026-11-03', 'day', 'cash', 10000)] }, now);
assert.deepEqual(s.budget.rows.map((r) => r.name), ['日用品', '交際費']);

// 金額を隠す: 金額は伏せ、割合と件数は出す
s = widgetSnapshot({ budgets, accounts, journals, hidden: true }, now);
assert.equal(s.budget.remaining, MASK);
assert.equal(s.netWorth.value, MASK);
assert.equal(s.netWorth.delta, MASK);
assert.equal(s.netWorth.monthly, MASK);
assert.equal(s.budget.remainingRate, 41);
assert.equal(s.quick.todayCount, 2);
assert.equal(s.spend.top[0].text, MASK);
assert.equal(s.netWorth.parts[0].text, MASK);

// 目的別のお金: タグごとに口座をまたいで足し、配分していない額は未配分
s = widgetSnapshot({
  budgets: [], accounts, journals: [j('2026-11-01', 'bank', 'sal', 100000)],
  tags: [{ id: 't1', name: '旅行', color: '#81b29a' }, { id: 't2', name: '教育', color: '#e07a5f' }],
  allocs: [{ accountId: 'bank', tagId: 't1', amount: 30000 }, { accountId: 'bank', tagId: 't2', amount: 50000 }],
}, now);
assert.equal(s.purposes.has, true);
assert.deepEqual(s.purposes.items.map((x) => [x.name, x.text]), [['教育', '¥50,000'], ['旅行', '¥30,000']]);
assert.equal(s.purposes.free.text, '¥20,000');

assert.equal(overText(['通信費', '食費']), '通信費・食費が予算超過');
assert.equal(overText([]), '');

console.log('widgetSnapshot: ok');
