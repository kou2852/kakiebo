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

  /**
   項目ごとに読み、欠けた値・型の違う値は既定値にする（Android の WidgetStore.parse と同じ読み方）。
   JSONDecoder で一括に読むと、1項目でも型が合わない（ID が数値・数値が null など）だけで全部が読めず、
   全ウィジェットが「アプリを開くと表示されます」のままになっていた。
   */
  static func load() -> Snapshot? {
    guard let json = UserDefaults(suiteName: group)?.string(forKey: key),
          let data = json.data(using: .utf8),
          let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
    let b = o["budget"] as? [String: Any] ?? [:]
    let n = o["netWorth"] as? [String: Any] ?? [:]
    let q = o["quick"] as? [String: Any] ?? [:]
    let rows = (b["rows"] as? [Any] ?? []).compactMap { $0 as? [String: Any] }.map {
      BudgetRow(id: J.str($0, "id"), name: J.str($0, "name"), rate: J.int($0, "rate"), over: J.bool($0, "over"))
    }
    return Snapshot(
      day: J.str(o, "day"),
      ym: J.int(o, "ym"),
      budget: BudgetPart(has: J.bool(b, "has"), remaining: J.str(b, "remaining"), over: J.bool(b, "over"),
                         remainingRate: J.int(b, "remainingRate"), overText: J.str(b, "overText"), rows: rows),
      netWorth: NetWorthPart(has: J.bool(n, "has"), value: J.str(n, "value"), delta: J.str(n, "delta"),
                             deltaSign: J.int(n, "deltaSign"),
                             history: (n["history"] as? [Any] ?? []).map { ($0 as? NSNumber)?.doubleValue ?? 0 },
                             monthly: J.str(n, "monthly"), monthlySign: J.int(n, "monthlySign")),
      quick: QuickPart(todayCount: J.int(q, "todayCount"), lastTime: J.str(q, "lastTime"))
    )
  }
}

/** JSON の値を型が違っても読む（Android の optString / optInt / optBoolean と同じ） */
private enum J {
  static func str(_ d: [String: Any], _ k: String) -> String {
    if let s = d[k] as? String { return s }
    if let v = d[k] as? NSNumber { return v.stringValue }
    return ""
  }
  static func int(_ d: [String: Any], _ k: String) -> Int {
    if let v = d[k] as? NSNumber { let x = v.doubleValue; return x.isFinite ? Int(x.rounded()) : 0 }
    if let s = d[k] as? String, let x = Double(s), x.isFinite { return Int(x.rounded()) }
    return 0
  }
  static func bool(_ d: [String: Any], _ k: String) -> Bool {
    if let v = d[k] as? Bool { return v }
    if let v = d[k] as? NSNumber { return v.intValue != 0 }
    return false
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
