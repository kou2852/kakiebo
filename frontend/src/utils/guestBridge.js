// ゲスト帳簿を kurofukubo.com/app/（ゲスト）から app.kurofukubo.com（登録後）へ渡すための判定。
//
// localStorage はホストごとに別なので、app 側（親）が kurofukubo.com/app/ の受け渡しページ
// （ブリッジ）を見えない iframe で開き、postMessage で「読む」「消す」を頼む。
// ゲスト引き継ぎは 2026-08 に実被害2件を出しているため（guestMigration.js 冒頭）、
// 判定はここに副作用のない関数として切り出し、guestBridge.check.mjs で先に検証する。
// DOM・localStorage・postMessage には直接触らない。storage などは引数で受け取る。

export const BRIDGE_KK = 'guest-bridge';
export const BRIDGE_V = 1;
// purge は app 側の受け渡しページだけが受け付ける（引っ越しの控えを30日後に消す）。LP 側のブリッジは応答しない
export const OP = { READ: 'read', CLEAR: 'clear', PURGE: 'purge' };
export const RESULT = { read: 'read-result', clear: 'clear-result', purge: 'purge-result' };

// 読んでよいのはゲスト帳簿の3つだけ。kk_oauth・kk4・Cognito のトークンは絶対に返さない
export const READ_KEYS = ['kk4_guest', 'kk4_guest__enc', 'kk4_guest__encmeta'];
// 消してよいのは上の3つとゲストの印だけ
export const CLEAR_KEYS = [...READ_KEYS, 'kk_guest'];

// 1値あたりの上限（文字数）。帳簿1件としては十分に大きく、悪意ある巨大入力は弾ける
export const MAX_VALUE_LENGTH = 5 * 1024 * 1024;

// nonce は英数・_・- の 16〜128 文字
const NONCE_RE = /^[A-Za-z0-9_-]{16,128}$/;
const isNonce = (n) => typeof n === 'string' && NONCE_RE.test(n);
const isObj = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);

/**
 * ブリッジが応答してよい親のオリジンを1つだけ返す。該当しなければ null（応答しない）。
 * 文字列の前方・後方一致は使わず、構成要素ごとの完全一致で判定する。
 */
export function allowedParentOrigin(loc) {
  if (!loc) return null;
  const { protocol, hostname, port, origin } = loc;
  if (protocol === 'https:' && hostname === 'kurofukubo.com' && port === ''
    && origin === 'https://kurofukubo.com') return 'https://app.kurofukubo.com';
  // ローカル検証用（scripts/guest-bridge-lab）
  if (protocol === 'http:' && hostname === 'kk.localhost' && /^[1-9]\d{0,4}$/.test(port)
    && origin === `http://kk.localhost:${port}`) return `http://app.kk.localhost:${port}`;
  return null;
}

/**
 * ブリッジ側。受け取ったメッセージを検証し、返すものを決める。
 * clear のときは引数の storage から許可キーだけを消す。
 * @returns { targetOrigin, message } または null（何も返さない。エラー応答もしない）
 */
export function handleBridgeRequest({ event, storage, locationLike, parentWindow }) {
  return respondBridge(allowedParentOrigin(locationLike), { event, storage, parentWindow });
}

/**
 * LP 側のブリッジ（/app/guest-bridge.html）が実際に使う版。read は handleBridgeRequest と同じ。
 * clear は read で渡した帳簿の指紋が要り、いま持っている帳簿の指紋と一致したときだけ消す
 * （登録の途中に別のタブの /app/ で付けた分を失わないため）。一致しない・指紋が付いていない（古い app 側からの依頼）
 * ときは消さずに cleared: false を返す。古い app 側は返事を見ないので、LP 側に帳簿が残るだけで失われない。
 */
export async function handleLpBridgeRequest({ event, storage, locationLike, parentWindow, subtle }) {
  const origin = allowedParentOrigin(locationLike);
  const d = validRequest(origin, { event, parentWindow });
  if (!d) return null;
  if (d.op === OP.READ) {
    // 帳簿と一緒に、初回の案内を見終えた記録などの設定も返す（引っ越しと同じ許可リスト・上限。消しはしない）
    const r = readReply(origin, d, storage);
    r.message.settings = pickSettings(storageKeys(storage), (k) => storage.getItem(k));
    return r;
  }
  if (d.op !== OP.CLEAR) return null;
  const cleared = isFingerprint(d.fp) && (await fingerprintValues(readValues(storage), subtle)) === d.fp;
  if (cleared) for (const k of CLEAR_KEYS) { try { storage.removeItem(k); } catch {} }
  return { targetOrigin: origin, message: { kk: BRIDGE_KK, v: BRIDGE_V, op: RESULT.clear, nonce: d.nonce, cleared } };
}

