// 既存利用者の転送を確かめるための操作ページ。開いたホストの localStorage だけを触る（架空の値）。
//   ?do=mark  … kk_guest を付ける（app 役のホスト app.kk.localhost で使う）
//   ?do=clear … 転送の判定に関わるキーと、30日の控え（kk4_guest_backup*・kk_guest_backup_meta）・受け取り済みの記録を消す（どちらのホストでも使える）
import { hasExistingUse, PRESENCE_CHECKED_KEY } from '/guestPresence.js';
import { BACKUP_KEYS, BACKUP_META_KEY } from '/guestBridge.js';
import { MOVE_RECEIVED_KEY } from '/guestMove.js';

const KEYS = ['kk_guest', 'kk4_guest', 'kk4_guest__enc', 'kk4_guest__encmeta', 'kk_oauth', PRESENCE_CHECKED_KEY,
  ...Object.values(BACKUP_KEYS), BACKUP_META_KEY, MOVE_RECEIVED_KEY];
const act = new URLSearchParams(location.search).get('do');
if (act === 'mark') localStorage.setItem('kk_guest', '1');
if (act === 'clear') {
  for (const k of KEYS) localStorage.removeItem(k);
  for (const k of Object.keys(localStorage)) if (k.startsWith('CognitoIdentityServiceProvider.')) localStorage.removeItem(k);
}
if (act) history.replaceState({}, '', location.pathname);

document.getElementById('result').textContent = JSON.stringify({
  host: location.host,
  既存の利用あり: hasExistingUse(localStorage),
  確認済みの印: localStorage.getItem(PRESENCE_CHECKED_KEY) === '1',
  ゲスト帳簿あり: localStorage.getItem('kk4_guest') !== null,
  控え・受け取りの記録が残っている: [...Object.values(BACKUP_KEYS), BACKUP_META_KEY, MOVE_RECEIVED_KEY].filter((k) => localStorage.getItem(k) !== null),
}, null, 2);
