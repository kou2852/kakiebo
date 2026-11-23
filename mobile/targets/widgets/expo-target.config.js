// iOS のホーム画面ウィジェット（WidgetKit）。@bacons/apple-targets が prebuild のたびにこのフォルダから
// Widget Extension の target を作る（ios/ は生成物なので、ここに書いたものは prebuild で消えない）。
// 中身はアプリが App Group に置いた JSON（modules/kurofukubo-widgets）を読むだけで、帳簿は読まない。
/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: 'widget',
  // JS とつなぐ Pod（modules/kurofukubo-widgets）が KurofukuboWidgets なので、同じ名前にしない（モジュール名が衝突してビルドが落ちる）
  name: 'KurofukuboWidgetExtension',
  // bundle identifier は com.kurofukubo.app.widgets になる
  bundleIdentifier: '.widgets',
  // 押す場所ごとに開く先を分けるボタン（Button(intent:)）は iOS 17 から
  deploymentTarget: '17.0',
  colors: {
    $accent: '#0f7a6c',
  },
  entitlements: {
    'com.apple.security.application-groups': config.ios.entitlements['com.apple.security.application-groups'],
  },
});
