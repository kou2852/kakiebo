// ホーム画面のウィジェット4種類へ中身を渡す。見た目は持たない（NotificationSync と同じ置き方）。
//
// 渡すのは、帳簿が変わったとき（記帳・編集・削除・予算の保存・同期の取り込み）と、前面に戻ったとき（日付・月が変わっている場合）。
// 中身が前と同じなら渡さない（渡すたびにウィジェットが描き直される）。
// 帳簿は端末の中で平文なので、E2E でもそのまま数えられる。アプリロック中でも渡す（ロックの解除を待つとウィジェットが古いままになる）。
// ログアウトしたら中身を消し、次にログインするまで渡さない（ログアウトしても端末の帳簿は残る作りなので、止めないと前の人の家計が出続ける）。
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useData } from './DataProvider';
import { useAuth } from './AuthProvider';
import { setWidgetPaused, useWidgetPrefs } from './widgetPrefs';
import { widgetSnapshot } from '../utils/widgetSnapshot';
import * as Widgets from '../../modules/kurofukubo-widgets';

export default function WidgetSync() {
  const { loading, accounts, journals, budgets } = useData();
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
    if (!Widgets.available || loading || !loaded || paused) return;
    const snap = widgetSnapshot({ budgets, accounts, journals, hidden: hide });
    // 作った時刻は毎回変わるので、比べるときは外す
    const key = JSON.stringify({ ...snap, updatedAt: '' });
    if (key === last.current) return;
    last.current = key;
    // ウィジェットの更新に失敗しても、アプリの動きは止めない
    Widgets.setSnapshot(snap).catch(() => {});
  }, [loading, loaded, paused, hide, budgets, accounts, journals, wake]);

  return null;
}