// ── 逆向き: app 側の受け渡しページ（guest-export.html）→ 親は kurofukubo.com ──────────
// app 側のゲストが「引っ越す」を押したときだけ、kurofukubo.com/app/ が app 側のゲスト帳簿を読めるようにする。
// 押した印（時刻）が有効な間だけ応答し、clear が済んだら印も消す。返す・消すキーは上と同じ許可リストのまま。

export const MOVE_ALLOWED_KEY = 'kk_guest_move_allowed';
export const MOVE_ALLOWED_MS = 10 * 60 * 1000;

/** 引っ越しを許可した印（Date.now() の文字列）が、now の時点で有効か。未来の時刻・不正な値は無効 */
export function isMoveAllowed(raw, now) {
  if (typeof raw !== 'string' || !/^[1-9]\d{0,15}$/.test(raw) || !Number.isFinite(now)) return false;
  const age = now - Number(raw);
  return age >= 0 && age <= MOVE_ALLOWED_MS;
}

/**
 * app 側の受け渡しページが応答してよい親のオリジン（allowedParentOrigin の逆向き）。該当しなければ null。
 * 構成要素ごとの完全一致で判定する。
 */
export function allowedExportParentOrigin(loc) {
  if (!loc) return null;
  const { protocol, hostname, port, origin } = loc;
  if (protocol === 'https:' && hostname === 'app.kurofukubo.com' && port === ''
    && origin === 'https://app.kurofukubo.com') return 'https://kurofukubo.com';
  // ローカル検証用（scripts/guest-bridge-lab）
  if (protocol === 'http:' && hostname === 'app.kk.localhost' && /^[1-9]\d{0,4}$/.test(port)
    && origin === `http://app.kk.localhost:${port}`) return `http://kk.localhost:${port}`;
  return null;
}

/** 帳簿の指紋（SHA-256 の hex）。許可キーの値を決まった順に並べたものから作る。平文そのものは記録に残さない */
export async function fingerprintValues(values, subtle = globalThis.crypto.subtle) {
  const canon = JSON.stringify(READ_KEYS.map((k) => (typeof values[k] === 'string' ? values[k] : null)));
  const buf = await subtle.digest('SHA-256', new TextEncoder().encode(canon));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}
const isFingerprint = (x) => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x);

/**
 * app 側の受け渡しページ。印が無い・期限切れなら read にも clear にも一切応答しない。
 * clear には read で渡した帳簿の指紋が要り、いま持っている帳簿の指紋と一致したときだけ消す。
 * 一致しなければ消さずに cleared: false を返す（read のあとに app 側で書き換わった分を失わないため）。
 */
export async function handleExportRequest({ event, storage, locationLike, parentWindow, now, subtle }) {
  const origin = allowedExportParentOrigin(locationLike);
  const d = validRequest(origin, { event, parentWindow });
  if (!d) return null;
  // 控えを消す依頼だけは、引っ越しを許可した印が無くても受け付ける（利用者はもう app 側でボタンを押さないため）。
  // そのかわり app 側自身の記録で30日以上たっていて、指紋が控えと一致するときだけ消す。返すのは消した／消さなかっただけ
  if (d.op === OP.PURGE) {
    if (!isFingerprint(d.fp)) return null;
    const purged = purgeBackup(storage, now, d.fp);
    return { targetOrigin: origin, message: { kk: BRIDGE_KK, v: BRIDGE_V, op: RESULT.purge, nonce: d.nonce, purged } };
  }
  let mark = null;
  try { mark = storage.getItem(MOVE_ALLOWED_KEY); } catch {}
  if (!isMoveAllowed(mark, now)) return null;
  if (d.op === OP.READ) {
    const r = readReply(origin, d, storage);
    r.message.settings = pickSettings(storageKeys(storage), (k) => storage.getItem(k));
    return r;
  }
  if (d.op !== OP.CLEAR || !isFingerprint(d.fp)) return null;
  const current = await fingerprintValues(readValues(storage), subtle);
  // 指紋が一致したら、消す代わりに控えへ移す（控えを書いて確かめてから元のキーを消す）。書けなければ元のまま
  const cleared = current === d.fp && archiveToBackup(storage, now, d.fp);
  return { targetOrigin: origin, message: { kk: BRIDGE_KK, v: BRIDGE_V, op: RESULT.clear, nonce: d.nonce, cleared } };
}

