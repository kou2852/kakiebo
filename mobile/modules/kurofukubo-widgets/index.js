// ホーム画面のウィジェット（Android: Jetpack Glance、iOS: WidgetKit）へ中身を渡す。
// 中身は src/utils/widgetSnapshot.js が作る。ネイティブが入っていないビルド（Expo Go・Web）では何もしない。
import { requireOptionalNativeModule } from 'expo-modules-core';

const Native = requireOptionalNativeModule('KurofukuboWidgets');

export const available = !!Native;

/** 中身を保存して、置かれているウィジェットを全部描き直す */
export function setSnapshot(snapshot) {
  return Native ? Native.setSnapshot(JSON.stringify(snapshot)) : Promise.resolve();
}

/** 中身を消す（ログアウトしたとき）。ウィジェットは「アプリを開くと表示されます」になる */
export function clear() {
  return Native ? Native.clear() : Promise.resolve();
}
