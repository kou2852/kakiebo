// app.kurofukubo.com にいる既存のゲストを、ボタン1つで kurofukubo.com/app/（ゲスト専用ビルド）へ引っ越す手順と、
// app 側で新しく始めるゲストを kurofukubo.com/app/ へ送る判定。
//
// ゲスト引き継ぎは 2026-08 に実被害2件を出している（guestMigration.js 冒頭）。引っ越しは「どこで止まっても
// 帳簿が両方から消えない」ことを最優先にする。app 側に消してもらう（clear）のは、次をすべて満たしたあとだけ:
//   1. 受け取った値をこちらの localStorage に書けた（例外が出たら、書きかけた分を元に戻して中止）
//   2. 読み直した文字列が、受け取った文字列と完全に一致する
//   3. 平文なら読み直しが sanitizeGuestPayload を通り、各コレクションの件数が受け取ったものと一致する。
//      暗号化なら暗号文と鍵バンドルがそろい、鍵バンドルが JSON として読める
//   4. 受け取った内容の指紋（SHA-256。平文は残さない）を「受け取り済み」として記録できた
// clear にはその指紋を付け、app 側はいま持っている帳簿の指紋と一致したときだけ消す（guestBridge.js）。
// 途中で止まっても、もう一度「引っ越す」を押せば、受け取り済みの指紋が同じなら clear だけをやり直す。
// 依存はすべて引数で受け取り、guestMove.check.mjs で検証する。
import {
  OP, GUEST_COLLECTIONS, sanitizeGuestPayload, isCarryableEncValue, fingerprintValues,
  BACKUP_KEYS, BACKUP_META_KEY, BACKUP_KEEP_MS, readBackupMeta, isCarriedSettingKey,
} from './guestBridge.js';
import { stripSeedDefaults, hasGuestContent } from './guestMigration.js';

export const MOVE_FROM_PARAM = 'appguest'; // kurofukubo.com/app/?from=appguest
// 受け取り済みの記録（ゲスト専用ビルド側の localStorage）。{ fp: 帳簿の指紋, at: 受け取った時刻, purged: app 側の控えを消したか }。
// やり直しのときに「前回の続き」かを見分け、30日後に app 側の控えを消してもらうのに使う。平文は入れない
export const MOVE_RECEIVED_KEY = 'kk_guest_move_received';

/** 受け取り済みの記録。形が正しくなければ null */
export function readReceived(storage) {
  let r;
  try { r = JSON.parse(storage.getItem(MOVE_RECEIVED_KEY)); } catch { return null; }
  if (typeof r !== 'object' || r === null || typeof r.fp !== 'string' || !/^[0-9a-f]{64}$/.test(r.fp)
    || !Number.isSafeInteger(r.at) || r.at <= 0) return null;
  return { fp: r.fp, at: r.at, purged: r.purged === true };
}
export const GUEST_KEYS = { plain: 'kk4_guest', enc: 'kk4_guest__enc', meta: 'kk4_guest__encmeta' };

/**
 * 自ホストにゲストの中身があるか。暗号化済み・読めない帳簿は「ある」扱い（上書きしない側に倒す）。
 * 既定の科目・プリセットだけなら「無い」。
 */
export function hasLocalGuestContent(storage) {
  if (storage.getItem(GUEST_KEYS.meta) !== null || storage.getItem(GUEST_KEYS.enc) !== null) return true;
  const raw = storage.getItem(GUEST_KEYS.plain);
  if (raw === null) return false;
  let g;
  try { g = JSON.parse(raw); } catch { return true; }
  if (typeof g !== 'object' || g === null || Array.isArray(g)) return true;
  return hasGuestContent(stripSeedDefaults(g));
}

