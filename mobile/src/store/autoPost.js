// 自動記帳の設定（2026-12-01 追加）。期日が来たカードの引き落とし・定期取引を、手で押さずに記帳する。
// カードと定期取引で別々にオン／オフ。端末ごとに保存する（サーバーの保存の形を変えないため）。
// 実際の記帳は AutoPostSync.jsx。
import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'autoPost.v1';

let current = { cards: false, recurring: false, loaded: false };
let loading = false;
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn());

async function load() {
  if (loading || current.loaded) return;
  loading = true;
  try {
    const v = JSON.parse((await AsyncStorage.getItem(KEY)) || '{}');
    current = { cards: !!v.cards, recurring: !!v.recurring, loaded: true };
  } catch { current = { ...current, loaded: true }; }
  emit();
}

export function setAutoPost(patch) {
  current = { ...current, ...patch };
  emit();
  AsyncStorage.setItem(KEY, JSON.stringify({ cards: current.cards, recurring: current.recurring })).catch(() => {});
}

const subscribe = (fn) => {
  listeners.add(fn);
  load();
  return () => { listeners.delete(fn); };
};

/** { cards, recurring, loaded } */
export function useAutoPost() {
  return useSyncExternalStore(subscribe, () => current);
}
