// 既に app.kurofukubo.com を使っている人（ゲスト・暗号化ゲスト・ログイン済み）が LP から
// kurofukubo.com/app/（ゲスト専用ビルド）に来たとき、空のゲスト帳簿に着かないよう app 側へ送るための判定。
//
// app 側の在否ページ（guest-presence.html）が「このホストに既存の利用があるか」の真偽1つだけを返す。
// 値・キー名・どれに当たったかは返さない。ブリッジ（guestBridge.js）とは向きが逆で、
// 親が kurofukubo.com、埋め込まれるのが app 側になる。
// 判断は副作用のない関数に置き、guestPresence.check.mjs で検証する。DOM を触るのは askGuestPresence だけ。

export const PRESENCE_KK = 'guest-presence';
export const PRESENCE_V = 1;
export const PRESENCE_ASK = 'ask';
export const PRESENCE_ANSWER = 'answer';
export const PRESENCE_TIMEOUT_MS = 1500;
// ゲスト専用ビルドで一度問い合わせたら付ける印。次回以降は聞かない
export const PRESENCE_CHECKED_KEY = 'kk_presence_checked';

// 「既存の利用がある」とみなすキー。ゲストの印・ゲスト帳簿・ログインの形跡・引っ越しの控え（guestBridge.js の BACKUP_*）。
// 控えを含めるのは、引っ越し先の帳簿が消えた人を app 側へ送り、そこで「控えから戻す」を見てもらうため
const PRESENCE_KEYS = ['kk_guest', 'kk4_guest', 'kk4_guest__enc', 'kk_oauth', 'kk_guest_backup_meta', 'kk4_guest_backup', 'kk4_guest_backup__enc'];
const COGNITO_PREFIX = 'CognitoIdentityServiceProvider.';

// nonce は英数・_・- の 16〜128 文字（guestBridge.js と同じ）
const NONCE_RE = /^[A-Za-z0-9_-]{16,128}$/;
const isNonce = (n) => typeof n === 'string' && NONCE_RE.test(n);
const isObj = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);

/**
 * 在否ページが応答してよい親のオリジンを1つだけ返す（guestBridge.js の allowedParentOrigin と対）。
 * 該当しなければ null。構成要素ごとの完全一致で判定する。
 */
export function allowedPresenceParentOrigin(loc) {
  if (!loc) return null;
  const { protocol, hostname, port, origin } = loc;
  if (protocol === 'https:' && hostname === 'app.kurofukubo.com' && port === ''
    && origin === 'https://app.kurofukubo.com') return 'https://kurofukubo.com';
  // ローカル検証用（scripts/guest-bridge-lab）
  if (protocol === 'http:' && hostname === 'app.kk.localhost' && /^[1-9]\d{0,4}$/.test(port)
    && origin === `http://app.kk.localhost:${port}`) return `http://kk.localhost:${port}`;
  return null;
}

/** このホストに既存の利用があるか。storage は localStorage 相当（getItem・length・key）。読めなければ false */
export function hasExistingUse(storage) {
  try {
    if (PRESENCE_KEYS.some((k) => storage.getItem(k) !== null)) return true;
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (typeof k === 'string' && k.startsWith(COGNITO_PREFIX)) return true;
    }
  } catch { /* 読めない環境は「無い」扱い（ゲスト版がそのまま始まる） */ }
  return false;
}

/**
 * 在否ページ側。問い合わせを検証し、返すものを決める。
 * @returns { targetOrigin, message } または null（何も返さない。エラー応答もしない）
 */
export function handlePresenceRequest({ event, storage, locationLike, parentWindow }) {
  const origin = allowedPresenceParentOrigin(locationLike);
  if (!origin || !event || event.origin !== origin) return null;
  if (!parentWindow || event.source !== parentWindow) return null;
  const d = event.data;
  if (!isObj(d) || d.kk !== PRESENCE_KK || d.v !== PRESENCE_V || d.op !== PRESENCE_ASK || !isNonce(d.nonce)) return null;
  // 返すのは真偽1つだけ。値やキー名は載せない
  return {
    targetOrigin: origin,
    message: { kk: PRESENCE_KK, v: PRESENCE_V, op: PRESENCE_ANSWER, nonce: d.nonce, existing: hasExistingUse(storage) },
  };
}

/** ゲスト専用ビルド側。問い合わせを作る。randomBytes は乱数源（検証で差し替える） */
export function makePresenceRequest(randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))) {
  const nonce = Array.from(randomBytes(16), (b) => b.toString(16).padStart(2, '0')).join('');
  return { kk: PRESENCE_KK, v: PRESENCE_V, op: PRESENCE_ASK, nonce };
}

/** ゲスト専用ビルド側。返信を検証する。@returns { existing: boolean } または null */
export function parsePresenceReply({ event, expectedOrigin, expectedSource, nonce }) {
  if (!event || !expectedOrigin || event.origin !== expectedOrigin) return null;
  if (!expectedSource || event.source !== expectedSource) return null;
  const d = event.data;
  if (!isObj(d) || d.kk !== PRESENCE_KK || d.v !== PRESENCE_V || d.op !== PRESENCE_ANSWER) return null;
  if (!isNonce(nonce) || d.nonce !== nonce || typeof d.existing !== 'boolean') return null;
  return { existing: d.existing };
}

/**
 * ゲスト専用ビルドの起動時の分岐。転送するか、ゲスト版を始めるかを決めて、どちらかだけを呼ぶ。
 * start の中で guest_start などの計測を送る（転送される人をゲスト版の新規として数えない）。
 * @param hasLocalGuest 自ホストにゲストの印か帳簿がある（使い始めた人は後から app 側へ飛ばさない）
 * @param checked       以前に問い合わせ済み
 * @param ask           問い合わせ。parsePresenceReply の結果、応答なしは null
 * @returns 'started' | 'redirected'
 */
export async function runGuestEntry({ hasLocalGuest, checked, ask, markChecked, redirect, start }) {
  if (hasLocalGuest || checked) { start(); return 'started'; }
  const r = await ask();
  markChecked(); // 結果にかかわらず一度きり
  if (r && r.existing === true) { redirect(); return 'redirected'; }
  start();
  return 'started';
}

/** 在否ページを見えない iframe で開いて1回だけ問い合わせる（DOM 側）。応答なしは null */
export function askGuestPresence(url, timeoutMs = PRESENCE_TIMEOUT_MS) {
  const origin = new URL(url).origin;
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    frame.style.display = 'none';
    frame.setAttribute('aria-hidden', 'true');
    frame.src = url;
    const req = makePresenceRequest();
    const onMsg = (event) => {
      const r = parsePresenceReply({ event, expectedOrigin: origin, expectedSource: frame.contentWindow, nonce: req.nonce });
      if (r) done(r);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    const done = (r) => { clearTimeout(timer); window.removeEventListener('message', onMsg); frame.remove(); resolve(r); };
    window.addEventListener('message', onMsg);
    frame.addEventListener('load', () => frame.contentWindow?.postMessage(req, origin), { once: true });
    document.body.appendChild(frame);
  });
}
