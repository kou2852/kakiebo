// ホーム画面のウィジェット。ウィジェットを選ぶ画面には5つの種類が並び、種類の中でサイズを選ぶ（2026-11-28 決定）。
//   今月の予算（小・中）／純資産（小・中・大）／目的別のお金（中）／支出の内訳（中）／記帳（小・中）
// デザインは候補ページ（1B・4A・2A・2C・5G・5A・5E・3A・5F）。Android（Glance）も同じ種類・同じ見た目にする。
import SwiftUI
import WidgetKit

struct Entry: TimelineEntry {
  let date: Date
  let snap: Snapshot?
}

/** 中身はアプリが置いた JSON。日付が変わったら描き直す（今日の件数・月末までの日数のため） */
struct Provider: TimelineProvider {
  func placeholder(in context: Context) -> Entry { Entry(date: Date(), snap: nil) }
  func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
    completion(Entry(date: Date(), snap: Snapshot.load()))
  }
  func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
    let next = Calendar.current.startOfDay(for: Date().addingTimeInterval(86400))
    completion(Timeline(entries: [Entry(date: Date(), snap: Snapshot.load())], policy: .after(next)))
  }
}

private func card<V: View>(_ v: V, url: URL) -> some View {
  v.containerBackground(Kk.bg, for: .widget)
    // iOS 17 は場所ごとのボタンが開く先を持てないので、全体の押し先をここで決める
    .widgetURL(url)
}

// MARK: - 部品

/** 数字の文字（等幅の数字） */
private func num(_ s: String, _ size: CGFloat, _ color: Color = Kk.text) -> some View {
  Text(s).font(.system(size: size, weight: .semibold)).monospacedDigit().foregroundStyle(color).lineLimit(1).minimumScaleFactor(0.7)
}

/** 中身がまだ無いとき・月が変わったときの一文 */
private func note(_ s: String) -> some View {
  Text(s).font(.system(size: 11)).foregroundStyle(Kk.sub).lineLimit(2)
}

/** 割合で区切った横帯（純資産の区分・タグ） */
struct SliceBar: View {
  let slices: [Slice]
  let colors: [Color]
  var height: CGFloat = 12

  var body: some View {
    GeometryReader { g in
      let total = max(1, slices.reduce(0) { $0 + $1.value })
      let gaps = CGFloat(max(0, slices.count - 1)) * 2
      HStack(spacing: 2) {
        ForEach(Array(slices.enumerated()), id: \.offset) { i, s in
          Rectangle().fill(colors[i % colors.count])
            .frame(width: max(2, (g.size.width - gaps) * s.value / total))
        }
      }
      .clipShape(RoundedRectangle(cornerRadius: height / 2, style: .continuous))
    }
    .frame(height: height)
  }
}

/** 色の点・名前・金額の1行 */
private func legendRow(_ color: Color, _ name: String, _ text: String, nameColor: Color = Kk.text) -> some View {
  HStack(spacing: 6) {
    Circle().fill(color).frame(width: 8, height: 8)
    Text(name).font(.system(size: 12)).foregroundStyle(nameColor).lineLimit(1)
    Spacer(minLength: 4)
    num(text, 13, nameColor)
  }
}

/** 予算の1行（名前・棒・割合）。超えたら赤、90% 以上は黄色 */
private func budgetLine(_ r: BudgetRow, nameWidth: CGFloat = 64) -> some View {
  let color = r.over ? Kk.red : r.rate >= 90 ? Kk.amber : Kk.green
  return HStack(spacing: 6) {
    Text(r.name).font(.system(size: 12)).foregroundStyle(Kk.text).lineLimit(1).frame(width: nameWidth, alignment: .leading)
    Bar(fraction: Double(r.rate) / 100, color: color)
    Text("\(r.rate)%").font(.system(size: 12, weight: .semibold)).monospacedDigit()
      .foregroundStyle(r.over ? Kk.red : Kk.text).frame(width: 40, alignment: .trailing)
  }
}

/** 純資産の推移（面と線） */
struct Spark: View {
  let values: [Double]

