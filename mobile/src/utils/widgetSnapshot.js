// ホーム画面のウィジェット4種類（残額フォーカス・純資産サマリー・記帳ショートカット・予算ミニ一覧）に渡す中身。
// ウィジェットは計算しない（帳簿も読まない）ので、表示する値と文字はここで作り切る。
// 計算は画面と同じ関数を使う（純資産 = balanceSheet、推移 = netWorthTrend、収支・予算 = calcBalances）。
//
// ・期間はホームの既定「今日」と同じ（今月1日〜今日）。予算は1ヶ月分。
// ・金額の書き方はアプリと同じ（fa / faBal / fas）。「金額を隠す」なら MASK に置き換える（割合は出す）。
import { accountBalance, balanceSheet, calcBalances, filterByPeriod, getPeriodRange, isCashAccount, isInvestmentAsset, isPointAsset, netWorthTrend, tagAllocation } from './bookkeeping.js';
import { fa, faBal, fas, ymd } from './format.js';

export const MASK = '¥•••••';

const sign = (n) => (n > 0 ? 1 : n < 0 ? -1 : 0);
const pct = (used, budget) => Math.round((used / budget) * 100);
// 数値でない値（NaN・Infinity）は JSON で null になり、ウィジェット側で読めなくなるので 0 にする
const fin = (n) => (Number.isFinite(n) ? n : 0);
const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** 超えた費目の名前を「通信費・食費が予算超過」の形に。入りきらない分は「ほかN件」にまとめる */
export function overText(names, max = 2) {
  if (!names.length) return '';
  const shown = names.slice(0, max).join('・');
  const rest = names.length - max;
  return `${shown}${rest > 0 ? `ほか${rest}件` : ''}が予算超過`;
}

