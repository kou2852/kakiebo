// 自動記帳（2026-12-01）。設定でオンにしたブラウザだけ、期日が来たカードの引き落とし・定期取引を記帳する。見た目は持たない。
//
// 帳簿の読み込みが終わってから数える（読み込み前に数えると、記帳済みの回をもう一度作る）。
// 暗号化の鍵を開けていないあいだは何もしない。記帳済みかの判定は手で押すときと同じ（utils/autoGen.js）。
import { useEffect, useRef, useState } from 'react';
import { useData } from '../../contexts/DataContext';
import { useToast } from './Toast';
import { getAutoPost } from '../../utils/autoPostPref';
import { dueRecurring, generateRecurring, pendingCC, postCCSettlements } from '../../utils/autoGen';

export default function AutoPost() {
  const { loading, encLocked, accounts, journals, recurring, addJournal, saveRecurring } = useData();
  const toast = useToast();
  const [prefs, setPrefs] = useState(getAutoPost);
  const running = useRef(false);
  const done = useRef(new Set()); // この画面で記帳した回（state の反映前にもう一度走っても作らない）

  useEffect(() => {
    const on = () => setPrefs(getAutoPost());
    window.addEventListener('kk-auto-post', on);
    return () => window.removeEventListener('kk-auto-post', on);
  }, []);

  useEffect(() => {
    if (!prefs.cards && !prefs.recurring) return;
    if (loading || encLocked || running.current) return;
    const cards = prefs.cards
      ? pendingCC(accounts, journals).filter((x) => x.due && !done.current.has(`cc:${x.key}`))
      : [];
    const rec = prefs.recurring
      ? dueRecurring(recurring, journals).filter((x) => !done.current.has(`rec:${x.id}:${x.dates.join(',')}`))
      : [];
    if (!cards.length && !rec.length) return;

    running.current = true;
    (async () => {
      let n = 0;
      if (cards.length) {
        cards.forEach((x) => done.current.add(`cc:${x.key}`));
        n += await postCCSettlements(cards, addJournal);
      }
      if (rec.length) {
        rec.forEach((x) => done.current.add(`rec:${x.id}:${x.dates.join(',')}`));
        n += await generateRecurring({ recurring, journals, addJournal, saveRecurring });
      }
      if (n) toast(`期日が来た ${n} 件を自動で記帳しました`);
    })().catch(() => toast('自動の記帳に失敗しました。ダッシュボードの「未記帳」から記帳してください'))
      .finally(() => { running.current = false; });
  }, [prefs, loading, encLocked, accounts, journals, recurring, addJournal, saveRecurring, toast]);

  return null;
}
