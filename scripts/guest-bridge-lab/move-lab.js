// 引っ越しと控えの確認用。開いたホストの localStorage だけを触る（lab 専用）。
//   ?do=age&days=N … kk.localhost: 受け取り済みの記録の時刻を N 日前に（消去済みの印も外す）
//                    app.kk.localhost: 控えの記録の時刻を N 日前に
//   ?do=veteran    … 初回の案内（ツアー・ご意見・アプリの案内・更新情報）を見終えた既存の利用者の状態にする（app 役で使う）
//   ?do=dropbook   … このホストの localStorage を全部消す（端末の不具合・データ消去で引っ越し先の帳簿が失われた状態をまねる）
import { BACKUP_META_KEY } from '/guestBridge.js';
import { MOVE_RECEIVED_KEY } from '/guestMove.js';

const DAY = 86400000;
const q = new URLSearchParams(location.search);
const isApp = location.hostname === 'app.kk.localhost';
const key = isApp ? BACKUP_META_KEY : MOVE_RECEIVED_KEY;
let note = '';
if (q.get('do') === 'age') {
  const days = Number(q.get('days'));
  try {
    const rec = JSON.parse(localStorage.getItem(key));
    rec.at = Date.now() - days * DAY;
    delete rec.purged;
    localStorage.setItem(key, JSON.stringify(rec));
    note = `${key} を ${days} 日前にしました`;
  } catch { note = `${key} がありません`; }
}
if (q.get('do') === 'veteran') {
  const { WEB_UPDATES } = await import('/config/updates.js');
  const d = new Date();
  const set = {
    kk_onboarded: '1', kk_feedback_asked: '1', kk_feedback_month: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
    kk_ios_promo: '1', kk_ios_soon: '1', kk_update_seen: WEB_UPDATES[0]?.id || '', kk_guest_promo: '1', kk_setup_dismissed: '1',
    kk_theme: 'dark', kk_first_seen: '2026-08-01', kk_ev_app_first: '1', kk_ev_guest_first: '1',
  };
  for (const [k, v] of Object.entries(set)) localStorage.setItem(k, v);
  note = `既存の利用者の状態にしました（${Object.keys(set).join('・')}。テーマは目印として dark）`;
}
if (q.get('do') === 'dropbook') {
  localStorage.clear();
  note = 'このホストの localStorage を全部消しました';
}
if (q.get('do')) history.replaceState({}, '', location.pathname);

const rec = (() => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } })();
document.getElementById('result').textContent = JSON.stringify({
  host: location.host, note,
  ゲスト帳簿あり: localStorage.getItem('kk4_guest') !== null || localStorage.getItem('kk4_guest__enc') !== null,
  控えあり: isApp ? localStorage.getItem('kk4_guest_backup') !== null || localStorage.getItem('kk4_guest_backup__enc') !== null : '（app 役で見る）',
  [key]: rec ? { 日数: rec.at ? Math.floor((Date.now() - rec.at) / DAY) : null, 消去済み: rec.purged === true } : null,
}, null, 2);
