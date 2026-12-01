// 自動記帳（2026-12-01）。設定でオンにした端末だけ、期日が来たカードの引き落とし・定期取引を記帳する。見た目は持たない。
//
// 記帳するのは、この起動でサーバーとの同期が成功したあとだけ。同期前の手元の帳簿で数えると、
// 別の端末がもう記帳した回をもう一度作ってしまう（二重記帳）。電波がないときは記帳しない。
// 記帳済みかの判定は手で押すときと同じ（autoGen.js の pendingCC・dueRecurring）。
import { useEffect, useRef } from 'react';
import { useData } from './DataProvider';
import { useToast } from './ToastProvider';
import { useAutoPost } from './autoPost';
import { uid } from '../utils/format';
import { dueRecurring, generateRecurring, pendingCC, postCCSettlements } from '../utils/autoGen';

export default function AutoPostSync() {
  const { loading, syncing, lastSync, accounts, journals, recurring, save, setAll } = useData();
  const prefs = useAutoPost();
  const toast = useToast();
  const running = useRef(false);
  const done = useRef(new Set()); // この起動で記帳した回（state の反映前にもう一度走っても作らない）

  useEffect(() => {
    if (!prefs.loaded || (!prefs.cards && !prefs.recurring)) return;
    if (loading || syncing || !lastSync?.at || lastSync.error || running.current) return;

    const cards = prefs.cards
      ? pendingCC(accounts, journals).filter((x) => x.due && !done.current.has(`cc:${x.key}`))
      : [];
    const rec = prefs.recurring
      ? dueRecurring(recurring, journals).filter((x) => x.dates.length && !done.current.has(`rec:${x.id}:${x.dates.join(',')}`))
      : [];
    if (!cards.length && !rec.length) return;

    running.current = true;
    (async () => {
      const add = (d) => { const j = { id: uid(), ...d }; save('journals', j); return j; };
      let n = 0;
      if (cards.length) {
        cards.forEach((x) => done.current.add(`cc:${x.key}`));
        n += await postCCSettlements(cards, add);
      }
      if (rec.length) {
        rec.forEach((x) => done.current.add(`rec:${x.id}:${x.dates.join(',')}`));
        n += await generateRecurring({ recurring, journals, addJournal: add, saveRecurring: (list) => setAll('recurring', list) });
      }
      if (n) toast(`期日が来た ${n} 件を自動で記帳しました`);
    })().catch(() => { /* 記帳できなければホームの「未記帳の自動取引」に残るだけ */ })
      .finally(() => { running.current = false; });
  }, [prefs, loading, syncing, lastSync, accounts, journals, recurring, save, setAll, toast]);

  return null;
}
