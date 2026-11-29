// ホーム画面のウィジェット4種類へ中身を渡す。見た目は持たない（NotificationSync と同じ置き方）。
//
// 渡すのは、帳簿が変わったとき（記帳・編集・削除・予算の保存・同期の取り込み）と、前面に戻ったとき（日付・月が変わっている場合）。
// 中身が前と同じなら渡さない（渡すたびにウィジェットが描き直される）。
// 帳簿は端末の中で平文なので、E2E でもそのまま数えられる。アプリロック中でも渡す（ロックの解除を待つとウィジェットが古いままになる）。
// ログアウトしたら中身を消し、次にログインするまで渡さない（ログアウトしても端末の帳簿は残る作りなので、止めないと前の人の家計が出続ける）。
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useData } from './DataProvider';
import { useAuth } from './AuthProvider';
import { setWidgetPaused, useWidgetPrefs } from './widgetPrefs';
import { widgetSnapshot } from '../utils/widgetSnapshot';
import * as Widgets from '../../modules/kurofukubo-widgets';

// 連携の状態（設定 > ホームの表示 に出す）。iOS はアプリのログが読めないので、書き込めているかを画面で確かめる
let status = '確認中';
const statusSubs = new Set();
const setStatus = (s) => { if (s !== status) { status = s; statusSubs.forEach((fn) => fn()); } };
const subscribeStatus = (fn) => { statusSubs.add(fn); return () => { statusSubs.delete(fn); }; };
export const useWidgetStatus = () => useSyncExternalStore(subscribeStatus, () => status);
const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

export default function WidgetSync() {
  const { loading, accounts, journals, budgets, tags, allocs, wallets } = useData();
  const { signedIn, booting } = useAuth();
  const { hide, paused, loaded } = useWidgetPrefs();
  const last = useRef('');
  // 前面に戻るたびに数え直す（日や月が変わっていれば今日・今月の分になる）
  const [wake, setWake] = useState(0);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') setWake((n) => n + 1); });
    return () => sub.remove();
  }, []);

  // ログインの出入り。起動直後の確認中（booting）は見ない
  const wasSignedIn = useRef(null);
  useEffect(() => {
    if (booting) return;
    if (wasSignedIn.current === true && !signedIn) {
      setWidgetPaused(true);
      last.current = '';
      Widgets.clear().catch(() => {});
    }
    if (signedIn && paused) setWidgetPaused(false);
    wasSignedIn.current = signedIn;
  }, [signedIn, booting, paused]);

  useEffect(() => {
    if (!Widgets.available) { setStatus('使えません（ネイティブ部品が見つからない）'); return; }
    if (loading) { setStatus('帳簿を読み込み中'); return; }
    if (!loaded) { setStatus('設定を読み込み中'); return; }
    if (paused) { setStatus('止めています（ログアウトしたため。ログインすると再開）'); return; }
    const snap = widgetSnapshot({ budgets, accounts, journals, tags, allocs, wallets, hidden: hide });
    // 作った時刻は毎回変わるので、比べるときは外す
    const key = JSON.stringify({ ...snap, updatedAt: '' });
    if (key === last.current) return;
    setStatus('書き込み中');
    last.current = key;
    // ウィジェットの更新に失敗しても、アプリの動きは止めない
    Widgets.setSnapshot(snap)
      .then(() => setStatus(`更新済み（${hhmm(new Date())}）`))
      .catch((e) => setStatus(`書き込みに失敗: ${e?.message || String(e)}`));
  }, [loading, loaded, paused, hide, budgets, accounts, journals, tags, allocs, wallets, wake]);

  return null;
}