// ── 引っ越しの控え（app 側の localStorage）─────────────────────────────
// 引っ越しが済んでも、元の帳簿を30日間は控えとして残す（引っ越し先の帳簿が失われたときに戻せるように）。
// 控えのキーは GUEST_KEY（kk4_guest）と別名にし、アプリ本体の帳簿読み込みや登録時の移行には混ざらない。
// 受け渡しページ越しに控えを読む操作は無い（READ_KEYS に入れない）。
export const BACKUP_KEYS = { 'kk4_guest': 'kk4_guest_backup', 'kk4_guest__enc': 'kk4_guest_backup__enc', 'kk4_guest__encmeta': 'kk4_guest_backup__encmeta' };
export const BACKUP_META_KEY = 'kk_guest_backup_meta'; // { at: 作った時刻(ms), fp: 帳簿の指紋 }
export const BACKUP_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/** 控えの記録。形が正しくなければ null */
export function readBackupMeta(storage) {
  let m;
  try { m = JSON.parse(storage.getItem(BACKUP_META_KEY)); } catch { return null; }
  if (!isObj(m) || !Number.isSafeInteger(m.at) || m.at <= 0 || !isFingerprint(m.fp)) return null;
  return m;
}

/** 控えが30日以上前に作られたか。未来の時刻・時計が戻された・不正な値は「まだ」とみなす（消さない側） */
export function isBackupExpired(meta, now) {
  if (!meta || !Number.isFinite(now)) return false;
  const age = now - meta.at;
  return age >= BACKUP_KEEP_MS;
}

const BACKUP_ALL = [...Object.values(BACKUP_KEYS), BACKUP_META_KEY];
const snapshot = (storage, keys) => Object.fromEntries(keys.map((k) => { try { return [k, storage.getItem(k)]; } catch { return [k, null]; } }));
const putBack = (storage, snap) => {
  for (const [k, v] of Object.entries(snap)) { try { if (v === null) storage.removeItem(k); else storage.setItem(k, v); } catch {} }
};

/**
 * いまのゲスト帳簿を控えへ移す。控えを書く → 読み直して一致 → 記録を書く → 元のキー（帳簿・ゲストの印・許可の印）を消す。
 * どこかで失敗したら控えを前の状態に戻し、元のキーはそのまま残して false。
 */
export function archiveToBackup(storage, now, fp) {
  const before = snapshot(storage, BACKUP_ALL);
  const cur = snapshot(storage, READ_KEYS);
  const target = Object.fromEntries(READ_KEYS.map((k) => [BACKUP_KEYS[k], cur[k]]));
  const meta = JSON.stringify({ at: now, fp });
  try {
    for (const [k, v] of Object.entries(target)) { if (v === null) storage.removeItem(k); else storage.setItem(k, v); }
    if (!Object.entries(target).every(([k, v]) => storage.getItem(k) === v)) throw new Error('mismatch');
    storage.setItem(BACKUP_META_KEY, meta);
    if (storage.getItem(BACKUP_META_KEY) !== meta) throw new Error('mismatch');
  } catch {
    putBack(storage, before);
    return false;
  }
  for (const k of [...CLEAR_KEYS, MOVE_ALLOWED_KEY]) { try { storage.removeItem(k); } catch {} }
  return true;
}

/** 期限切れの控えを消す（app 側を開いたとき）。消したら true */
export function expireBackup(storage, now) {
  if (!isBackupExpired(readBackupMeta(storage), now)) return false;
  for (const k of BACKUP_ALL) { try { storage.removeItem(k); } catch {} }
  return true;
}

/**
 * kurofukubo.com/app/ からの依頼で控えを消す。30日以上たっていて、指紋が控えと一致するときだけ。
 * 控えが無ければ「消した」と同じ（もう残っていない）。有効な帳簿・印・ログイン情報には触れない
 */
