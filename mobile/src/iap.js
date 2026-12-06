// 「広告を消す」の買い切り（アプリ内課金）。iOS だけ（2026-12-05 決定）。
// Android は Google Play で課金すると販売アカウントになり、ストアに住所が出るため、方針が決まるまで入れない。
// Android のビルドには部品（expo-iap）自体を入れない（package.json の expo.autolinking.android.exclude）。
//
// 買った印は端末（AsyncStorage）に持つ。アカウントには結び付けない（同じ Apple ID なら「購入を復元」で戻る）。
// 起動時に App Store の購入履歴と照らし、返金などで無くなっていれば印を外す。
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

// App Store Connect で作る商品 ID（非消耗型）。ここと同じ ID で作る
export const REMOVE_ADS_ID = 'com.kurofukubo.app.removeads';
export const IAP_AVAILABLE = Platform.OS === 'ios';

const KEY = 'ads.purchased';
const listeners = new Set();
let purchased = null; // null = まだ読んでいない
let iap = null;

const mod = () => {
  if (!IAP_AVAILABLE) return null;
  // iOS のときだけ読み込む（Android には部品が無いので、読み込むと落ちる）
  if (!iap) iap = require('expo-iap');
  return iap;
};

async function setPurchased(v) {
  purchased = !!v;
  await AsyncStorage.setItem(KEY, purchased ? '1' : '0').catch(() => {});
  listeners.forEach((fn) => fn(purchased));
}

/** 買ってあるか（端末に保存した印）。広告を出す側の判定用 */
export async function isPurchased() {
  if (purchased !== null) return purchased;
  purchased = (await AsyncStorage.getItem(KEY).catch(() => null)) === '1';
  return purchased;
}

export function onPurchasedChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const owns = (list) => (list || []).some((p) => p.productId === REMOVE_ADS_ID);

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
      if (p?.productId !== REMOVE_ADS_ID || p.purchaseState !== 'purchased') return;
      await setPurchased(true);
      await m.finishTransaction({ purchase: p, isConsumable: false }).catch(() => {});
    });
    // 履歴を取れたときだけ印を合わせる（通信できないときに買った人の印を消さない）
    const list = await m.getAvailablePurchases();
    await setPurchased(owns(list));
  } catch { /* 通信できない・App Store にサインインしていない。印はそのまま */ }
}

/** 商品の値段（App Store の表示どおり）。取れなければ null */
export async function fetchPrice() {
  const m = mod();
  if (!m) return null;
  try {
    const list = await m.fetchProducts({ skus: [REMOVE_ADS_ID], type: 'in-app' });
    return list?.[0]?.displayPrice || null;
  } catch { return null; }
}

/** 購入。結果は 'ok' | 'pending' | 'cancelled' | 'error' */
export async function buyRemoveAds() {
  const m = mod();
  if (!m) return 'error';
  try {
    await startIap();
    const r = await m.requestPurchase({ request: { apple: { sku: REMOVE_ADS_ID } }, type: 'in-app' });
    const p = Array.isArray(r) ? r.find((x) => x?.productId === REMOVE_ADS_ID) : r;
    if (p?.productId === REMOVE_ADS_ID && p.purchaseState === 'purchased') {
      await setPurchased(true);
      await m.finishTransaction({ purchase: p, isConsumable: false }).catch(() => {});
      return 'ok';
    }
    if (p?.purchaseState === 'pending') return 'pending';
    // 結果が返らなかったときは purchaseUpdatedListener に来るのを少し待つ
    for (let i = 0; i < 20 && !(await isPurchased()); i += 1) await new Promise((r) => setTimeout(r, 250));
    return (await isPurchased()) ? 'ok' : 'error';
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
    const has = owns(await m.getAvailablePurchases());
    if (has) await setPurchased(true);
    return has ? 'restored' : 'none';
  } catch { return 'error'; }
}
