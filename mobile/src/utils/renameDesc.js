// 科目の名前を変えたとき、アプリが自動で作った摘要の古い名前を新しい名前に置き換える（2026-11-26 の問い合わせ）。
// 摘要は作った時点の名前を文字で持つので、科目の名前を変えても古いまま残る。
//
// 置き換えるのは、次の形に「古い名前と完全に一致」し、かつその科目の行を含む仕訳だけ。
// 利用者が手で書いた摘要は触らない。
//   クレカ返済: ○○ (10月締め分)／開始残高（○○）／残高の調整（○○）／残高合わせ（○○）／残高調整: ○○／評価替え: ○○
// ウェブ（frontend/src/utils/renameDesc.js）と同じ中身にする。

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function patterns(name) {
  const n = esc(name);
  return [
    { re: new RegExp(`^クレカ返済: ${n}( \\(\\d+月締め分\\))$`), to: (m, next) => `クレカ返済: ${next}${m[1]}` },
    { re: new RegExp(`^(開始残高|残高の調整|残高合わせ)（${n}）$`), to: (m, next) => `${m[1]}（${next}）` },
    { re: new RegExp(`^(残高調整|評価替え): ${n}$`), to: (m, next) => `${m[1]}: ${next}` },
  ];
}

/** 摘要を書き換える仕訳だけを返す（書き換えたあとの仕訳）。名前が同じか空なら空の配列 */
export function renamedJournals(journals, accountId, oldName, newName) {
  const from = (oldName || '').trim();
  const to = (newName || '').trim();
  if (!from || !to || from === to) return [];
  const pats = patterns(from);
  const out = [];
  for (const j of journals || []) {
    if (!(j.lines || []).some((l) => l.accountId === accountId)) continue;
    const desc = j.desc || '';
    for (const p of pats) {
      const m = desc.match(p.re);
      if (m) { out.push({ ...j, desc: p.to(m, to) }); break; }
    }
  }
  return out;
}
