// 自動記帳の設定（2026-12-01 追加）。カードの引き落とし・定期取引で別々にオン／オフ。
// このブラウザに保存する（アプリと同じく端末ごと。サーバーの保存の形は変えない）。
const KEY = 'kk_auto_post';

export function getAutoPost() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { cards: !!v.cards, recurring: !!v.recurring };
  } catch { return { cards: false, recurring: false }; }
}

export function setAutoPost(next) {
  try { localStorage.setItem(KEY, JSON.stringify({ cards: !!next.cards, recurring: !!next.recurring })); } catch { /* 保存できなくても、この画面の間は効く */ }
  window.dispatchEvent(new Event('kk-auto-post'));
}
