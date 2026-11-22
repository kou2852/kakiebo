# これが無いと CocoaPods が Swift をコンパイル対象に含めず、モジュールだけがバイナリに入らない（text-recognition で実際に踏んだ）。
Pod::Spec.new do |s|
  s.name           = 'KurofukuboWidgets'
  s.version        = '1.0.0'
  s.summary        = 'ホーム画面のウィジェットへ中身を渡す'
  s.description    = 'アプリが作ったウィジェット用の中身を App Group に保存し、WidgetKit に描き直しを頼む。'
  s.author         = ''
  s.homepage       = 'https://kurofukubo.com'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
