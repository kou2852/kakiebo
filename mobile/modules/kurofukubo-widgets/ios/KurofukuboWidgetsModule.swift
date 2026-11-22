// アプリ（src/store/WidgetSync.jsx）からウィジェットの中身を受け取り、App Group の共有の保存場所に置く。
// ウィジェット（targets/widgets）はここだけを読む。帳簿（SQLite）は読まない。
import ExpoModulesCore
import WidgetKit

public class KurofukuboWidgetsModule: Module {
  // targets/widgets/Snapshot.swift と同じ値にする
  static let group = "group.com.kurofukubo.app"
  static let key = "snapshot"

  public func definition() -> ModuleDefinition {
    Name("KurofukuboWidgets")

    AsyncFunction("setSnapshot") { (json: String) in
      UserDefaults(suiteName: Self.group)?.set(json, forKey: Self.key)
      WidgetCenter.shared.reloadAllTimelines()
    }

    // ログアウトしたら消す。前の人の家計がホーム画面に残らないように
    AsyncFunction("clear") {
      UserDefaults(suiteName: Self.group)?.removeObject(forKey: Self.key)
      WidgetCenter.shared.reloadAllTimelines()
    }
  }
}
