// 検証専用。本番には置かない。
// kk.localhost の probe-frame を埋め込み、kk4_guest が「見えるか」の真偽だけを受け取る。
// 同じサイトの親（app.kk.localhost）からは見える／別サイト（app.other.localhost）からは見えない、を期待する。
const frameOrigin = `http://kk.localhost:${location.port}`;
const sameSite = location.hostname === 'app.kk.localhost';
const out = document.getElementById('result');

const frame = document.createElement('iframe');
frame.style.display = 'none';
frame.src = `${frameOrigin}/probe-frame.html`;

const timer = setTimeout(() => { out.textContent = 'FAIL: 応答なし'; document.title = 'FAIL: 応答なし'; }, 4000);
window.addEventListener('message', (event) => {
  if (event.origin !== frameOrigin || event.source !== frame.contentWindow || event.data?.kk !== 'probe') return;
  clearTimeout(timer);
  const visible = event.data.visible === true;
  const ok = visible === sameSite;
  const msg = `${location.hostname} から: kk4_guest が${visible ? '見える' : '見えない'}（期待: ${sameSite ? '見える' : '見えない'}）`;
  out.textContent = `${ok ? '期待どおり' : '期待と違う'}\n${msg}`;
  document.title = ok ? '期待どおり' : '期待と違う';
});
document.body.appendChild(frame);
