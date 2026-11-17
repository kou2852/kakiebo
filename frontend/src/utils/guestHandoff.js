// kurofukubo.com/app/（ゲスト専用ビルド）で付けた帳簿を、登録後の app.kurofukubo.com が受け取る手順。
//
// ゲスト引き継ぎは 2026-08 に実被害2件を出している（guestMigration.js 冒頭）。そのため手順の分岐は
// 依存を引数で受け取る runGuestHandoff に切り出し、guestHandoff.check.mjs で先に検証する。
// 受け渡しの判定は guestBridge.js、移行するかどうかは planGuestMigration に任せる。
// DOM を触るのは openGuestBridge だけ（Node の検証からは呼ばない）。
import { OP, makeBridgeRequest, parseBridgeReply, sanitizeGuestPayload, isCarryableEncValue, fingerprintValues, pickSettings } from './guestBridge.js';
import { planGuestMigration, isExistingAccount } from './guestMigration.js';

// ゲスト専用ビルドの「無料で登録」から来た印。AuthContext が付け、ここで受け取りが済んだら消す
export const LP_PENDING_KEY = 'kk_lp_guest_pending';
export const BRIDGE_TIMEOUT_MS = 4000;

/** 取り込みの後に読み直したサーバーの内容に、送ったものがそろっているか。id の無いもの（予算・配分）は組で見る */
export function importLanded(payload, served) {
  if (!payload || !served) return false;
  const keyOf = (x) => (x && x.id !== undefined ? `id:${x.id}` : JSON.stringify([x?.accountId ?? null, x?.tagId ?? null]));
  return Object.entries(payload).every(([c, items]) => {
    if (!Array.isArray(items) || !items.length) return true;
    const have = new Set((Array.isArray(served[c]) ? served[c] : []).map(keyOf));
    return items.every((x) => have.has(keyOf(x)));
  });
}

/** ブリッジから届いた設定を、引っ越しと同じ許可リスト・上限で選び直す。無い・壊れているときは空 */
export function carriedSettings(raw) {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  return pickSettings(Object.keys(raw), (k) => raw[k]);
}

/** 復号した帳簿（オブジェクト）を、平文の帳簿と同じ検証に通す。通らなければ null */
const sanitizeDecrypted = (dataset) => {
  try { return sanitizeGuestPayload(JSON.stringify(dataset)); } catch { return null; }
};

/**
 * ブリッジから帳簿を受け取り、新規アカウントなら取り込む。
 * 暗号化ゲストは暗号文のまま受け取り、decryptEnc（パスフレーズで復号する関数）があるときだけ復号して取り込む。
 * decryptEnc が無ければ、聞く前に判定できること（E2E 利用者・既存アカウント）を先に判定し、
 * 取り込める見込みのときだけ 'needs-passphrase' を返す（印は残す。暗号文は LP 側に置いたまま）。
 * LP 側に消してもらうのは、サーバーへ入ったことを読み直して確かめたあとだけ。依頼には read の内容の指紋を付け、
 * LP 側は帳簿が変わっていたら消さない。取り込みが済んだら印は消す（二重に取り込まない）。
 * @param ask           ask(op, fp) → parseBridgeReply の結果。応答なしは null
 * @param decryptEnc    (values) → 復号した帳簿。パスフレーズ違いは例外
 * @returns { outcome, served }  served はサーバーの内容（取り込んだときは確認のために読み直したもの）。初期表示に使い回す
 */
export async function runGuestHandoff({ pending, hasLocalGuest, ask, encBundle, fetchServer, importAll, clearPending, decryptEnc, writeSettings, fingerprint = fingerprintValues }) {
  if (!pending) return { outcome: 'no-pending', served: null };
  if (hasLocalGuest) return { outcome: 'local-guest', served: null };

  const r = await ask(OP.READ);
  // 応答なし（タイムアウト・フレーム拒否）。印を残し、次回もう一度試す
  if (!r) return { outcome: 'no-reply', served: null };
  const v = r.values;
  const raw = v.kk4_guest;

  let guest = null;
  if (raw !== undefined) {
    guest = sanitizeGuestPayload(raw);
    // 壊れた帳簿は何度読んでも同じなので印を消す。LP 側の帳簿は消さない
    if (!guest) { clearPending(); return { outcome: 'invalid', served: null }; }
  } else if (v.kk4_guest__enc !== undefined || v.kk4_guest__encmeta !== undefined) {
    if (!isCarryableEncValue(v.kk4_guest__enc) || !isCarryableEncValue(v.kk4_guest__encmeta)) { clearPending(); return { outcome: 'invalid', served: null }; }
    if (!decryptEnc) {
      // パスフレーズを聞く前に、取り込めない人（E2E 利用者・既存アカウント）を判定する。その人には聞かない
      if (encBundle) { clearPending(); return { outcome: 'not-migrated', served: null }; }
      const served = await fetchServer();
      if (isExistingAccount(served)) { clearPending(); return { outcome: 'not-migrated', served }; }
      return { outcome: 'needs-passphrase', served };
    }
    let dataset;
    try { dataset = await decryptEnc(v); } catch { return { outcome: 'wrong-passphrase', served: null }; } // 何度でもやり直せる
    guest = sanitizeDecrypted(dataset);
    if (!guest) { clearPending(); return { outcome: 'invalid', served: null }; }
  }

  const plan = await planGuestMigration({ guest, encBundle, fetchServer });
  // 既存アカウント・E2E 利用者・中身が空。LP 側の帳簿は残し、印だけ消す
  if (!plan.migrate) { clearPending(); return { outcome: 'not-migrated', served: plan.served }; }

  try { await importAll(plan.payload); }
  catch { return { outcome: 'import-failed', served: null }; } // clear しない・印も残す

  // 入ったことを読み直して確かめる（この内容はそのまま初期表示に使う）。ここから先は印を消す（二重に取り込まない）
  let landed = null;
  try { landed = await fetchServer(); } catch {}
  clearPending();
  if (!importLanded(plan.payload, landed)) return { outcome: 'import-unverified', served: landed }; // LP 側は消さない

  // 帳簿が入ったと確かめられたときだけ、届いた設定を書く（許可リストで選び直す）。失敗しても受け渡しは完了のまま
  if (writeSettings) { try { writeSettings(carriedSettings(r.settings)); } catch {} }

  const c = await ask(OP.CLEAR, await fingerprint(v));
  // 消したと返ってきたときだけ完了。応答なし・LP 側の帳簿が read のあとで変わった、は LP 側に残る
  return { outcome: c && c.cleared === true ? 'migrated' : 'migrated-lp-kept', served: landed };
}

