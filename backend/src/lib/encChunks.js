// E2E 暗号文（/api/encdata の ct）を DynamoDB の複数アイテムに分けて置く（2026-11-14）。
//
// DynamoDB は1アイテム 400KB が上限で、データセット全体を1つの暗号文にする方式では
// 仕訳が 1,500 件ほどで保存できなくなっていた。サーバー側で分けて、読むときにつなぐ。
// クライアントには今までどおり ct を1本の文字列で渡すので、アプリ・ウェブの変更も、古い版の対応も要らない。
//
// 置き方:
//   ENCDATA                … 今までどおりの本体（bundle・rev・ct の先頭）。小さいうちは ct 全体がここに入り、形は前と同じ
//   ENCDATA#<key>#<0001…>  … ct の2つめ以降の断片。key は保存ごとに新しく作る
// 本体に ctKey と ctParts（断片の総数。本体の分を含む）を持つ。
// key を保存ごとに変えるのは、同時に保存した2台が同じ SK に書いて、勝った側の断片を負けた側が上書きしないため。
// 断片を先に書き、rev の条件つきで本体を書いて確定させる。負けたら自分の断片を消す。
// 勝ったら、置き換えた前の本体が指していた断片を消す（途中で落ちたときに残るのは、どこからも指されない断片だけ）。

export const CHUNK = 300000; // 1断片の文字数（base64 は1文字1バイト。400KB に余裕を残す）
export const PREFIX = 'ENCDATA#';

/** ct を断片に分ける。先頭は本体に入れる */
export function splitCt(ct, size = CHUNK) {
  if (!ct || ct.length <= size) return [ct || null];
  const parts = [];
  for (let i = 0; i < ct.length; i += size) parts.push(ct.slice(i, i + size));
  return parts;
}

export const chunkSk = (key, i) => `${PREFIX}${key}#${String(i).padStart(4, '0')}`;

/** 本体の2つめ以降の断片のアイテム（SK と data） */
export function chunkItems(key, parts) {
  return parts.slice(1).map((data, j) => ({ SK: chunkSk(key, j + 1), data }));
}

/** 本体が指している断片の SK（消すとき用） */
export function chunkSks(main) {
  const n = Number(main?.ctParts) || 0;
  if (!main?.ctKey || n < 2) return [];
  return Array.from({ length: n - 1 }, (_, j) => chunkSk(main.ctKey, j + 1));
}

/**
 * 本体と断片から ct を組み立てる。断片が足りないときは例外（つながらない暗号文を返すと、開けずに壊れたように見える）
 * @param {object} main ENCDATA
 * @param {{SK:string, data:string}[]} chunks その ctKey の断片
 */
export function joinCt(main, chunks) {
  if (!main) return null;
  const n = Number(main.ctParts) || 0;
  if (n < 2) return main.ct || null;
  const want = chunkSks(main);
  const bySk = new Map((chunks || []).map((c) => [c.SK, c.data]));
  const rest = want.map((sk) => bySk.get(sk));
  if (rest.some((x) => typeof x !== 'string')) throw new Error(`ENCDATA の断片が足りません（${rest.filter((x) => typeof x === 'string').length + 1}/${n}）`);
  return (main.ct || '') + rest.join('');
}