/** 届いた値から、こちらに書くものを決める。不正なら null、app 側に帳簿が無ければ {} */
function carryOf(v) {
  const hasEnc = v[GUEST_KEYS.meta] !== undefined || v[GUEST_KEYS.enc] !== undefined;
  // 平文と暗号文が同時にあるのは暗号化の切り替えの途中だけ。どちらが正か決められないので運ばない
  if (hasEnc && v[GUEST_KEYS.plain] !== undefined) return null;
  if (hasEnc) {
    if (!isCarryableEncValue(v[GUEST_KEYS.meta]) || !isCarryableEncValue(v[GUEST_KEYS.enc])) return null;
    return { [GUEST_KEYS.enc]: v[GUEST_KEYS.enc], [GUEST_KEYS.meta]: v[GUEST_KEYS.meta] };
  }
  if (v[GUEST_KEYS.plain] === undefined) return {};
  return sanitizeGuestPayload(v[GUEST_KEYS.plain]) ? { [GUEST_KEYS.plain]: v[GUEST_KEYS.plain] } : null;
}

/** 3 の確認。読み直した値が、受け取った帳簿として完全か */
function completeAsReceived(write, readBack) {
  if (write[GUEST_KEYS.plain] !== undefined) {
    const want = sanitizeGuestPayload(write[GUEST_KEYS.plain]);
    const got = sanitizeGuestPayload(readBack[GUEST_KEYS.plain]);
    if (!want || !got) return false;
    return GUEST_COLLECTIONS.every((c) => (want[c] || []).length === (got[c] || []).length);
  }
  if (typeof readBack[GUEST_KEYS.enc] !== 'string' || typeof readBack[GUEST_KEYS.meta] !== 'string') return false;
  try { const m = JSON.parse(readBack[GUEST_KEYS.meta]); return typeof m === 'object' && m !== null; } catch { return false; }
}

/** clear を頼んで結果を名前にする。消したと返ってきたときだけ完了 */
async function askClear(ask, fp, done) {
  const c = await ask(OP.CLEAR, fp);
  if (!c) return { outcome: 'clear-no-reply' };          // こちらは完全。app 側にも残っている
  if (c.cleared !== true) return { outcome: 'clear-refused' }; // app 側の帳簿が read のあとで変わった
  return { outcome: done };
}

/**
 * ゲスト専用ビルド側。app 側の受け渡しページから帳簿を受け取って自ホストに書く。
 * @param storage     localStorage 相当（getItem・setItem・removeItem）
 * @param ask         ask(op, fp) → parseBridgeReply の結果。応答なしは null
 * @param now         いまの時刻（受け取り済みの記録に入れる。30日後に app 側の控えを消す目安）
 * @param fingerprint 値 → 指紋（既定は fingerprintValues。検証で差し替える）
 * @returns { outcome }
 *   完了: 'moved'（今回受け取って消してもらった）/ 'resumed'（前回受け取り済みの続きで消してもらった）
 *   受け取ったが未完了（こちらは完全・app 側にも残る）: 'clear-no-reply' / 'clear-refused'
 *   受け取らなかった（何も消さない）: 'no-reply' / 'invalid' / 'empty' / 'kept-local' / 'write-failed' / 'verify-failed' / 'record-failed'
 */
export async function runGuestMoveIn({ storage, ask, now, fingerprint = fingerprintValues }) {
  const r = await ask(OP.READ);
  if (!r) return { outcome: 'no-reply' };
  const write = carryOf(r.values);
  if (!write) return { outcome: 'invalid' };
  if (!Object.keys(write).length) return { outcome: 'empty' };
  const fp = await fingerprint(r.values);

  // こちらに既に中身がある。
  //   前回この帳簿を受け取り済み（指紋が同じ）→ clear だけをやり直す
  //   こちらの帳簿が、前回受け取ったまま手つかず（こちらの指紋が記録と同じ）→ app 側で更新された分を取り直す（下へ進む）
  //   それ以外（こちらで使い始めた・別の帳簿）→ 上書きしない・clear しない（app 側の帳簿はそのまま残る）
  if (hasLocalGuestContent(storage)) {
    const received = readReceived(storage)?.fp ?? null;
    if (received === fp) return { ...(await askClear(ask, fp, 'resumed')), settings: r.settings || {} };
    const local = localGuestValues(storage);
    if (!received || received !== await fingerprint(local)) return { outcome: 'kept-local', values: r.values, fp, settings: r.settings || {} };
  }

  const failed = writeVerified(storage, write, fp, now);
  if (failed) return { outcome: failed };
  return { ...(await askClear(ask, fp, 'moved')), settings: r.settings || {} };
}

