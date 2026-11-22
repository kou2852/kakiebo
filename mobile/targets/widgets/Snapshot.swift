// ウィジェットに出す中身。アプリ（src/utils/widgetSnapshot.js）が既存の計算で作った値をそのまま持つ。
// ここでは計算しない。金額の文字もアプリの書式で作ったものを出す（Android の WidgetStore.kt と同じ形）。
// 例外は日付だけ。日や月が変わっていたら「今日の件数」を 0 にし、月末までの日数は今日から数え直す。
import Foundation

struct BudgetRow: Codable, Hashable {
  let id: String
  let name: String
  let rate: Int
  let over: Bool
}

struct BudgetPart: Codable {
  let has: Bool
  let remaining: String?
  let over: Bool?
  let remainingRate: Int?
  let overText: String?
  let rows: [BudgetRow]?
}

struct NetWorthPart: Codable {
  let has: Bool
  let value: String
  let delta: String
  let deltaSign: Int
  let history: [Double]
  let monthly: String
  let monthlySign: Int
}

struct QuickPart: Codable {
  let todayCount: Int
  let lastTime: String
}

struct Snapshot: Codable {
  let day: String
  let ym: Int
  let budget: BudgetPart
  let netWorth: NetWorthPart
  let quick: QuickPart

  // modules/kurofukubo-widgets/ios/KurofukuboWidgetsModule.swift と同じ値
  static let group = "group.com.kurofukubo.app"
  static let key = "snapshot"

  static func load() -> Snapshot? {
    guard let json = UserDefaults(suiteName: group)?.string(forKey: key),
          let data = json.data(using: .utf8) else { return nil }
    return try? JSONDecoder().decode(Snapshot.self, from: data)
  }
}

enum Today {
  static var day: String {
    let c = Calendar.current.dateComponents([.year, .month, .day], from: Date())
    return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
  }
  static var ym: Int {
    let c = Calendar.current.dateComponents([.year, .month], from: Date())
    return c.year! * 100 + c.month!
  }
  /** 月末までの残り日数（今日は数えない。11/5 なら 30-5=25） */
  static var daysLeftInMonth: Int {
    let cal = Calendar.current
    let now = Date()
    let days = cal.range(of: .day, in: .month, for: now)!.count
    return days - cal.component(.day, from: now)
  }
}

/** まだ中身が無いとき（アプリを一度も開いていない・ログアウトした） */
let noDataText = "アプリを開くと表示されます"
