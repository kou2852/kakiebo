// 検証専用。kk.localhost の帳簿を書き換えて、済んだことだけを親（app 役）に知らせる。
// 「登録の途中に別のタブの /app/ で記帳した」をまねる。平文なら仕訳を1件足し、暗号化なら暗号文を変える。
const raw = localStorage.getItem('kk4_guest');
if (raw !== null) {
  const g = JSON.parse(raw);
  g.journals = [...(g.journals || []), { id: 'added-on-lp', date: '2026-11-15', desc: '登録の途中に足した架空の仕訳', lines: [] }];
  localStorage.setItem('kk4_guest', JSON.stringify(g));
} else if (localStorage.getItem('kk4_guest__enc') !== null) {
  localStorage.setItem('kk4_guest__enc', localStorage.getItem('kk4_guest__enc') + 'X');
}
if (window.parent !== window) window.parent.postMessage({ kk: 'lp-mutate', done: true }, `http://app.kk.localhost:${location.port}`);
