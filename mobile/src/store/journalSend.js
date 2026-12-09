// 同期で仕訳を送る前の判断。sync.js から切り出したのは node で確かめるため（journalSend.check.mjs）。

/** 送る仕訳: 端末にあればその最新の中身、端末から消えていれば null（送らない）。 */
export function journalToSend(item, localJournals) {
  if (!localJournals) return item;
  return localJournals.get(item.id) || null;
}

/** 借方と貸方が合っていなければ、どの仕訳かが分かる文を返す。合っていれば null。 */
export function unbalanced(j) {
  const sum = (side) => (j.lines || []).filter((l) => l.side === side).reduce((s, l) => s + (Number(l.amount) || 0), 0);
  const dr = sum('dr');
  const cr = sum('cr');
  if (Math.abs(dr - cr) <= 0.01) return null;
  const yen = (n) => n.toLocaleString('ja-JP');
  return `${j.date || ''}「${j.desc || '（摘要なし）'}」の借方（${yen(dr)}円）と貸方（${yen(cr)}円）が合っていません。`
    + '仕訳帳でこの仕訳を開いて金額を直すと、同期を再開できます。';
}