  var body: some View {
    GeometryReader { g in
      let lo = values.min() ?? 0, hi = values.max() ?? 0
      let span = hi - lo < 1e-9 ? 1 : hi - lo
      let pts: [CGPoint] = values.enumerated().map { i, v in
        CGPoint(x: g.size.width * CGFloat(i) / CGFloat(max(1, values.count - 1)),
                y: hi - lo < 1e-9 ? g.size.height / 2 : 3 + (g.size.height - 6) * CGFloat(1 - (v - lo) / span))
      }
      ZStack {
        Path { p in
          guard let f = pts.first else { return }
          p.move(to: CGPoint(x: f.x, y: g.size.height)); pts.forEach { p.addLine(to: $0) }
          p.addLine(to: CGPoint(x: pts.last!.x, y: g.size.height)); p.closeSubpath()
        }.fill(Kk.greenWash)
        Path { p in
          guard let f = pts.first else { return }
          p.move(to: f); pts.dropFirst().forEach { p.addLine(to: $0) }
        }.stroke(Kk.green, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
        if let l = pts.last { Circle().fill(Kk.green).frame(width: 6, height: 6).position(l) }
      }
    }
  }
}

/** 記帳ボタン（支出・収入・振替・撮る） */
private struct RecordTile: View {
  let label: String
  let icon: String
  let fg: Color
  let bg: Color
  let url: URL

  var body: some View {
    Tap(url: url) {
      VStack(spacing: 2) {
        Image(systemName: icon).font(.system(size: 16, weight: .semibold))
        Text(label).font(.system(size: 11, weight: .medium))
      }
      .foregroundStyle(fg)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(bg))
    }
  }
}

// MARK: - 1. 今月の予算（小: 残りの輪 1B／中: 費目ごとの棒 4A）

struct BudgetView: View {
  let snap: Snapshot?
  @Environment(\.widgetFamily) var family

  var body: some View {
    let b = snap?.budget
    let has = b?.has == true
    let stale = snap != nil && snap!.ym != Today.ym
    let over = b?.over == true
    let rate = b?.remainingRate ?? 0
    let amount = b?.remaining ?? ""

    if snap == nil || !has || stale {
      VStack(alignment: .leading, spacing: 4) {
        kicker("今月の予算")
        num(snap == nil || stale ? "—" : "未設定", 24)
        note(snap == nil ? noDataText : stale ? "アプリを開くと今月の予算になります" : "予算を決めると、あといくら使えるかが出ます")
        Spacer(minLength: 0)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    } else if family == .systemSmall {
      VStack(spacing: 6) {
        ZStack {
          Circle().stroke(Kk.track, lineWidth: 9)
          Circle().trim(from: 0, to: Double(rate) / 100)
            .stroke(over ? Kk.red : Kk.green, style: StrokeStyle(lineWidth: 9, lineCap: .round)).rotationEffect(.degrees(-90))
          VStack(spacing: 0) {
            Text(over ? "超過" : "のこり").font(.system(size: 11)).foregroundStyle(Kk.sub)
            num("\(rate)%", 17, over ? Kk.red : Kk.text)
          }
        }
        .frame(width: 88, height: 88)
        num(amount, 18, over ? Kk.red : Kk.text)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    } else {
      VStack(alignment: .leading, spacing: 7) {
        HStack {
          (Text("\(snap!.ym % 100)月の予算 \(over ? "超過" : "のこり") ").font(.system(size: 12)).foregroundColor(Kk.sub)
            + Text(amount).font(.system(size: 12, weight: .semibold)).foregroundColor(over ? Kk.red : Kk.text)).lineLimit(1)
          Spacer(minLength: 4)
          kicker("あと\(Today.daysLeftInMonth)日")
        }
        ForEach((b?.rows ?? []).prefix(4), id: \.self) { budgetLine($0) }
        Spacer(minLength: 0)
      }
    }
  }
}

struct BudgetWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "KkBalance", provider: Provider()) { e in
      card(BudgetView(snap: e.snap), url: Links.budgets)
    }
    .configurationDisplayName("今月の予算")
    .description("あといくら使えるか、予算を超えた費目")
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}

// MARK: - 2. 純資産（小: 数字と推移 2A／中: 資産・負債の内訳 2C／大: ダッシュボード 5G）

struct NetWorthView: View {
  let snap: Snapshot?
  @Environment(\.widgetFamily) var family

