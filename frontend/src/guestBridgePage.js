// guest-bridge.html のスクリプト。判断はすべて guestBridge.js に任せ、ここは受信・storage の受け渡し・送信だけ。
import { handleLpBridgeRequest } from './utils/guestBridge.js';

// トップレベルで開かれたときは親がいないので応答しない
const parentWindow = window.parent !== window ? window.parent : null;

window.addEventListener('message', async (event) => {
  const r = await handleLpBridgeRequest({ event, storage: localStorage, locationLike: location, parentWindow });
  if (r) parentWindow.postMessage(r.message, r.targetOrigin);
});