/**
 * 1〜4（書く・読み直して一致・帳簿として完全・受け取り済みの記録）。崩れたら書く前の値に戻す。
 * 平文を書くときは暗号化のキーを、暗号化を書くときは平文のキーを消す（置き換えで種類が変わる場合）。
 * @returns 失敗なら結果の名前、成功なら null
 */
function writeVerified(storage, write, fp, now) {
  const keys = Object.values(GUEST_KEYS);
  const before = Object.fromEntries(keys.map((k) => [k, storage.getItem(k)]));
  const restore = () => {
    for (const k of keys) { try { if (before[k] === null) storage.removeItem(k); else storage.setItem(k, before[k]); } catch {} }
  };
  try {
    for (const k of keys) { if (write[k] === undefined) storage.removeItem(k); else storage.setItem(k, write[k]); }
  } catch { restore(); return 'write-failed'; }
  const readBack = Object.fromEntries(keys.map((k) => [k, storage.getItem(k)]));
  if (!keys.every((k) => readBack[k] === (write[k] ?? null)) || !completeAsReceived(write, readBack)) { restore(); return 'verify-failed'; }
  // 4。記録できなければ clear しない。書いた分も戻す（app 側に残っているので、やり直せば元の状態から進める）
  const record = JSON.stringify({ fp, at: now });
  let recorded = false;
  try { storage.setItem(MOVE_RECEIVED_KEY, record); recorded = storage.getItem(MOVE_RECEIVED_KEY) === record; } catch {}
  if (!recorded) { restore(); return 'record-failed'; }
  return null;
}

/**
 * 平文の帳簿の件数の文。0件の項目は出さない。両方0なら null（文を出さない）。
 * text は GuestMove.jsx の GUEST_MOVE_TEXT（sizePlain・sizeJournals・sizeWallets・sizeSep）
 */
export function plainSizeText({ journals, wallets }, text) {
  const items = [];
  if (journals > 0) items.push(text.sizeJournals.replace('{n}', String(journals)));
  if (wallets > 0) items.push(text.sizeWallets.replace('{w}', String(wallets)));
  return items.length ? text.sizePlain.replace('{items}', items.join(text.sizeSep)) : null;
}

/** 帳簿の規模（画面に出す1行のため）。平文なら件数、暗号化なら encrypted、無ければ null */
export function bookSummary(values) {
  if (!values) return null;
  if (values[GUEST_KEYS.enc] !== undefined && values[GUEST_KEYS.enc] !== null) return { encrypted: true };
  const g = values[GUEST_KEYS.plain] ? sanitizeGuestPayload(values[GUEST_KEYS.plain]) : null;
  if (!g) return null;
  return { journals: (g.journals || []).length, wallets: (g.wallets || []).length };
}
/** このホストのゲスト帳簿の値（あるキーだけ） */
export const localGuestValues = (storage) => Object.fromEntries(Object.values(GUEST_KEYS).map((k) => [k, storage.getItem(k)]).filter(([, x]) => x !== null));

/**
 * こちらのいまの帳簿を、こちらのホストに30日の控えとして写す（キー・記録の形は app 側の控えと同じ。guestBridge.js の BACKUP_*）。
 * 控えを書く → 読み直して一致 → 記録、の順。失敗したら控えを前の状態に戻して false。いまの帳簿には触れない
 */
