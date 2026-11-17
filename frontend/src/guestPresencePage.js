// guest-presence.html のスクリプト。判断はすべて guestPresence.js に任せ、ここは受信・storage の受け渡し・送信だけ。
import { handlePresenceRequest } from './utils/guestPresence.js';

// トップレベルで開かれたときは親がいないので応答しない
const parentWindow = window.parent !== window ? window.parent : null;

window.addEventListener('message', (event) => {
  const r = handlePresenceRequest({ event, storage: localStorage, locationLike: location, parentWindow });
  if (r) parentWindow.postMessage(r.message, r.targetOrigin);
});