  var body: some View {
    let n = snap?.netWorth
    let has = n?.has == true
    if !has {
      VStack(alignment: .leading, spacing: 4) {
        kicker("純資産")
        num("—", 24)
        note(snap == nil ? noDataText : "記帳を始めると、純資産と推移が出ます")
        Spacer(minLength: 0)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    } else {
      switch family {
      case .systemSmall: small(n!)
      case .systemLarge: large(n!)
      default: medium(n!)
      }
    }
  }

  private func deltaPill(_ n: NetWorthPart, suffix: String = "") -> some View {
    Pill(icon: n.deltaSign > 0 ? "arrowtriangle.up.fill" : n.deltaSign < 0 ? "arrowtriangle.down.fill" : nil,
         text: n.delta + suffix, fg: Kk.signColor(n.deltaSign), bg: Kk.signSoft(n.deltaSign))
  }

  private func small(_ n: NetWorthPart) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      kicker("純資産")
      num(n.value, 22)
      deltaPill(n, suffix: " 先月末比")
      Spacer(minLength: 2)
      if n.history.count >= 2 { Spark(values: n.history).frame(height: 34) }
    }
  }

  private func medium(_ n: NetWorthPart) -> some View {
    VStack(alignment: .leading, spacing: 7) {
      HStack { kicker("純資産"); Spacer(minLength: 4); num(n.value, 20) }
      if n.parts.isEmpty {
        if n.history.count >= 2 { Spark(values: n.history) }
      } else {
        SliceBar(slices: n.parts, colors: Kk.palette, height: 14)
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 14), GridItem(.flexible())], alignment: .leading, spacing: 5) {
          ForEach(Array(n.parts.enumerated()), id: \.offset) { i, p in
            legendRow(Kk.palette[i % Kk.palette.count], p.label, p.text, nameColor: p.label == "負債" ? Kk.red : Kk.text)
          }
        }
      }
      Spacer(minLength: 0)
    }
  }

  private func large(_ n: NetWorthPart) -> some View {
    let b = snap?.budget
    return VStack(alignment: .leading, spacing: 10) {
      HStack { kicker("純資産"); Spacer(minLength: 4); deltaPill(n) }
      num(n.value, 28)
      if n.history.count >= 2 { Spark(values: n.history).frame(height: 56) }
      HStack(spacing: 10) {
        tile("今月つかえる", b?.has == true ? (b?.remaining ?? "") : "未設定", b?.over == true ? Kk.red : Kk.text)
        tile("今月の収支", n.monthly, Kk.signColor(n.monthlySign))
      }
      ForEach((b?.rows ?? []).prefix(2), id: \.self) { budgetLine($0, nameWidth: 56) }
      Spacer(minLength: 0)
      HStack(spacing: 8) {
        Tap(url: Links.record) { bigButton("plus", "記帳", fg: .white, bg: Kk.greenFill) }
        Tap(url: Links.scan) { bigButton("camera", "撮る", fg: Kk.text, bg: Kk.neutralSoft) }
      }
    }
  }

  private func tile(_ label: String, _ value: String, _ color: Color) -> some View {
    VStack(alignment: .leading, spacing: 2) { kicker(label); num(value, 18, color) }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 10).padding(.vertical, 8)
      .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Kk.neutralSoft))
  }

  private func bigButton(_ icon: String, _ label: String, fg: Color, bg: Color) -> some View {
    HStack(spacing: 5) {
      Image(systemName: icon).font(.system(size: 14, weight: .semibold))
      Text(label).font(.system(size: 13, weight: .medium))
    }
    .foregroundStyle(fg)
    .frame(maxWidth: .infinity, minHeight: 36)
    .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(bg))
  }
}

struct NetWorthWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "KkNetWorth", provider: Provider()) { e in
      card(NetWorthView(snap: e.snap), url: Links.dashboard)
    }
    .configurationDisplayName("純資産")
    .description("資産から負債を引いた額と、その推移・内訳")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
  }
}

// MARK: - 3. 目的別のお金（中: タグの配分 5A）

struct PurposeView: View {
  let snap: Snapshot?

