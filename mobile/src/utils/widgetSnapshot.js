// ホーム画面のウィジェット4種類（残額フォーカス・純資産サマリー・記帳ショートカット・予算ミニ一覧）に渡す中身。
// ウィジェットは計算しない（帳簿も読まない）ので、表示する値と文字はここで作り切る。
// 計算は画面と同じ関数を使う（純資産 = balanceSheet、推移 = netWorthTrend、収支・予算 = calcBalances）。
//
// ・期間はホームの既定「今日」と同じ（今月1日〜今日）。予算は1ヶ月分。
// ・金額の書き方はアプリと同じ（fa / faBal / fas）。「金額を隠す」なら MASK に置き換える（割合は出す）。
import { accountBalance, balanceSheet, calcBalances, filterByPeriod, getPeriodRange, netWorthTrend } from './bookkeeping.js';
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

export function widgetSnapshot({ budgets, accounts, journals, hidden = false }, now = new Date()) {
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
      rows: ranked.slice(0, 3).map((c) => ({ id: String(c.id), name: String(c.name ?? ''), rate: fin(pct(c.used, c.budget)), over: c.used > c.budget })),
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
  };

  // ── 今日の記帳（記帳ショートカット）。件数は取引日が今日の仕訳、時刻は今日いちばん後に記帳した仕訳
  const todays = journals.filter((j) => j.date === day);
  const created = journals
    .map((j) => (j.createdAt ? new Date(j.createdAt) : null))
    .filter((d) => d && !Number.isNaN(d.getTime()) && ymd(d) === day)
    .sort((a, b) => b - a);
  const quick = { todayCount: todays.length, lastTime: created.length ? hhmm(created[0]) : '' };

  return { v: 1, updatedAt: now.toISOString(), day, ym, hidden: !!hidden, budget, netWorth, quick };
}
