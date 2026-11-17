// kk.localhost から、app 役の受け渡しページ（実物の dist-lab/guest-export.html）に read を1回だけ頼む。
// 「引っ越す」を押していなければ応答が無いのが正しい。clear は頼まない（何も消さない）。
import { openGuestBridge } from '/guestHandoff.js';

const bridge = openGuestBridge(`http://app.kk.localhost:${location.port}/guest-export.html`);
const r = await bridge.ask('read');
bridge.close();
document.title = r ? '応答あり（押してから10分以内なら正しい。押していないなら FAIL）' : '応答なし（期待どおり）';
document.getElementById('result').textContent = JSON.stringify({
  title: document.title,
  届いたキー: r ? Object.keys(r.values) : null,
}, null, 2);