  var body: some View {
    let p = snap?.purposes
    if p?.has != true {
      VStack(alignment: .leading, spacing: 4) {
        kicker("目的別のお金")
        note(snap == nil ? noDataText : "タグでお金を目的ごとに分けると、ここに出ます")
        Spacer(minLength: 0)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    } else {
      let items = p!.items
      let slices = items + (p!.free.value > 0 ? [p!.free] : [])
      let colors = items.map { Kk.hex($0.color) } + [Kk.track]
      VStack(alignment: .leading, spacing: 7) {
        HStack { kicker("目的別のお金"); Spacer(minLength: 4); kicker("タグ \(p!.count)件") }
        SliceBar(slices: slices, colors: colors)
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 14), GridItem(.flexible())], alignment: .leading, spacing: 5) {
          ForEach(Array(items.enumerated()), id: \.offset) { _, s in legendRow(Kk.hex(s.color), s.label, s.text) }
          if p!.free.value > 0 { legendRow(Kk.track, "未配分", p!.free.text, nameColor: Kk.sub) }
        }
        Spacer(minLength: 0)
      }
    }
  }
}

struct PurposeWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "KkPurpose", provider: Provider()) { e in
      card(PurposeView(snap: e.snap), url: Links.dashboard)
    }
    .configurationDisplayName("目的別のお金")
    .description("タグごとに分けたお金と、まだ分けていない額")
    .supportedFamilies([.systemMedium])
  }
}

// MARK: - 4. 支出の内訳（中: 上位3費目 5E）

struct SpendView: View {
  let snap: Snapshot?

  var body: some View {
    let s = snap?.spend
    let stale = snap != nil && snap!.ym != Today.ym
    if s?.has != true || stale {
      VStack(alignment: .leading, spacing: 4) {
        kicker("今月の支出")
        note(snap == nil ? noDataText : stale ? "アプリを開くと今月の支出になります" : "今月の支出はまだありません")
        Spacer(minLength: 0)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    } else {
      let top = s!.top
      let rest = max(0, s!.totalValue - top.reduce(0) { $0 + $1.value })
      let colors = [Kk.red, Kk.amber, Kk.blue, Kk.track]
      HStack(spacing: 16) {
        ZStack {
          Donut(values: top.map(\.value) + [rest], colors: colors)
          VStack(spacing: 0) {
            Text("支出").font(.system(size: 10)).foregroundStyle(Kk.sub)
            num(s!.total, 13)
          }
          .padding(.horizontal, 18)
        }
        .frame(width: 104, height: 104)
        VStack(alignment: .leading, spacing: 7) {
          kicker("\(snap!.ym % 100)月の支出 上位")
          ForEach(Array(top.enumerated()), id: \.offset) { i, x in legendRow(colors[i], x.label, x.text) }
          Spacer(minLength: 0)
        }
      }
    }
  }
}

/** 輪の円グラフ */
struct Donut: View {
  let values: [Double]
  let colors: [Color]

  var body: some View {
    let total = max(1, values.reduce(0, +))
    ZStack {
      Circle().stroke(Kk.track, lineWidth: 16)
      ForEach(Array(values.enumerated()), id: \.offset) { i, v in
        let from = values.prefix(i).reduce(0, +) / total
        Circle().trim(from: from, to: from + v / total)
          .stroke(colors[i % colors.count], lineWidth: 16)
          .rotationEffect(.degrees(-90))
      }
    }
    .padding(8)
  }
}

struct SpendWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "KkSpend", provider: Provider()) { e in
      card(SpendView(snap: e.snap), url: Links.reports)
    }
    .configurationDisplayName("支出の内訳")
    .description("今月、何にいちばん使ったか")
    .supportedFamilies([.systemMedium])
  }
}

// MARK: - 5. 記帳（小: ボタン4つ 3A／中: ボタン＋記帳カレンダー 3A＋5F）

struct RecordView: View {
  let snap: Snapshot?
  @Environment(\.widgetFamily) var family

  var body: some View {
    // 日付が変わっていたら、前日の件数は今日の件数ではない
    let fresh = snap != nil && snap!.day == Today.day
    let count = fresh ? snap!.quick.todayCount : 0
    if family == .systemSmall {
      buttons(count: count)
    } else {
      HStack(spacing: 14) {
        buttons(count: count).frame(width: 132)
        Rectangle().fill(Kk.track).frame(width: 1)
        calendar
      }
    }
  }