async function backupLocal(storage, now, fingerprint) {
  const live = localGuestValues(storage);
  const all = [...Object.values(BACKUP_KEYS), BACKUP_META_KEY];
  const before = Object.fromEntries(all.map((k) => [k, storage.getItem(k)]));
  const meta = JSON.stringify({ at: now, fp: await fingerprint(live) });
  try {
    for (const k of Object.values(GUEST_KEYS)) { if (live[k] === undefined) storage.removeItem(BACKUP_KEYS[k]); else storage.setItem(BACKUP_KEYS[k], live[k]); }
    if (!Object.values(GUEST_KEYS).every((k) => storage.getItem(BACKUP_KEYS[k]) === (live[k] ?? null))) throw new Error('mismatch');
    storage.setItem(BACKUP_META_KEY, meta);
    if (storage.getItem(BACKUP_META_KEY) !== meta) throw new Error('mismatch');
  } catch {
    for (const [k, v] of Object.entries(before)) { try { if (v === null) storage.removeItem(k); else storage.setItem(k, v); } catch {} }
    return false;
  }
  return true;
}

/**
 * 引っ越し先に別の帳簿があったときの「以前の帳簿に置き換える」。
 * こちらのいまの帳簿を控えに写す → 以前の帳簿（app 側から read したもの）を書いて確かめて記録 → app 側に後始末（控えへ移す）を頼む。
 * どこで止まっても、いまの帳簿は控えかいまの場所に、以前の帳簿は app 側かこちらに残る。
 * @param values / fp  runGuestMoveIn が 'kept-local' のときに返した read の内容と指紋
 */
export async function runGuestMoveReplace({ storage, ask, now, values, fp, fingerprint = fingerprintValues }) {
  const write = carryOf(values || {});
  if (!write || !Object.keys(write).length) return { outcome: 'invalid' };
  if (!await backupLocal(storage, now, fingerprint)) return { outcome: 'backup-failed' };
  const failed = writeVerified(storage, write, fp, now);
  if (failed) return { outcome: failed };
  return askClear(ask, fp, 'moved');
}

/**
 * 引っ越し先に別の帳簿があったときの「いまの帳簿を使い続ける」。こちらは何も変えず、
 * app 側に以前の帳簿を控えへ移してもらう（app 側で30日間「控えから戻す」ができる）。
 */
export async function runGuestMoveKeepLocal({ ask, fp }) {
  return askClear(ask, fp, 'kept');
}

/**
 * ゲスト専用ビルドの「控えと入れ替える」（置き換える前の帳簿に戻す）。いまの帳簿と控えを入れ替え、どちらも消さない。
 * 控え ← いまの帳簿、いまの帳簿 ← 控え、の順に書いて確かめる。失敗したら両方を前の状態に戻す。
 * @returns 'swapped' | 'nothing' | 'failed'
 */
export async function swapWithBackup(storage, now, fingerprint = fingerprintValues) {
  const meta = readBackupMeta(storage);
  const old = Object.fromEntries(Object.values(GUEST_KEYS).map((k) => [k, storage.getItem(BACKUP_KEYS[k])]).filter(([, x]) => x !== null));
  if (!meta || !Object.keys(old).length || !carryOf(old)) return 'nothing';
  const all = [...Object.values(GUEST_KEYS), ...Object.values(BACKUP_KEYS), BACKUP_META_KEY];
  const before = Object.fromEntries(all.map((k) => [k, storage.getItem(k)]));
  const live = localGuestValues(storage);
  const newMeta = JSON.stringify({ at: now, fp: await fingerprint(live) });
  try {
    for (const k of Object.values(GUEST_KEYS)) { if (live[k] === undefined) storage.removeItem(BACKUP_KEYS[k]); else storage.setItem(BACKUP_KEYS[k], live[k]); }
    for (const k of Object.values(GUEST_KEYS)) { if (old[k] === undefined) storage.removeItem(k); else storage.setItem(k, old[k]); }
    storage.setItem(BACKUP_META_KEY, newMeta);
    const ok = Object.values(GUEST_KEYS).every((k) => storage.getItem(BACKUP_KEYS[k]) === (live[k] ?? null) && storage.getItem(k) === (old[k] ?? null))
      && storage.getItem(BACKUP_META_KEY) === newMeta;
    if (!ok) throw new Error('mismatch');
  } catch {
    for (const [k, v] of Object.entries(before)) { try { if (v === null) storage.removeItem(k); else storage.setItem(k, v); } catch {} }
    return 'failed';
  }
  return 'swapped';
}

