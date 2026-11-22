// ホーム画面のウィジェットの設定（端末ごと）。
// ・金額を隠す: ウィジェットの金額を伏せ字にする。ホーム画面やロック画面は人に見られやすいため。
//   アプリ内のホームの「金額を隠す」（store/hideAmounts.js）とは別に持つ（2026-11-04 に「引き継がない」と決めた）。
// ・止める: ログアウトしたら中身を消し、次にログインするまで書き込まない（前の人の家計を残さない）。
import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEYS = { hide: 'widget.hideAmounts', paused: 'widget.paused' };
const state = { hide: false, paused: false, loaded: false };
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn());

async function load() {
  if (state.loaded) return;
  state.loaded = true;
  try {
    state.hide = (await AsyncStorage.getItem(KEYS.hide)) === '1';
    state.paused = (await AsyncStorage.getItem(KEYS.paused)) === '1';
  } catch { /* 読めなければ既定（出す・止めない） */ }
  emit();
}

const set = (key, on) => {
  state[key] = !!on;
  emit();
  AsyncStorage.setItem(KEYS[key], on ? '1' : '0').catch(() => { /* この起動中は効く */ });
};

export const setWidgetHideAmounts = (on) => set('hide', on);
export const setWidgetPaused = (on) => set('paused', on);

const subscribe = (fn) => {
  listeners.add(fn);
  load();
  return () => { listeners.delete(fn); };
};

/** { hide, paused, loaded } */
export function useWidgetPrefs() {
  const hide = useSyncExternalStore(subscribe, () => state.hide);
  const paused = useSyncExternalStore(subscribe, () => state.paused);
  const loaded = useSyncExternalStore(subscribe, () => state.loaded);
  return { hide, paused, loaded };
}