  private func buttons(count: Int) -> some View {
    VStack(spacing: 6) {
      HStack { kicker(family == .systemSmall ? "今日の記帳" : "今日"); Spacer(minLength: 4); num("\(count)件", 13) }
      HStack(spacing: 6) {
        RecordTile(label: "支出", icon: "arrow.down", fg: Kk.red, bg: Kk.redSoft, url: Links.record("out"))
        RecordTile(label: "収入", icon: "arrow.up", fg: Kk.green, bg: Kk.greenSoft, url: Links.record("in"))
      }
      HStack(spacing: 6) {
        RecordTile(label: "振替", icon: "arrow.left.arrow.right", fg: Kk.blue, bg: Kk.blueSoft, url: Links.record("transfer"))
        RecordTile(label: "撮る", icon: "camera", fg: Kk.amber, bg: Kk.amberSoft, url: Links.scan)
      }
      .frame(height: 34)
    }
  }

  /** 今月、記帳した日を緑に。今日は枠で囲む */
  private var calendar: some View {
    let same = snap != nil && snap!.ym == Today.ym
    let done = Set(same ? snap!.quick.days : [])
    let streak = same ? snap!.quick.streak : 0
    let today = Today.dayOfMonth
    let cells = Array(repeating: 0, count: Today.firstWeekday) + Array(1...Today.daysInMonth)
    return VStack(alignment: .leading, spacing: 5) {
      HStack {
        kicker("\(Today.ym % 100)月")
        Spacer(minLength: 4)
        if streak > 0 { Pill(icon: nil, text: "連続 \(streak)日", fg: Kk.green, bg: Kk.greenSoft) }
      }
      LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 3), count: 7), spacing: 3) {
        ForEach(Array(cells.enumerated()), id: \.offset) { _, d in
          RoundedRectangle(cornerRadius: 3, style: .continuous)
            .fill(d == 0 ? Color.clear : done.contains(d) ? Kk.green : Kk.track)
            .opacity(d > today ? 0.45 : 1)
            .overlay(RoundedRectangle(cornerRadius: 3).stroke(d == today ? Kk.text : .clear, lineWidth: 1.5))
            .frame(height: 10)
        }
      }
      Spacer(minLength: 0)
    }
  }
}

struct RecordWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "KkQuick", provider: Provider()) { e in
      card(RecordView(snap: e.snap), url: Links.record)
    }
    .configurationDisplayName("記帳")
    .description("ワンタップで記帳の画面へ。続けて記帳できているかも見える")
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}

// MARK: - ロック画面の丸（記帳・レシート）
// ロック画面の丸は押し先を1つしか持てないので、記帳とレシートを別のウィジェットにする（2026-11-04 決定）。
// データは一切出さない。

struct LockProvider: TimelineProvider {
  func placeholder(in context: Context) -> Entry { Entry(date: Date(), snap: nil) }
  func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) { completion(placeholder(in: context)) }
  func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
    completion(Timeline(entries: [placeholder(in: context)], policy: .never))
  }
}

struct LockCircle: View {
  let icon: String
  let label: String

  var body: some View {
    ZStack {
      AccessoryWidgetBackground()
      Image(systemName: icon).font(.system(size: 22, weight: .semibold))
    }
    .accessibilityLabel(label)
    .containerBackground(.clear, for: .widget)
  }
}

struct LockRecordWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "KkLockRecord", provider: LockProvider()) { _ in
      LockCircle(icon: "square.and.pencil", label: "記帳する").widgetURL(Links.record)
    }
    .configurationDisplayName("記帳する")
    .description("ロック画面から記帳の画面を開きます")
    .supportedFamilies([.accessoryCircular])
  }
}

struct LockScanWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "KkLockScan", provider: LockProvider()) { _ in
      LockCircle(icon: "camera", label: "レシートを撮る").widgetURL(Links.scan)
    }
    .configurationDisplayName("レシートを撮る")
    .description("ロック画面からレシートの撮影を開きます")
    .supportedFamilies([.accessoryCircular])
  }
}

@main
struct KurofukuboWidgets: WidgetBundle {
  var body: some Widget {
    BudgetWidget()
    NetWorthWidget()
    PurposeWidget()
    SpendWidget()
    RecordWidget()
    LockRecordWidget()
    LockScanWidget()
  }
}