/**
 * app 側（通常ビルド）で新しくゲストを始めようとしたとき、kurofukubo.com/app/ へ送る先。送らないなら null。
 * @param homeUrl  VITE_GUEST_HOME_URL（未設定なら送らない＝従来どおり app 側でゲストを始める）
 * @param search   いまの location.search（guest・utm_* などはそのまま引き継ぐ）
 * @param existing このホストに既存の利用がある（guestPresence.js の hasExistingUse）。あれば送らない
 */
export function guestHomeRedirect({ homeUrl, search, existing }) {
  if (!homeUrl || existing) return null;
  let u;
  try { u = new URL(homeUrl); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  for (const [k, val] of new URLSearchParams(search || '')) u.searchParams.append(k, val);
  // URLSearchParams は値の無いキーを "guest=" にする。ゲスト専用ビルドの判定（get('guest') !== null）はどちらでも通る
  return u.href;
}

/** こちらの帳簿が健全か（読める・中身がある）。app 側の控えを消してもらってよいかの判断に使う */
export function isLocalGuestHealthy(storage) {
  const enc = storage.getItem(GUEST_KEYS.enc), meta = storage.getItem(GUEST_KEYS.meta);
  if (enc !== null || meta !== null) {
    if (!enc || !meta) return false;
    try { const m = JSON.parse(meta); return typeof m === 'object' && m !== null; } catch { return false; }
  }
  const g = sanitizeGuestPayload(storage.getItem(GUEST_KEYS.plain));
  return !!g && hasGuestContent(stripSeedDefaults(g));
}

/**
 * ゲスト専用ビルドの起動時（裏で）。受け取りから30日以上たち、こちらの帳簿が健全なら、app 側に控えを消してもらう。
 * 済んだら記録に purged を付け、以後は頼まない。応答なし・断られたら何もしない（次の起動でもう一度）。
 * 期限の判断は app 側が自分の記録でもう一度行う（こちらの日付は信用されない）。
 * @returns 'skip' | 'no-reply' | 'not-purged' | 'purged'
 */
export async function runBackupPurge({ storage, ask, now }) {
  const rec = readReceived(storage);
  if (!rec || rec.purged || !Number.isFinite(now) || now - rec.at < BACKUP_KEEP_MS) return 'skip';
  if (!isLocalGuestHealthy(storage)) return 'skip';
  const r = await ask(OP.PURGE, rec.fp);
  if (!r) return 'no-reply';
  if (r.purged !== true) return 'not-purged';
  try { storage.setItem(MOVE_RECEIVED_KEY, JSON.stringify({ fp: rec.fp, at: rec.at, purged: true })); } catch {}
  return 'purged';
}

/** app 側で、控えから戻せる状態か（控えがそろっている・こちらに有効なゲスト帳簿が無い）。ログインの有無は呼び出し側が見る */
export function hasRestorableBackup(storage) {
  const meta = readBackupMeta(storage);
  if (!meta) return null;
  const hasPlain = storage.getItem(BACKUP_KEYS[GUEST_KEYS.plain]) !== null;
  const hasEnc = storage.getItem(BACKUP_KEYS[GUEST_KEYS.enc]) !== null && storage.getItem(BACKUP_KEYS[GUEST_KEYS.meta]) !== null;
  if (!hasPlain && !hasEnc) return null;
  if (hasLocalGuestContent(storage)) return null;
  return meta;
}

/**
 * app 側の「控えから戻す」。元のキーへ書く → 読み直して一致 → ゲストの印を付ける → 控えを消す。
 * どこかで失敗したら元のキーを書く前に戻し、控えはそのまま残す。
 * @returns 'restored' | 'nothing' | 'failed'
 */
export function restoreFromBackup(storage) {
  if (!hasRestorableBackup(storage)) return 'nothing';
  const live = Object.keys(BACKUP_KEYS);
  const before = Object.fromEntries([...live, 'kk_guest'].map((k) => [k, storage.getItem(k)]));
  const target = Object.fromEntries(live.map((k) => [k, storage.getItem(BACKUP_KEYS[k])]));
  try {
    for (const [k, v] of Object.entries(target)) { if (v === null) storage.removeItem(k); else storage.setItem(k, v); }
    if (!Object.entries(target).every(([k, v]) => storage.getItem(k) === v)) throw new Error('mismatch');
    storage.setItem('kk_guest', '1');
    if (storage.getItem('kk_guest') !== '1') throw new Error('mismatch');
  } catch {
    for (const [k, v] of Object.entries(before)) { try { if (v === null) storage.removeItem(k); else storage.setItem(k, v); } catch {} }
    return 'failed';
  }
  for (const k of [...Object.values(BACKUP_KEYS), BACKUP_META_KEY]) { try { storage.removeItem(k); } catch {} }
  return 'restored';
}

// ゲスト専用ビルドの「控えと入れ替える」は、起動時にこのクエリで行う（帳簿を読み込む前に。GuestSwapNotice）
export const SWAP_BACKUP_PARAM = 'swapbackup';

/**
 * runGuestMoveIn の結果を、ゲスト専用ビルドの画面に対応させる（GuestMoveFlow）。event は送る計測の名前。
 *   done     … 完了（または受け取り済みで元の場所の後始末だけ残った）。結果を見せて「はじめる」
 *   start    … 画面を出さずに始める（前回の続きで後始末が済んだ＝完了は前回見せている／app 側に帳簿が無い）
 *   conflict … 引っ越し先に別の帳簿がある。どちらを使うか選ばせる
 *   failed   … 完了できなかった。帳簿は元の場所に残っている。「もう一度試す」
 */
export function moveResultPhase(r, storage) {
  const summary = () => bookSummary(localGuestValues(storage));
  switch (r?.outcome) {
    case 'moved': return { phase: 'done', summary: summary(), event: 'guest_move_done' };
    case 'resumed': return { phase: 'start', event: 'guest_move_done' };
    case 'clear-no-reply': case 'clear-refused': return { phase: 'done', summary: summary(), event: 'guest_move_received' };
    case 'kept-local': return { phase: 'conflict', values: r.values, fp: r.fp, settings: r.settings, incoming: bookSummary(r.values), current: summary() };
    case 'empty': return { phase: 'start' };
    default: return { phase: 'failed' };
  }
}

/**
 * 引っ越しで届いた設定・状態（guestBridge.js の CARRIED_SETTING_KEYS）を、こちらのホストに書く。
 * 帳簿の引っ越しの完了条件には含めない（書けなくても帳簿は引っ越せる）。書けた件数を返す。
 * @param mode 'move' … 以前の値を入れる（いつもの引っ越し・「以前の帳簿に置き換える」）
 *             'keep' … こちらに既にあるキーは上書きしない（「いまの帳簿を使い続ける」）
 * どちらでも: 計測の拒否（kk_noanalytics='1'）は必ず入れる・初回の日付（kk_first_seen）は早いほう・一度きりの印（kk_ev_*）は足すだけ
 */
export function mergeCarriedSettings(storage, settings, mode) {
  let written = 0;
  for (const [k, v] of Object.entries(settings || {})) {
    if (!isCarriedSettingKey(k) || typeof v !== 'string') continue;
    let cur = null;
    try { cur = storage.getItem(k); } catch {}
    let next;
    if (k === 'kk_noanalytics') next = v === '1' ? '1' : (cur ?? (mode === 'move' ? v : null));
    else if (k === 'kk_first_seen') next = cur && cur < v ? cur : v;
    else if (k.startsWith('kk_ev_')) next = cur ?? v;
    else next = mode === 'keep' && cur !== null ? cur : v;
    if (next === null || next === cur) continue;
    try { storage.setItem(k, next); written++; } catch { /* 容量不足など。帳簿には影響させない */ }
  }
  return written;
}