function purgeBackup(storage, now, fp) {
  const meta = readBackupMeta(storage);
  const anyLeft = BACKUP_ALL.some((k) => { try { return storage.getItem(k) !== null; } catch { return true; } });
  if (!meta) return !anyLeft;
  if (!isBackupExpired(meta, now) || meta.fp !== fp) return false;
  for (const k of BACKUP_ALL) { try { storage.removeItem(k); } catch {} }
  return true;
}

// ── 引っ越しで帳簿と一緒に運ぶ設定・状態のキー（帳簿とは別の欄 settings で返す）─────────────
// 運ばないと、長く使っている既存ゲストに初回の案内（ツアー・ご意見・アプリの案内）が出し直され、計測では新規として数え直される。
// 運ぶのはこの一覧だけ。ログイン情報（kk_oauth*・Cognito）・ログインユーザーの帳簿（kk4）・暗号化の復旧の印・
// 引っ越し／在否／控え／受け渡しの内部の印・その場かぎりの印は入れない。
export const CARRIED_SETTING_KEYS = [
  // 初回の案内・お知らせを出したかどうか
  'kk_onboarded', 'kk_feedback_asked', 'kk_feedback_month', 'kk_ios_promo', 'kk_ios_soon', 'kk_update_seen',
  'kk_guest_promo', 'kk_setup_dismissed', 'kk_setup_report',
  // 表示の設定
  'kk_theme', 'kk_nav_hidden', 'kk_journal_sort', 'kk_entry_mode',
  // 利用者が作った設定
  'kk_csv_presets',
  // 計測（拒否は必ず運ぶ。初回の日付と一度きりの印は運ばないと新規として数え直される）
  'kk_noanalytics', 'kk_first_seen',
];
const CARRIED_EVENT_RE = /^kk_ev_[A-Za-z0-9_]{1,64}$/; // track.js の trackOnce の印
export const MAX_SETTING_LENGTH = 256 * 1024;  // 1つあたり（文字数）
export const MAX_SETTINGS_TOTAL = 1024 * 1024; // 合計（文字数）
export const MAX_SETTINGS_COUNT = 200;
/** 運んでよい設定のキーか */
export const isCarriedSettingKey = (k) => typeof k === 'string' && (CARRIED_SETTING_KEYS.includes(k) || CARRIED_EVENT_RE.test(k));

/** 許可リストにある設定だけを、文字列で大きさの上限の範囲で集める（keys は候補のキー名） */
export function pickSettings(keys, get) {
  const out = {};
  let total = 0, n = 0;
  for (const k of keys) {
    if (!isCarriedSettingKey(k) || Object.prototype.hasOwnProperty.call(out, k)) continue;
    let v = null;
    try { v = get(k); } catch {}
    if (typeof v !== 'string' || v.length > MAX_SETTING_LENGTH || total + v.length > MAX_SETTINGS_TOTAL || n >= MAX_SETTINGS_COUNT) continue;
    out[k] = v; total += v.length; n++;
  }
  return out;
}
/** storage にあるキーの名前（列挙できなければ許可リストの固定キーだけ） */
function storageKeys(storage) {
  try {
    const ks = [];
    for (let i = 0; i < storage.length; i++) ks.push(storage.key(i));
    if (ks.length || storage.length === 0) return ks;
  } catch {}
  return CARRIED_SETTING_KEYS;
}

/** 両向きで共通の検証。通れば依頼の中身、通らなければ null */
function validRequest(origin, { event, parentWindow }) {
  if (!origin || !event || event.origin !== origin) return null;
  if (!parentWindow || event.source !== parentWindow) return null;
  const d = event.data;
  if (!isObj(d) || d.kk !== BRIDGE_KK || d.v !== BRIDGE_V || !isNonce(d.nonce)) return null;
  return d;
}

/** 許可キーのうち、文字列で大きすぎないものだけ */
function readValues(storage) {
  const values = {};
  for (const k of READ_KEYS) {
    let v = null;
    try { v = storage.getItem(k); } catch {}
    if (typeof v === 'string' && v.length <= MAX_VALUE_LENGTH) values[k] = v;
  }
  return values;
}
const readReply = (origin, d, storage) => (
  { targetOrigin: origin, message: { kk: BRIDGE_KK, v: BRIDGE_V, op: RESULT.read, nonce: d.nonce, values: readValues(storage) } }
);

