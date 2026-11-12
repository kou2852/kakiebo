// 友だちにアプリを紹介する（2026-11-09 決定）。設定の帯（SettingsCards）から開く。ウェブ版は frontend/src/utils/share.js。
//
// 送るのはアプリ名と LP のリンクだけ。特典は付けない（誰が紹介したかは数えない）。
// 相手が iPhone か Android か PC か分からないので、両方のストアの入口がある LP へ送る。
// LP は utm_source=app_share で来た人のストアのリンクを紹介用に差し替える（lp/analytics.js）。
//
// 計測: 共有シートを開いた・送ったを1台1回ずつ（m_share_open / m_share_sent）。
// ⚠ Android は共有シートを閉じただけでも sharedAction が返る。Android の m_share_sent は「開いた」とほぼ同じ。
import { Platform, Share } from 'react-native';
import { trackOnce } from './track';

const NAME = 'kurofukubo - 複式簿記の家計簿'; // ストアのアプリ名
const LINK = `https://kurofukubo.com/?utm_source=app_share&utm_medium=referral&utm_campaign=friend_share&utm_content=${Platform.OS}`;

export async function shareApp() {
  trackOnce('m_share_open');
  try {
    const r = await Share.share({ message: `${NAME}\n${LINK}` });
    if (r.action === Share.sharedAction) trackOnce('m_share_sent');
  } catch {
    // 共有シートを出せない端末では何もしない
  }
}