/**
 * app 側の初回ロードで、自ホストの暗号化ゲスト（kk4_guest__enc・__encmeta）をどう扱うか。
 * 読めなかった（鍵が無い・合わない）ときは暗号文を消さない。聞いても取り込めない人（E2E 利用者・既存アカウント）には聞かない。
 * @param hasEnc    自ホストに暗号化ゲストがある
 * @param decrypted 端末に保持した鍵で復号できた帳簿（できなければ null）
 * @returns { removeEnc, prompt }  removeEnc: 暗号文を消してよい（読めた・そもそも無い） / prompt: パスフレーズを聞く
 */
export function localEncDecision({ hasEnc, decrypted, encBundle, served }) {
  if (!hasEnc) return { removeEnc: true, prompt: false };
  if (decrypted) return { removeEnc: true, prompt: false };
  return { removeEnc: false, prompt: !encBundle && !!served && !isExistingAccount(served) };
}

/**
 * app 側で、自ホストの暗号化ゲストをパスフレーズで復号して取り込む（ログイン後に聞いたとき）。
 * 暗号文を消すのは、読めて、取り込みがサーバーへ入ったと確かめたあと（または取り込まないと決まったあと）だけ。
 * @param decrypt  () → 復号した帳簿。パスフレーズ違いは例外
 * @returns { outcome, served }
 */
export async function runLocalEncCarry({ decrypt, encBundle, fetchServer, importAll, removeEnc }) {
  let dataset;
  try { dataset = await decrypt(); } catch { return { outcome: 'wrong-passphrase', served: null }; }
  const guest = sanitizeDecrypted(dataset);
  if (!guest) return { outcome: 'invalid', served: null }; // 読めたが帳簿として正しくない。消さない
  const plan = await planGuestMigration({ guest, encBundle, fetchServer });
  // 取り込まないと決まった（既存アカウント・中身が空）。平文のゲストと同じく後始末する
  if (!plan.migrate) { removeEnc(); return { outcome: 'not-migrated', served: plan.served }; }
  try { await importAll(plan.payload); } catch { return { outcome: 'import-failed', served: null }; }
  let landed = null;
  try { landed = await fetchServer(); } catch {}
  if (!importLanded(plan.payload, landed)) return { outcome: 'import-unverified', served: landed }; // 消さない
  removeEnc();
  return { outcome: 'migrated', served: landed };
}

/**
 * ブリッジを見えない iframe で開き、ask(op) で依頼する（DOM 側）。iframe は最初の ask で作る。
 * 判定は guestBridge.js に任せ、ここは送受信と待ち時間だけを持つ。
 * ask(op, fp): fp は app 側の受け渡しページへの clear に付ける帳簿の指紋（LP 側のブリッジでは使わない）
 */
export function openGuestBridge(url, timeoutMs = BRIDGE_TIMEOUT_MS) {
  const origin = new URL(url).origin;
  let frame = null;
  let loaded = null;
  const ask = (op, fp) => new Promise((resolve) => {
    if (!frame) {
      frame = document.createElement('iframe');
      frame.style.display = 'none';
      frame.setAttribute('aria-hidden', 'true');
      frame.src = url;
      loaded = new Promise((r) => frame.addEventListener('load', r, { once: true }));
      document.body.appendChild(frame);
    }
    const req = makeBridgeRequest(op, undefined, fp);
    const onMsg = (event) => {
      const r = parseBridgeReply({ event, expectedOrigin: origin, expectedSource: frame.contentWindow, nonce: req.nonce, op });
      if (r) done(r);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    const done = (r) => { clearTimeout(timer); window.removeEventListener('message', onMsg); resolve(r); };
    window.addEventListener('message', onMsg);
    loaded.then(() => frame.contentWindow?.postMessage(req, origin));
  });
  return { ask, close: () => { frame?.remove(); frame = null; } };
}
