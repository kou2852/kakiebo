// 親（app 側の代役）。ブリッジを見えない iframe で開き、read → clear → read を行う。
// app.kk.localhost では PASS、app.other.localhost（別サイト）では応答なし＝BLOCKED を期待する。
import { OP, READ_KEYS, makeBridgeRequest, parseBridgeReply, sanitizeGuestPayload } from '/guestBridge.js';

const port = location.port;
const bridgeOrigin = `http://kk.localhost:${port}`;
const sameSite = location.hostname === 'app.kk.localhost';
const TIMEOUT_MS = 4000;
document.getElementById('where').textContent = `${location.origin}（期待: ${sameSite ? 'PASS' : 'BLOCKED'}）`;

const show = (title, detail) => {
  document.title = title;
  document.getElementById('result').textContent = JSON.stringify({ title, ...detail }, null, 2);
};

const frame = document.createElement('iframe');
frame.style.display = 'none';
frame.src = `${bridgeOrigin}/bridge.html`;
const loaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
document.body.appendChild(frame);

/** 1回依頼して、検証を通った返信だけを受け取る。来なければ null */
const ask = (op) => new Promise((resolve) => {
  const req = makeBridgeRequest(op);
  const onMsg = (event) => {
    const r = parseBridgeReply({ event, expectedOrigin: bridgeOrigin, expectedSource: frame.contentWindow, nonce: req.nonce, op });
    if (r) { cleanup(); resolve(r); }
  };
  const timer = setTimeout(() => { cleanup(); resolve(null); }, TIMEOUT_MS);
  const cleanup = () => { clearTimeout(timer); window.removeEventListener('message', onMsg); };
  window.addEventListener('message', onMsg);
  frame.contentWindow.postMessage(req, bridgeOrigin);
});

(async () => {
  // 拒否されたフレームでも load は来ることがあるため、待ちすぎないよう上限を付ける
  await Promise.race([loaded, new Promise((r) => setTimeout(r, TIMEOUT_MS))]);
  const first = await ask(OP.READ);

  if (!sameSite) {
    if (first) show('FAIL: 別サイトの親に応答した', { first });
    else show('BLOCKED（期待どおり）', { note: '応答なし（フレームが拒否されたかタイムアウト）' });
    return;
  }
  if (!first) { show('FAIL: 応答なし（タイムアウト）', {}); return; }

  const book = sanitizeGuestPayload(first.values.kk4_guest);
  const checks = {
    帳簿が届いた: !!book && Array.isArray(book.journals) && book.journals.length > 0,
    おとりが含まれない: !JSON.stringify(first).includes('DECOY-') && Object.keys(first.values).every((k) => READ_KEYS.includes(k)),
  };
  const cleared = await ask(OP.CLEAR);
  const after = cleared ? await ask(OP.READ) : null;
  checks['clear後にkk4_guestが無い'] = !!after && !('kk4_guest' in after.values);

  const failed = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
  show(failed.length ? `FAIL: ${failed.join(', ')}` : 'PASS', {
    checks, journals: book?.journals?.length ?? null, firstKeys: Object.keys(first.values), cleared: !!cleared, afterKeys: after && Object.keys(after.values),
  });
})();
