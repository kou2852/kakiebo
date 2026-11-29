// 色・開く先・小さな部品。Android の Theme.kt / Parts.kt と同じ値にそろえる。
import AppIntents
import SwiftUI
import WidgetKit

extension Color {
  /** ライト／ダークの組。端末の表示設定に合わせて切り替わる */
  init(light: UInt32, dark: UInt32) {
    self.init(UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) })
  }
}

extension UIColor {
  convenience init(hex: UInt32) {
    let a = CGFloat((hex >> 24) & 0xFF) / 255
    self.init(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
              blue: CGFloat(hex & 0xFF) / 255, alpha: a == 0 ? 1 : a)
  }
}

enum Kk {
  static let bg = Color(light: 0xFFFFFFFF, dark: 0xFF1D2224)
  static let text = Color(light: 0xFF1C252A, dark: 0xFFEDF5F2)
  static let sub = Color(light: 0xFF687479, dark: 0xFFAAB6B2)
  static let track = Color(light: 0xFFE5EBE9, dark: 0xFF364240)
  static let green = Color(light: 0xFF0F7A6C, dark: 0xFF3EBFAC)
  static let greenFill = Color(light: 0xFF0F7A6C, dark: 0xFF0F7A6C)
  static let greenSoft = Color(light: 0xFFDFF4EF, dark: 0xFF1B3A35)
  static let greenWash = Color(light: 0x1F0F7A6C, dark: 0x333EBFAC)
  static let red = Color(light: 0xFFD75B50, dark: 0xFFF08479)
  static let redSoft = Color(light: 0xFFFCE8E5, dark: 0xFF3A2624)
  static let blue = Color(light: 0xFF526DA5, dark: 0xFF8FA8DD)
  static let blueSoft = Color(light: 0xFFE6ECFA, dark: 0xFF252E42)
  static let neutralSoft = Color(light: 0xFFEEF1F2, dark: 0xFF2C3335)
  static let amber = Color(light: 0xFFB7791F, dark: 0xFFE2A94F)
  static let amberSoft = Color(light: 0xFFFBF0DC, dark: 0xFF3A3020)
  /** 純資産の区分・支出の内訳の帯の色（並び順に使う） */
  static let palette: [Color] = [green, blue, amber, red]

  /** タグの色（"#6090d8"）。読めなければ灰色 */
  static func hex(_ s: String) -> Color {
    var t = s.trimmingCharacters(in: .whitespaces)
    if t.hasPrefix("#") { t.removeFirst() }
    if t.count == 3 { t = t.map { "\($0)\($0)" }.joined() }
    guard t.count == 6, let v = UInt32(t, radix: 16) else { return sub }
    return Color(UIColor(hex: 0xFF000000 | v))
  }

  static func signColor(_ s: Int) -> Color { s > 0 ? green : s < 0 ? red : sub }
  static func signSoft(_ s: Int) -> Color { s > 0 ? greenSoft : s < 0 ? redSoft : neutralSoft }
}

/** アプリを開く先（Expo Router の URL）。押す場所ごとに分ける */
enum Links {
  static let record = URL(string: "kurofukubo://journal")!
  static let budgets = URL(string: "kurofukubo://manage/budgets")!
  static let dashboard = URL(string: "kurofukubo:///")!
  static let reports = URL(string: "kurofukubo://reports")!
  static let scan = URL(string: "kurofukubo://scan")!
  static func record(_ type: String) -> URL { URL(string: "kurofukubo://journal?type=\(type)")! }
}

/**
 押す場所ごとに開く先を分ける。iOS 18 以降は OpenURLIntent のボタン（systemSmall でも場所ごとに効く）。
 それより前は、ウィジェット全体の widgetURL だけが効く（systemSmall は全体で1つの押し先になる）。
 */
struct Tap<Content: View>: View {
  let url: URL
  @ViewBuilder let content: () -> Content

  var body: some View {
    if #available(iOS 18.0, *) {
      Button(intent: OpenURLIntent(url)) { content() }.buttonStyle(.plain)
    } else {
      content()
    }
  }
}

/** 幅に収まる文字の大きさを選ぶ（数字・¥・カンマは 0.6 字、ほかは 1 字で見積もる。Android の fitSize と同じ） */
func fitSize(_ text: String, width: CGFloat, sizes: [CGFloat]) -> CGFloat {
  let em = text.reduce(0.0) { s, ch in s + (ch.isNumber || "¥,+-−".contains(ch) ? 0.6 : 1.0) }
  return sizes.first { CGFloat(em) * $0 * 1.05 <= width } ?? sizes.last!
}

/** 横の棒 */
struct Bar: View {
  let fraction: Double
  let color: Color
  var height: CGFloat = 6

  var body: some View {
    GeometryReader { g in
      ZStack(alignment: .leading) {
        Capsule().fill(Kk.track)
        if fraction > 0 {
          Capsule().fill(color).frame(width: max(height, g.size.width * min(1, fraction)))
        }
      }
    }
    .frame(height: height)
  }
}

/** 輪の割合 */
struct Ring: View {
  let fraction: Double
  let label: String
  var size: CGFloat = 48
  var stroke: CGFloat = 6

  var body: some View {
    ZStack {
      Circle().stroke(Kk.track, lineWidth: stroke)
      Circle().trim(from: 0, to: min(1, max(0, fraction)))
        .stroke(Kk.green, style: StrokeStyle(lineWidth: stroke, lineCap: .round))
        .rotationEffect(.degrees(-90))
      Text(label).font(.system(size: 11, weight: .medium)).foregroundStyle(Kk.text)
    }
    .frame(width: size, height: size)
  }
}

/** 小さな丸い札（増減・記帳済み） */
struct Pill: View {
  let icon: String?
  let text: String
  let fg: Color
  let bg: Color

  var body: some View {
    HStack(spacing: 4) {
      if let icon { Image(systemName: icon).font(.system(size: 10, weight: .semibold)) }
      Text(text).font(.system(size: 11, weight: .medium)).lineLimit(1)
    }
    .foregroundStyle(fg)
    .padding(.horizontal, 8).padding(.vertical, 4)
    .background(Capsule().fill(bg))
  }
}

/** 緑の丸い「＋」。記帳の画面を開く */
struct PlusButton: View {
  var size: CGFloat = 38

  var body: some View {
    Tap(url: Links.record) {
      Image(systemName: "plus").font(.system(size: 18, weight: .semibold)).foregroundStyle(.white)
        .frame(width: size, height: size)
        .background(RoundedRectangle(cornerRadius: size * 0.36, style: .continuous).fill(Kk.greenFill))
    }
    .accessibilityLabel("記帳する")
  }
}

/** 見出しの小さな文字 */
func kicker(_ s: String) -> some View {
  Text(s).font(.system(size: 12)).foregroundStyle(Kk.sub).lineLimit(1)
}
