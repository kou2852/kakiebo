// 「広告を消す」のアプリ内課金。iOS だけ（2026-12-05 決定）。
// 2026-12-06：買い切り・月額・年額の3択にした（案A：月150円・年1,000円・買い切り1,500円。値段は App Store Connect 側で決める）。
// Android は Google Play で課金すると販売アカウントになり、ストアに住所が出るため、方針が決まるまで入れない。
// Android のビルドには部品（expo-iap）自体を入れない（package.json の expo.autolinking.android.exclude）。
//
// 買った印は端末（AsyncStorage）に持つ。アカウントには結び付けない（同じ Apple ID なら「購入を復元」で戻る）。
// 起動時とアプリに戻ったときに App Store の購入履歴と照らす。月額・年額の期限切れ、返金などで無くなっていれば印を外す。
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Platform } from 'react-native';

// App Store Connect で作る商品 ID。ここと同じ ID で作る
export const REMOVE_ADS_ID = 'com.kurofukubo.app.removeads'; // 買い切り（非消耗型）
export const REMOVE_ADS_MONTHLY_ID = 'com.kurofukubo.app.removeads.monthly'; // 自動更新サブスク（1か月）
export const REMOVE_ADS_YEARLY_ID = 'com.kurofukubo.app.removeads.yearly'; // 自動更新サブスク（1年）
const SUB_IDS = [REMOVE_ADS_MONTHLY_ID, REMOVE_ADS_YEARLY_ID];
const ALL_IDS = [REMOVE_ADS_ID, ...SUB_IDS];
export const IAP_AVAILABLE = Platform.OS === 'ios';

// 印：'life'（買い切り）| 'sub'（月額・年額）| ''（なし）。古い版の '1' は買い切り
const KEY = 'ads.purchased';
const listeners = new Set();
let kind = null; // null = まだ読んでいない
let iap = null;

const mod = () => {
  if (!IAP_AVAILABLE) return null;
  // iOS のときだけ読み込む（Android には部品が無いので、読み込むと落ちる）
  if (!iap) iap = require('expo-iap');
  return iap;
};

async function setKind(v) {
  kind = v || '';
  await AsyncStorage.setItem(KEY, kind).catch(() => {});
  listeners.forEach((fn) => fn(kind));
}

/** 'life' | 'sub' | ''（端末に保存した印） */
export async function getPurchaseKind() {
  if (kind !== null) return kind;
  const v = await AsyncStorage.getItem(KEY).catch(() => null);
  kind = v === '1' || v === 'life' ? 'life' : v === 'sub' ? 'sub' : '';
  return kind;
}

/** 買ってあるか（広告を出す側の判定用） */
export async function isPurchased() {
  return !!(await getPurchaseKind());
}

/** fn(kind) を印が変わるたびに呼ぶ */
export function onPurchasedChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const kindOf = (list) => {
  const ids = (list || []).map((p) => p?.productId);
  if (ids.includes(REMOVE_ADS_ID)) return 'life';
  return ids.some((id) => SUB_IDS.includes(id)) ? 'sub' : '';
};

// 購入履歴と照らして印を合わせる。取れたときだけ合わせる（通信できないときに買った人の印を消さない）
async function sync() {
  const m = mod();
  if (!m) return;
  try {
    // 有効なものだけ返る（期限の切れた月額・年額、返金されたものは入らない）
    await setKind(kindOf(await m.getAvailablePurchases()));
  } catch { /* 通信できない・App Store にサインインしていない。印はそのまま */ }
}

let started = false;
/** 起動時に1回。購入の通知を受ける準備と、購入履歴との照合 */
export async function startIap() {
  const m = mod();
  if (!m || started) return;
  started = true;
  try {
    await m.initConnection();
    m.purchaseUpdatedListener(async (p) => {
      // 保護者の承認待ち（承認と購入のリクエスト）などは、まだ買えていない
      if (!ALL_IDS.includes(p?.productId) || p.purchaseState !== 'purchased') return;
      if (kind !== 'life') await setKind(p.productId === REMOVE_ADS_ID ? 'life' : 'sub');
      await m.finishTransaction({ purchase: p, isConsumable: false }).catch(() => {});
    });
  } catch { return; }
  await sync();
  // 月額・年額は使っている間にも切れるので、アプリに戻るたびに照らし直す
  AppState.addEventListener('change', (s) => { if (s === 'active') sync(); });
}

/** 3つの値段（App Store の表示どおり）。{ life, monthly, yearly }。取れないものは null */
export async function fetchPrices() {
  const m = mod();
  const out = { life: null, monthly: null, yearly: null };
  if (!m) return out;
  const price = (list, id) => (list || []).find((x) => x?.id === id)?.displayPrice || null;
  try {
    await startIap();
    const [inapp, subs] = await Promise.all([
      m.fetchProducts({ skus: [REMOVE_ADS_ID], type: 'in-app' }).catch(() => []),
      m.fetchProducts({ skus: SUB_IDS, type: 'subs' }).catch(() => []),
    ]);
    out.life = price(inapp, REMOVE_ADS_ID);
    out.monthly = price(subs, REMOVE_ADS_MONTHLY_ID);
    out.yearly = price(subs, REMOVE_ADS_YEARLY_ID);
  } catch { /* 取れなければ null のまま */ }
  return out;
}

/** 購入。plan は 'life' | 'monthly' | 'yearly'。結果は 'ok' | 'pending' | 'cancelled' | 'error' */
export async function buyRemoveAds(plan = 'life') {
  const m = mod();
  if (!m) return 'error';
  const sku = plan === 'monthly' ? REMOVE_ADS_MONTHLY_ID : plan === 'yearly' ? REMOVE_ADS_YEARLY_ID : REMOVE_ADS_ID;
  const before = await getPurchaseKind();
  try {
    await startIap();
    const r = await m.requestPurchase({ request: { apple: { sku } }, type: plan === 'life' ? 'in-app' : 'subs' });
    const p = Array.isArray(r) ? r.find((x) => x?.productId === sku) : r;
    if (p?.productId === sku && p.purchaseState === 'purchased') {
      if (kind !== 'life') await setKind(sku === REMOVE_ADS_ID ? 'life' : 'sub');
      await m.finishTransaction({ purchase: p, isConsumable: false }).catch(() => {});
      return 'ok';
    }
    if (p?.purchaseState === 'pending') return 'pending';
    // 結果が返らなかったときは purchaseUpdatedListener に来るのを少し待つ
    const want = plan === 'life' ? 'life' : 'sub';
    for (let i = 0; i < 20 && (await getPurchaseKind()) !== want && (await getPurchaseKind()) === before; i += 1) {
      await new Promise((res) => setTimeout(res, 250));
    }
    return (await getPurchaseKind()) ? 'ok' : 'error';
  } catch (e) {
    return e?.code === 'user-cancelled' ? 'cancelled' : 'error';
  }
}

/** 購入を復元。結果は 'restored' | 'none' | 'error' */
export async function restoreRemoveAds() {
  const m = mod();
  if (!m) return 'error';
  try {
    await startIap();
    await m.restorePurchases().catch(() => {});
    const k = kindOf(await m.getAvailablePurchases());
    if (k) await setKind(k);
    return k ? 'restored' : 'none';
  } catch { return 'error'; }
}

/** App Store の「サブスクリプション」画面を開く（解約・プランの変更はここで行う） */
export async function openManageSubscriptions() {
  const m = mod();
  if (!m) return;
  await m.deepLinkToSubscriptions().catch(() => {});
}