/** LP 側のブリッジの応答（フェーズ1のまま。clear は指紋を見ない） */
function respondBridge(origin, { event, storage, parentWindow }) {
  const d = validRequest(origin, { event, parentWindow });
  if (!d) return null;
  if (d.op === OP.READ) return readReply(origin, d, storage);
  if (d.op === OP.CLEAR) {
    for (const k of CLEAR_KEYS) { try { storage.removeItem(k); } catch {} }
    return { targetOrigin: origin, message: { kk: BRIDGE_KK, v: BRIDGE_V, op: RESULT.clear, nonce: d.nonce } };
  }
  return null;
}

/**
 * 親側。依頼メッセージを作る。randomBytes は乱数源（検証で差し替える）。
 * fp は app 側の受け渡しページへの clear に付ける帳簿の指紋（LP 側のブリッジは見ない）
 */
export function makeBridgeRequest(op, randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n)), fp) {
  if (op !== OP.READ && op !== OP.CLEAR && op !== OP.PURGE) throw new Error(`unknown op: ${op}`);
  const nonce = Array.from(randomBytes(16), (b) => b.toString(16).padStart(2, '0')).join('');
  return { kk: BRIDGE_KK, v: BRIDGE_V, op, nonce, ...(fp === undefined ? {} : { fp }) };
}

/**
 * 親側。ブリッジからの返信を検証する。
 * @returns read なら { values }（許可キーの文字列だけ）、clear なら { cleared }、不一致は null。
 *          clear の返信に cleared が無いのは LP 側のブリッジ（消したら返す）なので true として扱う
 */
export function parseBridgeReply({ event, expectedOrigin, expectedSource, nonce, op }) {
  if (!event || !expectedOrigin || event.origin !== expectedOrigin) return null;
  if (!expectedSource || event.source !== expectedSource) return null;
  const d = event.data;
  if (!isObj(d) || d.kk !== BRIDGE_KK || d.v !== BRIDGE_V || !isNonce(nonce) || d.nonce !== nonce) return null;
  if (!RESULT[op] || d.op !== RESULT[op]) return null;
  if (op === OP.CLEAR) {
    if (!('cleared' in d)) return { cleared: true };
    return typeof d.cleared === 'boolean' ? { cleared: d.cleared } : null;
  }
  if (op === OP.PURGE) return typeof d.purged === 'boolean' ? { purged: d.purged } : null;
  if (!isObj(d.values)) return null;
  const values = {};
  for (const k of READ_KEYS) {
    const v = Object.prototype.hasOwnProperty.call(d.values, k) ? d.values[k] : undefined;
    if (typeof v === 'string' && v.length <= MAX_VALUE_LENGTH) values[k] = v;
  }
  const settings = isObj(d.settings) ? pickSettings(Object.keys(d.settings), (k) => d.settings[k]) : {};
  return { values, settings };
}

// DataContext の保存対象と同じ一覧（DataContext.jsx の dataset）
export const GUEST_COLLECTIONS = ['accounts', 'journals', 'tags', 'allocs', 'wallets', 'presets', 'budgets', 'recurring', 'rules'];
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * ブリッジから届いた kk4_guest の生文字列を、信頼できない入力として帳簿にする。
 * 結果はそのまま planGuestMigration({ guest }) に渡せる。受け付けられなければ null。
 */
export function sanitizeGuestPayload(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_VALUE_LENGTH) return null;
  let obj;
  // reviver で危険なキーを入れ子ごと落とす（undefined を返すとそのプロパティは消える）
  try { obj = JSON.parse(raw, (k, v) => (BAD_KEYS.has(k) ? undefined : v)); } catch { return null; }
  if (!isObj(obj)) return null;
  const out = {};
  for (const k of GUEST_COLLECTIONS) {
    if (Object.prototype.hasOwnProperty.call(obj, k) && Array.isArray(obj[k])) out[k] = obj[k];
  }
  return out;
}

/** 暗号化ゲスト（__enc / __encmeta）は中身を見ずに、文字列であることと大きさだけ確かめる */
export const isCarryableEncValue = (v) => typeof v === 'string' && v.length <= MAX_VALUE_LENGTH;
