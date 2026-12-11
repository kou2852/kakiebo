// frontend/src/utils/format.js の移植（HTML 専用の esc / CSS クラスマップは持ってこない）。

/** 金額フォーマット (¥1,234)。絶対値表示。 */
export function fa(n) {
  return '¥' + Math.round(Math.abs(n)).toLocaleString('ja-JP');
}

/** 残高表示用。負のときだけ符号を付ける（マイナス残高を隠さない）。 */
export function faBal(n) {
  return n < 0 ? '−' + fa(n) : fa(n);
}

/** 符号付き金額 (+¥1,234 / −¥1,234) */
export function fas(n) {
  return n >= 0
    ? '+¥' + Math.round(n).toLocaleString('ja-JP')
    : '−¥' + Math.round(Math.abs(n)).toLocaleString('ja-JP');
}

/** ローカル日付を YYYY-MM-DD（toISOString は UTC 変換で JST だと1日ずれるため使わない） */
export function ymd(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 今日の日付 YYYY-MM-DD（ローカル） */
export function today() {
  return ymd(new Date());
}

/**
 * ユニークID生成（UUID v4）。
 * ⚠ 仕訳・科目はサーバーもこのIDをそのまま使い、同じIDなら2件目を作らない（2026-12-11・backend/src/lib/clientId.js）。
 *   以前の「時刻＋ランダム4文字」は、定期取引のまとめ記帳のように同じミリ秒で多数作るとぶつかりうる。
 *   ぶつかると別々の仕訳が1件にまとめられて消えるので、推測できない乱数で作る。
 * Expo Go(Hermes) には globalThis.crypto が無いので expo-crypto に落とす（crypto/index.js と同じ）。
 */
export function uid() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return require('expo-crypto').randomUUID();
}

/** 勘定科目区分の日本語マップ */
export const ACCOUNT_TYPES = {
  asset: '資産',
  liability: '負債',
  equity: '純資産',
  income: '収益',
  expense: '費用',
};

/** 消費税率選択肢 */
export const TAX_RATES = [0, 8, 10];
