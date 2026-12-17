// iOSアプリの公開状態。アプリ内の告知はすべてここを見る。
//
// live が false のあいだは「◯月◯日に公開します」の案内、true にすると「公開しました」の
// 案内に切り替わる。告知を2種類そのまま置いておくのではなく、ここ1か所で切り替える。
//
// ⚠ live を true にしてよいのは、公開を確認したあとだけ。目視で判断しない。
//    node scripts/check-ios-live.mjs が通ってから変える。
//    App Store のページは公開するまで存在せず、未公開IDは 404 を返す
//    （実測 2026-09-09 審査待ち時点: iTunes Lookup が resultCount=0）。
//
// ⚠ date は実際に公開した日。これが更新情報の id になり、既読管理
//    （localStorage の kk_update_seen）のキーになる。あとから書き換えると、
//    既に読んだ人全員に未読の赤ドットが戻る。
export const IOS_APP = {
  live: true,
  date: '2026-09-25', // 公開した日
  // App Store が正規とするアプリ名入りのURLを使う。
  // ⚠ 予約注文を公開した直後（2026-09-14 19:51）は、短い /jp/app/id6806592989 が 404 で、
  //    アプリ名入りの形だけ 200 だった。5分後には短い形も 200 になった。反映の途中で
  //    片方だけ開けない時間がある。/us/ は 404（日本のみ配信のため）。
  //    App Store Connect の「App Storeで表示」は /us/ を指すので、そのままコピーしないこと。
  url: 'https://apps.apple.com/jp/app/kurofukubo-%E8%A4%87%E5%BC%8F%E7%B0%BF%E8%A8%98%E3%81%AE%E5%AE%B6%E8%A8%88%E7%B0%BF/id6806592989',

  // App Store で公開する予定日。App Store Connect の「予約注文」のリリース日（日本 2026-09-25）。
  // ⚠ バージョン側のリリース方式は予約注文の設定で「手動」に変わっている。以前入れていた
  //    「GMT 9/24 21:00 に自動リリース」はもう効いておらず、公開日はこの予約注文の日付で決まる。
  // 公開日が動いたらここだけ直す。更新情報の id にも入るので、変えると未読に戻る。
  // ⚠ 予約した人には、日付が変わってもAppleから通知されない。変えたらこちらから知らせること。
  releaseOn: '2026-09-25',

  // App Store で予約注文を受け付けているか。true のあいだは公開前でも予約ページへのリンクを出す。
  // ⚠ 予約注文用のページは「このバージョンをリリース」を押すまで存在しない（それまでは 404）。
  //    ページが開けることを確かめてから true にする。
  // 公開後は予約注文ではなくなる（live のときはこの値を見ない）。
  preorder: false,
};

// 「9月25日」のような表示用の文字列。
const [, m, d] = IOS_APP.releaseOn.split('-');
export const IOS_RELEASE_LABEL = `${Number(m)}月${Number(d)}日`;

// Androidアプリの公開状態。アプリ内の告知（更新情報）はここを見る。
// ⚠ date は実際に公開した日。更新情報の id になり、既読管理（kk_update_seen）のキーになる。あとから書き換えない。
export const ANDROID_APP = {
  live: true,
  date: '2026-10-27', // Google Play で公開した日
  url: 'https://play.google.com/store/apps/details?id=com.kurofukubo.app',
};

// ストアに出ているアプリの最新版。アプリは起動後にこれと自分の版を比べ、古ければ「アップデート」の
// ポップアップを出す（強制しない。「あとで」で閉じられる）。updates.json の latest に書き出す（vite.config.js）。
//
// ⚠ version を上げるのは、そのストアで新しい版が**公開されたのを確かめてから**。審査中・段階配信の途中で
//    上げると、まだ更新できない人に「アップデートしてください」と出てしまう。
// ⚠ ポップアップを出すのは 1.0.4 以降のアプリ（それより前のアプリはこの項目を読まない）。
// Android は 2026-10-27 に Google Play で公開（1.0.4）。
export const APP_LATEST = {
  ios: { version: '1.0.8', url: IOS_APP.url }, // 2026-12-17 App Store で 1.0.8 の公開を確認
  android: { version: '1.0.8', url: ANDROID_APP.url }, // 2026-12-16 Google Play で 1.0.8 の公開を確認
};
