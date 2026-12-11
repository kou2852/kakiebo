// 仕訳・科目の作成で、端末が付けたIDをそのまま使うための決まりごと（2026-12-11）。
//
// 端末は作成の返事を受け取れないと「まだ作っていない」と判断して同じものをもう一度送る。
// サーバーが毎回新しいIDを振っていたので、そのたびに2件目ができていた（2026-11-09・12-11 の問い合わせ）。
// 端末のIDをそのまま使えば、2回目は「同じIDがもうある」と分かる。
//
// 受け取るのは UUID v4 の形だけ。古い端末のID（時刻＋ランダム4文字）は同じミリ秒の中でぶつかりうるので、
// それを使うと別々の仕訳が1件にまとめられて消える。形が違えば今までどおりサーバーが振る（古い版のアプリもこの経路）。
import { getItem, putItem } from './db.js';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** 使ってよい端末のIDならそれを、だめなら null */
export const clientId = (v) => (typeof v === 'string' && UUID_V4.test(v) ? v : null);

// 削除済みの印。消した仕訳・科目を、遅れて届いた作成で生き返らせないために残す。
// 'DEL#' で始めるので、'JOURNAL#' などの前方一致の読み出しには混ざらない。
const tombSK = (sk) => `DEL#${sk}`;

export async function markDeleted(userId, sk) {
  await putItem(userId, tombSK(sk), { deletedAt: new Date().toISOString() });
}

export async function wasDeleted(userId, sk) {
  return !!(await getItem(userId, tombSK(sk)));
}
