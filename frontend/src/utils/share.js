// 友だちにアプリを紹介する（2026-11-09 決定）。設定の一番上から開く。モバイル版は mobile/src/share.js。
//
// 送るのはアプリ名と LP のリンクだけ。特典は付けない（誰が紹介したかは数えない）。
// LP は utm_source=app_share で来た人のストアのリンクを紹介用に差し替える（lp/analytics.js）。
// 共有の画面（navigator.share）が無いブラウザ（PC の Firefox など）では、文面をコピーする。
//
// 計測: 開いた・送ったをブラウザごとに1回（share_open / share_sent）。コピーしたときも送ったに数える。
import { trackOnce } from './track';

const NAME = 'kurofukubo - 複式簿記の家計簿'; // ストアのアプリ名
const LINK = 'https://kurofukubo.com/?utm_source=app_share&utm_medium=referral&utm_campaign=friend_share&utm_content=web';

/** 'shared' | 'copied' | null（閉じた・できなかった）を返す */
export async function shareApp() {
  trackOnce('share_open');
  const text = `${NAME}\n${LINK}`;
  try {
    if (navigator.share) {
      await navigator.share({ text });
      trackOnce('share_sent');
      return 'shared';
    }
    await navigator.clipboard.writeText(text);
    trackOnce('share_sent');
    return 'copied';
  } catch {
    return null; // 共有の画面を閉じた（AbortError）・コピーできなかった
  }
}