export function widgetSnapshot({ budgets, accounts, journals, tags = [], allocs = [], wallets = [], hidden = false }, now = new Date()) {
  const day = ymd(now);
  const ym = now.getFullYear() * 100 + now.getMonth() + 1;
  const money = (s) => (hidden ? MASK : s);
  const { start, end } = getPeriodRange('today', {}, now);
  const flow = calcBalances(filterByPeriod(journals, start, end), accounts);

  // ── 予算（残額フォーカス・予算ミニ一覧）
  const cats = (budgets || [])
    .filter((b) => b.amount > 0)
    .map((b) => {
      const a = accounts.find((x) => x.id === b.accountId);
      return a ? { id: a.id, name: a.name, budget: Math.round(b.amount), used: Math.max(0, accountBalance(a.id, accounts, flow)) } : null;
    })
    .filter(Boolean);
  const total = cats.reduce((s, c) => s + c.budget, 0);
  const used = cats.reduce((s, c) => s + c.used, 0);
  // 並び: 超過を先頭、次に消化率の高い順、同率なら予算額・使った額の大きい順
  const ranked = [...cats].sort((x, y) => (
    Number(y.used > y.budget) - Number(x.used > x.budget)
    || y.used / y.budget - x.used / x.budget
    || y.budget - x.budget
    || y.used - x.used
  ));
  const budget = cats.length
    ? {
      has: true,
      remaining: money(fa(total - used)),
      over: used > total,
      remainingRate: fin(Math.max(0, Math.min(100, Math.round(((total - used) / total) * 100)))),
      overText: overText(ranked.filter((c) => c.used > c.budget).map((c) => c.name)),
      rows: ranked.slice(0, 4).map((c) => ({ id: String(c.id), name: String(c.name ?? ''), rate: fin(pct(c.used, c.budget)), over: c.used > c.budget })),
    }
    : { has: false };

  // ── 純資産（純資産サマリー）。前月末からの増減と、直近6ヶ月の月末の推移
  const net = balanceSheet(journals, accounts, day).netWorth;
  const trend = netWorthTrend(journals, accounts, 6, day).map((x) => x.net);
  const delta = trend.length >= 2 ? net - trend[trend.length - 2] : 0;
  const sum = (type) => accounts.filter((a) => a.type === type).reduce((s, a) => s + accountBalance(a.id, accounts, flow), 0);
  const monthly = sum('income') - sum('expense');
  const netWorth = {
    has: journals.length > 0,
    value: money(faBal(net)),
    delta: money(fas(delta)),
    deltaSign: sign(delta),
    history: trend.map(fin),
    monthly: money(fas(monthly)),
    monthlySign: sign(monthly),
    // 資産の区分ごとの合計（中サイズの内訳）。帯の長さは value の比で決める
    parts: netParts(journals, accounts, day).map((p) => ({ label: p.label, value: fin(Math.abs(p.value)), text: money(faBal(p.value)) })),
  };

  // ── 目的別のお金（タグの配分）。投資用の口座は除く（ホームの「資産の使いみち」と同じ）
  const alloc = tagAllocation(journals.filter((x) => x.date <= day), accounts, tags, allocs, wallets)
    .filter((x) => !isInvestmentAsset(x.account));
  const byTag = new Map();
  alloc.forEach((x) => x.items.forEach((i) => {
    const cur = byTag.get(i.tagId) || { name: i.name, color: i.color, value: 0 };
    cur.value += i.amount;
    byTag.set(i.tagId, cur);
  }));
  const tagRows = [...byTag.values()].filter((x) => x.value > 0).sort((a, b) => b.value - a.value);
  const free = alloc.reduce((sum, x) => sum + Math.max(0, x.free), 0);
  // 4件まで。入りきらないタグは「ほか」にまとめる
  const shownTags = tagRows.length > 4 ? [...tagRows.slice(0, 3), { name: `ほか${tagRows.length - 3}件`, color: '#9aa5a8', value: tagRows.slice(3).reduce((a, x) => a + x.value, 0) }] : tagRows;
  const purposes = {
    has: tagRows.length > 0,
    count: tagRows.length,
    items: shownTags.map((x) => ({ name: x.name, color: x.color, value: fin(x.value), text: money(faBal(x.value)) })),
    free: { value: fin(free), text: money(faBal(free)) },
  };

  // ── 支出の内訳（今月の上位3費目）
  const spends = accounts.filter((a) => a.type === 'expense')
    .map((a) => ({ name: a.name, value: accountBalance(a.id, accounts, flow) }))
    .filter((x) => x.value > 0).sort((a, b) => b.value - a.value);
  const spendTotal = spends.reduce((a, x) => a + x.value, 0);
  const spend = {
    has: spends.length > 0,
    total: money(fa(spendTotal)),
    totalValue: fin(spendTotal),
    top: spends.slice(0, 3).map((x) => ({ name: String(x.name ?? ''), value: fin(x.value), text: money(fa(x.value)) })),
  };

  // ── 今日の記帳（記帳ショートカット）。件数は取引日が今日の仕訳、時刻は今日いちばん後に記帳した仕訳
  const todays = journals.filter((j) => j.date === day);
  const created = journals
    .map((j) => (j.createdAt ? new Date(j.createdAt) : null))
    .filter((d) => d && !Number.isNaN(d.getTime()) && ymd(d) === day)
    .sort((a, b) => b - a);
  // 今月、記帳した日（取引日で数える）と、今日（記帳が無ければ昨日）から続けて記帳した日数
  const days = [...new Set(journals.filter((j) => j.date >= start && j.date <= day).map((j) => Number(j.date.slice(8, 10))))].sort((a, b) => a - b);
  const quick = { todayCount: todays.length, lastTime: created.length ? hhmm(created[0]) : '', days, streak: streakOf(journals, now) };

  return { v: 2, updatedAt: now.toISOString(), day, ym, hidden: !!hidden, budget, netWorth, quick, purposes, spend };
}

/** 資産の区分（現金・預金／投資／その他の資産）と負債の合計。0 の区分は出さない */
function netParts(journals, accounts, day) {
  const bal = calcBalances(journals.filter((j) => j.date <= day), accounts);
  const sum = (pred) => accounts.filter(pred).reduce((s, a) => s + accountBalance(a.id, accounts, bal), 0);
  const cash = sum((a) => isCashAccount(a));
  const invest = sum((a) => a.type === 'asset' && !isCashAccount(a) && isInvestmentAsset(a));
  const point = sum((a) => !isCashAccount(a) && isPointAsset(a));
  const other = sum((a) => a.type === 'asset' && !isCashAccount(a) && !isInvestmentAsset(a) && !isPointAsset(a));
  const debt = sum((a) => a.type === 'liability');
  return [
    { label: '現金・預金', value: cash },
    { label: '投資', value: invest },
    { label: 'ポイント', value: point },
    { label: 'その他の資産', value: other },
    { label: '負債', value: -debt },
  ].filter((p) => Math.round(p.value) !== 0);
}

/** 今日（今日の記帳が無ければ昨日）からさかのぼって、続けて記帳した日数 */
function streakOf(journals, now) {
  const dates = new Set(journals.map((j) => j.date));
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (!dates.has(ymd(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  while (dates.has(ymd(d)) && n < 366) { n += 1; d.setDate(d.getDate() - 1); }
  return n;
}
